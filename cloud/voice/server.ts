import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer } from 'ws';
import { NEWS_VOICE_ORIGIN, localRequest } from '../../lib/local-request';
import { readNewsGuest, prepareNewsGuest } from '../../lib/news-guest';
import { MAX_HOSTED_CONNECTION_MS, serveHostedSession } from '../../lib/hosted-session';
import { createVoiceDataClient } from '../../lib/cloud-voice-data';
import { createSessionService } from '../../lib/session-server';
import { createRealtimeControl } from '../../lib/realtime-control';
import { VOICE_DATA_URL } from '../../lib/voice-data-url';

// Google supplies this service's short-lived identity. Never accept a destination,
// token, installation or provider credential from forwarded HTTP headers.
export async function serviceIdentity(fetcher: typeof fetch = fetch) {
  const url = new URL('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity');
  url.searchParams.set('audience', VOICE_DATA_URL);
  const response = await fetcher(url, { headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(2500) });
  if (!response.ok || response.headers.get('metadata-flavor') !== 'Google') throw new Error('Identity unavailable');
  return response.text();
}

export function voiceBackend() {
  const voice = createVoiceDataClient(serviceIdentity);
  return {
    claim: voice.claim,
    service: createSessionService({
      hostedConnection: true, apiKey: () => process.env.OPENAI_API_KEY,
      controlFactory: options => createRealtimeControl({ ...options, exploration: voice.exploration }),
    }),
  };
}

export async function verifyBridge() {
  const token = await serviceIdentity();
  const response = await fetch(VOICE_DATA_URL, { method: 'HEAD', headers: { authorization: 'Bearer ' + token },
    redirect: 'error', signal: AbortSignal.timeout(8000) });
  return response.status === 204;
}

function guestRequest(req: IncomingMessage) {
  const { host, origin, cookie } = req.headers;
  if (host !== new URL(NEWS_VOICE_ORIGIN).host || origin !== NEWS_VOICE_ORIGIN) return;
  const request = new Request(NEWS_VOICE_ORIGIN + req.url, { method: req.method, headers: { host, origin, cookie: cookie ?? '' } });
  if (localRequest(request, true)) return request;
}

function webGuestRequest(req: IncomingMessage) {
  const { host, origin } = req.headers;
  // Browser origins are exact first-party production sites. Keep the native
  // same-origin, Strict/HttpOnly cookie path unchanged; never allow wildcards,
  // preview domains, arbitrary cookies, or credentials in a query string.
  const origins = ['https://flowpathapp.com', 'https://www.flowpathapp.com', 'https://news.flowpathapp.com'];
  const protocol = req.headers['sec-websocket-protocol'];
  if (host !== new URL(NEWS_VOICE_ORIGIN).host || !origin || !origins.includes(origin)
    || typeof protocol !== 'string' || !/^flowpath-news-guest-v1\.[a-f0-9]{64}$/.test(protocol)) return;
  return true;
}

export function createVoiceServer(backend = voiceBackend, check = verifyBridge) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 65_536, perMessageDeflate: false });
  const sessions = new Set<Promise<void>>();
  let draining = false;
  let health: { until: number; ready: Promise<boolean> } | undefined;
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 10000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (draining) return res.writeHead(503).end();
    if (req.method === 'GET' && req.url === '/api/health') {
      if (!health || health.until <= Date.now()) {
        health = { until: Date.now() + 30_000, ready: check().catch(() => false) };
      }
      const ready = await health.ready;
      return res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ ready }));
    }
    if (req.method !== 'POST' || req.url !== '/api/session/guest') return res.writeHead(404).end();
    const request = guestRequest(req);
    if (!request || req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) return res.writeHead(403).end();
    const response = prepareNewsGuest(request);
    return res.writeHead(response.status, Object.fromEntries(response.headers)).end();
  });
  server.on('upgrade', (req, stream, head) => {
    const request = guestRequest(req);
    const nativeGuest = request && readNewsGuest(request) && !req.headers['sec-websocket-protocol'];
    if (draining || req.url !== '/api/session/connect' || (!nativeGuest && !webGuestRequest(req)) || req.method !== 'GET') {
      stream.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, stream, head, socket => {
      const session = serveHostedSession(socket, { ...backend(), origin: NEWS_VOICE_ORIGIN, lifetimeMs: MAX_HOSTED_CONNECTION_MS });
      sessions.add(session);
      void session.finally(() => sessions.delete(session));
    });
  });
  return { server, async shutdown() {
    draining = true;
    const stopped = new Promise<void>(resolve => server.close(() => resolve()));
    for (const socket of sockets.clients) socket.close(1001, 'Service stopping');
    const force = setTimeout(() => { for (const socket of sockets.clients) socket.terminate(); }, 1200);
    await Promise.allSettled([stopped, ...sessions]);
    clearTimeout(force);
    sockets.close();
  } };
}
