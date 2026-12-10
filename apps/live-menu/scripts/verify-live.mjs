import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import WebSocket from 'ws';

// Exercises the built application in the real local Workers runtime.
// Only ephemeral menu-room state is written. No commerce API is called.
const base = 'http://127.0.0.1:5174';
let server;
let logs = '';
const sockets = [];
let checks = 0;
function check(condition, message) {
  assert(condition, message);
  checks++;
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function start() {
  server = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      '5174',
      '--strictPort',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  server.stdout.on('data', (b) => {
    logs = (logs + b.toString()).slice(-12000);
  });
  server.stderr.on('data', (b) => {
    logs = (logs + b.toString()).slice(-12000);
  });
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw Error('Preview failed: ' + logs);
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return;
    } catch {}
    await delay(250);
  }
  throw Error('Preview did not become ready: ' + logs);
}
const request = (path, method = 'GET', body, token, origin = base) =>
  fetch(base + path, {
    method,
    headers: {
      origin,
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
async function connect(code, device, id) {
  const ws = new WebSocket(
    base.replace('http:', 'ws:') +
      '/api/rooms/' +
      code +
      '/socket?client=' +
      id +
      '&device=' +
      encodeURIComponent(device) +
      '&view=showcase',
    { origin: base }
  );
  sockets.push(ws);
  const messages = [];
  ws.on('message', (data) => {
    try {
      messages.push(JSON.parse(data.toString()));
    } catch {}
  });
  await once(ws, 'open');
  return {
    ws,
    messages,
    async wait(predicate) {
      for (let i = 0; i < 100; i++) {
        const match = messages.find(predicate);
        if (match) return match;
        await delay(30);
      }
      throw Error('Screen did not receive expected update.');
    },
  };
}
try {
  await start();
  const health = await (await request('/api/health')).json();
  check(health.ok, 'Worker health');
  const created = await request('/api/rooms', 'POST');
  check(created.status === 201, 'Create room');
  const room = await created.json();
  check(/^[a-f0-9]{64}$/.test(room.token), 'Controller credential issued');
  const state = await request('/api/rooms/' + room.code);
  const publicText = await state.text();
  check(
    !publicText.includes(room.token) && !publicText.includes('controllerHash'),
    'No secret in display state'
  );
  check(state.headers.get('cache-control') === 'no-store', 'State cannot be cached');
  check(
    (await request('/api/rooms/' + room.code, 'PATCH', { slug: 'supplemint', revision: 0 }))
      .status === 403,
    'Viewer cannot write'
  );
  check(
    (
      await request(
        '/api/rooms/' + room.code,
        'PATCH',
        { slug: 'supplemint', revision: 0 },
        room.token,
        'https://unrelated.example'
      )
    ).status === 403,
    'Cross-origin write blocked'
  );
  check(
    (
      await request(
        '/api/rooms/' + room.code,
        'PATCH',
        { slug: 'invented-flavor', revision: 0 },
        room.token
      )
    ).status === 400,
    'Unknown product blocked'
  );
  check(
    (
      await request(
        '/api/rooms/' + room.code,
        'PATCH',
        { slug: 'supplemint', revision: 0, stock: 99 },
        room.token
      )
    ).status === 400,
    'Inventory injection blocked'
  );
  check(
    (
      await request(
        '/api/rooms/' + room.code,
        'PATCH',
        { slug: 'x'.repeat(3000), revision: 0 },
        room.token
      )
    ).status === 400,
    'Oversized input blocked'
  );
  const a = await connect(room.code, 'HU6L', 'aaaa1111-aaaa-4111-aaaa-111111111111');
  const b = await connect(room.code, 'LG V40', 'bbbb2222-bbbb-4222-bbbb-222222222222');
  await a.wait((x) => x.type === 'state' && x.revision === 0);
  await b.wait((x) => x.type === 'state' && x.revision === 0);
  check(true, 'Two independent display sockets joined');
  check(
    (
      await request(
        '/api/rooms/' + room.code,
        'PATCH',
        { slug: 'calm-waters', revision: 0 },
        room.token
      )
    ).status === 200,
    'Controller selects flavor'
  );
  const aa = await a.wait((x) => x.type === 'state' && x.revision === 1);
  const bb = await b.wait((x) => x.type === 'state' && x.revision === 1);
  check(
    aa.slug === 'calm-waters' && bb.slug === 'calm-waters',
    'Both screens receive the same authoritative selection'
  );
  a.ws.send(JSON.stringify({ type: 'ack', revision: 1 }));
  b.ws.send(JSON.stringify({ type: 'ack', revision: 1 }));
  const receipt = await a.wait((x) => x.clients?.filter((c) => c.ack === 1).length === 2);
  check(receipt.clients.length === 2, 'Independent display acknowledgments read back');
  const raced = await Promise.all(
    ['supplemint', 'melon-rita'].map((slug) =>
      request('/api/rooms/' + room.code, 'PATCH', { slug, revision: 1 }, room.token)
    )
  );
  check(
    raced
      .map((x) => x.status)
      .sort()
      .join(',') === '200,409',
    'Concurrent stale selection rejected'
  );
  const authoritative = await (await request('/api/rooms/' + room.code)).json();
  check(authoritative.revision === 2, 'Single authoritative revision after race');
  a.ws.close();
  await once(a.ws, 'close');
  const reconnect = await connect(room.code, 'HU6L', 'aaaa1111-aaaa-4111-aaaa-111111111111');
  const fresh = await reconnect.wait((x) => x.type === 'state' && x.revision === 2);
  check(fresh.slug === authoritative.slug, 'Reconnected display recovers latest selection');
  check(
    (await request('/api/rooms/ZZZZZZZZZZ')).status === 404,
    'Missing session reported explicitly'
  );
  console.log(
    JSON.stringify(
      {
        pass: true,
        checks,
        scope:
          'Local built Cloudflare Workers runtime; two simulated displays. Physical devices, hosted DNS and merchant packaging approval remain unverified.',
      },
      null,
      2
    )
  );
} catch (e) {
  console.error(e);
  console.error(logs);
  process.exitCode = 1;
} finally {
  for (const ws of sockets) {
    try {
      ws.terminate();
    } catch {}
  }
  if (server) {
    server.kill('SIGTERM');
  }
}
