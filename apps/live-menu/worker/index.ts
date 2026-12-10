import { DurableObject } from 'cloudflare:workers';
import { catalog, slugs } from '../shared/catalog';
import {
  canChange,
  CODE_PATTERN,
  MAX_CLIENTS,
  parseChange,
  publicState,
  ROOM_TTL_MS,
  VIEWS,
} from '../shared/protocol.mjs';

interface Env {
  MENU_ROOMS: DurableObjectNamespace<MenuRoom>;
  ASSETS: Fetcher;
}
interface Room {
  code: string;
  slug: string;
  revision: number;
  expiresAt: number;
  controllerHash: string;
}
interface Client {
  id: string;
  device: string;
  view: string;
  ack: number;
  seenAt: number;
}
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
const digest = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomCode = () =>
  [...crypto.getRandomValues(new Uint8Array(10))]
    .map((n) => alphabet[n % alphabet.length])
    .join('');
const randomToken = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');

async function boundedJson(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new Error('JSON_REQUIRED');
  if (Number(request.headers.get('content-length') || 0) > 2048) throw new Error('BODY_TOO_LARGE');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('BODY_REQUIRED');
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 2048) {
      await reader.cancel();
      throw new Error('BODY_TOO_LARGE');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (url.pathname === '/api/health' && request.method === 'GET')
      return json({ ok: true, service: 'gratitude-live-menu', protocol: 1 });
    // Browser mutations and WebSocket upgrades must come from this exact origin.
    const origin = request.headers.get('origin');
    if (
      (!['GET', 'HEAD'].includes(request.method) ||
        request.headers.get('upgrade')?.toLowerCase() === 'websocket') &&
      origin !== url.origin
    )
      return json({ error: 'Origin not permitted.' }, 403);
    try {
      if (url.pathname === '/api/rooms' && request.method === 'POST') {
        const ip = request.headers.get('cf-connecting-ip') || 'local-development';
        const limiter = env.MENU_ROOMS.get(
          env.MENU_ROOMS.idFromName('limit:' + (await digest(ip)))
        );
        const limit = await limiter.fetch('https://room.internal/limit', { method: 'POST' });
        if (!limit.ok)
          return json({ error: 'Please wait a minute before starting another session.' }, 429);
        const code = randomCode(),
          token = randomToken();
        const room = env.MENU_ROOMS.get(env.MENU_ROOMS.idFromName('room:' + code));
        const response = await room.fetch('https://room.internal/create', {
          method: 'POST',
          body: JSON.stringify({ code, controllerHash: await digest(token) }),
        });
        if (!response.ok) return response;
        return json({ ...((await response.json()) as object), token }, 201);
      }
      const match = url.pathname.match(/^\/api\/rooms\/([A-HJ-NP-Z2-9]{10})(?:\/(socket))?$/);
      if (!match) return json({ error: 'Not found.' }, 404);
      if (!['GET', 'PATCH'].includes(request.method))
        return json({ error: 'Method not allowed.' }, 405);
      const room = env.MENU_ROOMS.get(env.MENU_ROOMS.idFromName('room:' + match[1]));
      if (request.method === 'PATCH') {
        const body = await boundedJson(request);
        const change = parseChange(body, slugs);
        if (!change) return json({ error: 'Choose a menu item and its current revision.' }, 400);
        const token = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
        if (!/^[a-f0-9]{64}$/.test(token))
          return json({ error: 'Only the controller can change this menu.' }, 403);
        return room.fetch('https://room.internal/select', {
          method: 'PATCH',
          body: JSON.stringify({ ...change, controllerHash: await digest(token) }),
        });
      }
      const forwarded = new URL(request.url);
      forwarded.hostname = 'room.internal';
      forwarded.pathname = match[2] ? '/socket' : '/state';
      return room.fetch(new Request(forwarded, request));
    } catch {
      return json({ error: 'The menu connection could not complete. Please try again.' }, 400);
    }
  },
} satisfies ExportedHandler<Env>;

