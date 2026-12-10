import { useCallback, useEffect, useRef, useState } from 'react';
import { slugs } from '../shared/catalog';
import { CODE_PATTERN } from '../shared/protocol.mjs';

export type View = 'controller' | 'showcase' | 'ingredients' | 'menu';
export interface RoomState {
  code: string;
  slug: string;
  revision: number;
  expiresAt: number;
  clients: Array<{ id: string; device: string; view: string; ack: number }>;
}
const initialParams = () => new URLSearchParams(window.location.search);

export function useMenuRoom() {
  const [code, setCode] = useState(() => {
    const v = initialParams().get('room') || '';
    return CODE_PATTERN.test(v) ? v : '';
  });
  const [view, setView] = useState<View>(() => {
    const v = initialParams().get('view');
    return ['showcase', 'ingredients', 'menu'].includes(v || '') ? (v as View) : 'controller';
  });
  const [device, setDevice] = useState(() => {
    const d = initialParams().get('device');
    return ['A16', 'HU6L', 'LG V40', 'Display', 'Browser'].includes(d || '') ? d! : 'A16';
  });
  const [state, setState] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<
    'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'expired'
  >('disconnected');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(() => {
    const c = initialParams().get('room');
    return c ? sessionStorage.getItem('tog-controller:' + c) || '' : '';
  });
  const [client] = useState(() => crypto.randomUUID());
  const socket = useRef<WebSocket | null>(null);
  const latest = useRef<RoomState | null>(null);
  const isController = Boolean(code && token && view === 'controller');

  useEffect(() => {
    if (!code) return;
    let stopped = false,
      attempt = 0,
      retry: ReturnType<typeof setTimeout>;
    let ping: ReturnType<typeof setInterval>;
    let lastMessage = Date.now();
    const connect = () => {
      if (stopped) return;
      setStatus(attempt ? 'reconnecting' : 'connecting');
      const url = new URL('/api/rooms/' + code + '/socket', window.location.origin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('client', client);
      url.searchParams.set('device', device);
      url.searchParams.set('view', view);
      const ws = new WebSocket(url);
      socket.current = ws;
      ws.onopen = () => {
        attempt = 0;
        lastMessage = Date.now();
        ping = setInterval(() => {
          if (Date.now() - lastMessage > 45000) {
            ws.close();
            return;
          }
          if (ws.readyState === 1) ws.send('ping');
        }, 15000);
      };
      ws.onmessage = (event) => {
        lastMessage = Date.now();
        if (event.data === 'pong') return;
        try {
          const data = JSON.parse(event.data);
          if (
            !['state', 'presence'].includes(data.type) ||
            data.code !== code ||
            !slugs.has(data.slug) ||
            !Number.isSafeInteger(data.revision)
          )
            return;
          if (latest.current && data.revision < latest.current.revision) return;
          latest.current = data;
          setState(data);
          setStatus('connected');
          setError('');
        } catch {
          setError('A screen update could not be read. Reconnecting…');
          ws.close();
        }
      };
      ws.onclose = async (event) => {
        clearInterval(ping);
        if (stopped) return;
        if (event.reason === 'Session expired') {
          setStatus('expired');
          return;
        }
        try {
          const check = await fetch('/api/rooms/' + code, { cache: 'no-store' });
          if (check.status === 404) {
            if (!stopped) {
              setStatus('expired');
              setError('This screen session has ended. Start a new one on the controller.');
            }
            return;
          }
        } catch {}
        if (stopped) return;
        setStatus('reconnecting');
        attempt++;
        retry = setTimeout(connect, Math.min(1000 * 2 ** Math.min(attempt, 4), 15000));
      };
      ws.onerror = () => {
        setError('Screen connection interrupted. Your last menu is still visible.');
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(ping);
      socket.current?.close();
      socket.current = null;
    };
  }, [code, client, device, view]);

  // Acknowledge after React has committed this selection on the receiving screen.
  useEffect(() => {
    if (state && socket.current?.readyState === 1)
      socket.current.send(JSON.stringify({ type: 'ack', revision: state.revision }));
  }, [state?.revision, state?.code, status]);

  const updateLocation = (c: string, v: View, d: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set('room', c);
    u.searchParams.set('view', v);
    u.searchParams.set('device', d);
    window.history.replaceState(null, '', u);
  };
  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      });
      const data = (await r.json()) as { code: string; token: string; error?: string };
      if (!r.ok) throw Error(data.error || 'Could not start a session.');
      if (!CODE_PATTERN.test(data.code) || !/^[a-f0-9]{64}$/.test(data.token))
        throw Error('Invalid screen session response.');
      sessionStorage.setItem('tog-controller:' + data.code, data.token);
      setToken(data.token);
      setView('controller');
      setDevice('A16');
      setCode(data.code);
      latest.current = null;
      setState(null);
      updateLocation(data.code, 'controller', 'A16');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.');
    } finally {
      setBusy(false);
    }
  };
  const join = (input: string, v: View, d: string) => {
    const c = input.replace(/[\s-]/g, '').toUpperCase();
    if (!CODE_PATTERN.test(c)) {
      setError('Enter the 10-character screen code from your controller.');
      return false;
    }
    setError('');
    latest.current = null;
    setState(null);
    setCode(c);
    setView(v);
    setDevice(d);
    setToken(v === 'controller' ? sessionStorage.getItem('tog-controller:' + c) || '' : '');
    updateLocation(c, v, d);
    return true;
  };
  const select = useCallback(
    async (slug: string) => {
      if (!isController || !latest.current) return false;
      setBusy(true);
      setError('');
      try {
        const r = await fetch('/api/rooms/' + code, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify({ slug, revision: latest.current.revision }),
        });
        const data = (await r.json()) as { error?: string };
        if (!r.ok) throw Error(data.error || 'Selection not sent.');
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Selection not sent.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [isController, code, token]
  );
  const leave = () => {
    setCode('');
    setState(null);
    latest.current = null;
    setToken('');
    setView('controller');
    setStatus('disconnected');
    setError('');
    const u = new URL(window.location.href);
    u.search = '';
    window.history.replaceState(null, '', u);
  };
  const displayLink = (v: View, d: string) => {
    const u = new URL('/', window.location.origin);
    u.searchParams.set('room', code);
    u.searchParams.set('view', v);
    u.searchParams.set('device', d);
    return u.href;
  };
  return {
    code,
    view,
    device,
    state,
    status,
    error,
    busy,
    isController,
    start,
    join,
    select,
    leave,
    displayLink,
  };
}