export class MenuRoom extends DurableObject<Env> {
  room: Room | undefined;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.room = await ctx.storage.get<Room>('room');
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  active() {
    return this.room && this.room.expiresAt > Date.now();
  }
  clients() {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === 1)
      .map((ws) => ws.deserializeAttachment() as Client)
      .filter(Boolean);
  }
  snapshot(type = 'state') {
    return { type, ...publicState(this.room!), clients: this.clients() };
  }
  broadcast(type = 'presence') {
    if (!this.active()) return;
    const data = JSON.stringify(this.snapshot(type));
    for (const ws of this.ctx.getWebSockets())
      try {
        if (ws.readyState === 1) ws.send(data);
      } catch {
        try {
          ws.close(1011, 'Connection interrupted');
        } catch {}
      }
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/limit') {
      return this.ctx.blockConcurrencyWhile(async () => {
        const now = Date.now();
        let bucket = await this.ctx.storage.get<{ count: number; until: number }>('rate');
        if (!bucket || bucket.until <= now) bucket = { count: 0, until: now + 60_000 };
        if (bucket.count >= 5) return json({ error: 'Rate limit.' }, 429);
        bucket.count++;
        await this.ctx.storage.put('rate', bucket);
        await this.ctx.storage.setAlarm(bucket.until);
        return json({ ok: true });
      });
    }
    if (url.pathname === '/create') {
      return this.ctx.blockConcurrencyWhile(async () => {
        if (this.room) return json({ error: 'Session already exists.' }, 409);
        const body = (await request.json()) as { code: string; controllerHash: string };
        if (!CODE_PATTERN.test(body.code)) return json({ error: 'Invalid code.' }, 400);
        this.room = {
          code: body.code,
          controllerHash: body.controllerHash,
          slug: catalog[0].slug,
          revision: 0,
          expiresAt: Date.now() + ROOM_TTL_MS,
        };
        await this.ctx.storage.put('room', this.room);
        await this.ctx.storage.setAlarm(this.room.expiresAt);
        return json(publicState(this.room));
      });
    }
    if (!this.active())
      return json(
        { error: 'This screen session has ended. Start a new one on the controller.' },
        404
      );
    if (url.pathname === '/select') {
      return this.ctx.blockConcurrencyWhile(async () => {
        const change = (await request.json()) as {
          slug: string;
          revision: number;
          controllerHash: string;
        };
        const status = canChange(this.room, change, change.controllerHash);
        if (status !== 200)
          return json(
            {
              error:
                status === 409
                  ? 'Menu changed. Retry with the current selection.'
                  : 'Controller access required.',
              ...publicState(this.room!),
            },
            status
          );
        if (!slugs.has(change.slug)) return json({ error: 'Unknown menu item.' }, 400);
        const updated = { ...this.room!, slug: change.slug, revision: this.room!.revision + 1 };
        await this.ctx.storage.put('room', updated);
        this.room = updated;
        this.broadcast('state');
        return json(this.snapshot());
      });
    }
    if (url.pathname === '/state') return json(this.snapshot());
    if (
      url.pathname === '/socket' &&
      request.headers.get('upgrade')?.toLowerCase() === 'websocket'
    ) {
      const id = url.searchParams.get('client') || '';
      const device = url.searchParams.get('device') || 'Display';
      const view = url.searchParams.get('view') || 'showcase';
      if (
        !/^[a-f0-9-]{16,40}$/.test(id) ||
        !['A16', 'HU6L', 'LG V40', 'Display', 'Browser'].includes(device) ||
        ![...VIEWS, 'controller'].includes(view)
      )
        return json({ error: 'Invalid display.' }, 400);
      const existing = this.ctx
        .getWebSockets()
        .filter((ws) => (ws.deserializeAttachment() as Client)?.id === id);
      for (const ws of existing) ws.close(1000, 'Reconnected');
      if (this.clients().filter((c) => c.id !== id).length >= MAX_CLIENTS)
        return json({ error: 'This session has reached its screen limit.' }, 429);
      const [client, server] = Object.values(new WebSocketPair());
      server.serializeAttachment({
        id,
        device,
        view,
        ack: -1,
        seenAt: Date.now(),
      } satisfies Client);
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify(this.snapshot()));
      this.broadcast();
      return new Response(null, { status: 101, webSocket: client });
    }
    return json({ error: 'Not found.' }, 404);
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (!this.active()) {
      ws.close(1000, 'Session expired');
      return;
    }
    if (typeof message !== 'string' || message.length > 256) {
      ws.close(1009, 'Invalid message');
      return;
    }
    try {
      const data = JSON.parse(message);
      if (data.type !== 'ack' || data.revision !== this.room!.revision) return;
      const client = ws.deserializeAttachment() as Client;
      if (client.ack === data.revision) return;
      ws.serializeAttachment({ ...client, ack: data.revision, seenAt: Date.now() });
      this.broadcast();
    } catch {
      ws.close(1008, 'Invalid message');
    }
  }
  webSocketClose(ws: WebSocket, code: number, reason: string) {
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code))
        ws.close(code, reason);
      else ws.close();
    } catch {}
    this.broadcast();
  }
  webSocketError(ws: WebSocket) {
    try {
      ws.close(1011, 'Connection interrupted');
    } catch {}
    this.broadcast();
  }
  async alarm() {
    for (const ws of this.ctx.getWebSockets())
      try {
        ws.close(1000, 'Session expired');
      } catch {}
    await this.ctx.storage.deleteAll();
    this.room = undefined;
  }
}
