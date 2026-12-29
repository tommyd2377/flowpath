import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { createClient } from '@libsql/client';
import { localRequest } from '../lib/local-request';
import { GenerationCacheRepository, resolveGenerationDatabaseConfig } from '../lib/atlas/server/generation-cache';
import { voiceDatabaseClient } from '../lib/voice-database';
import { StoryCatalogRepository } from '../lib/story-catalog';
import { claimHostedSession, serveHostedSession } from '../lib/hosted-session';
import { createSessionService } from '../lib/session-server';
import { createPublicSessionTransport, createSessionTransport } from '../lib/session-transport';
import { VoiceContinuationSchema } from '../lib/voice-continuation';

// The existing CI uses Node 20; browsers and Node 24 provide this globally.
globalThis.WebSocket ??= WebSocket as unknown as typeof globalThis.WebSocket;

const offer = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
const answer = () => Response.json({ session: { id: 'live_mock' }, transport: { type: 'webrtc', sdp: offer } });

test('public browser signaling connects directly to Cloud Run without cross-site cookies or a Vercel socket', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  const connections: { url: string; protocol: string }[] = [];
  class FakeSocket extends EventTarget {
    constructor(url: string | URL, protocol: string) { super(); connections.push({ url: String(url), protocol }); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
    send(raw: string) {
      const frame = JSON.parse(raw);
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id: frame.id, status: 200, body: JSON.stringify({ ready: true, canExtend: true, remainingMs: 300000 }) }) })));
    }
    close() { this.dispatchEvent(new Event('close')); }
  }
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeSocket });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'WebSocket', previous); else Reflect.deleteProperty(globalThis, 'WebSocket'); });
  const guest = 'a'.repeat(64);
  const bootstrap: string[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    bootstrap.push(path); assert.equal(init.credentials, 'same-origin');
    return Response.json({ guest });
  });
  const transport = createPublicSessionTransport({ hosted: true, sessionId: randomUUID(), installationId: randomUUID(), onDisconnect() {} });
  t.after(() => transport.close());
  assert.equal((await (await transport.fetch('/api/session')).json()).canExtend, true);
  assert.deepEqual(bootstrap, ['/api/session/guest']);
  assert.deepEqual(connections, [{ url: 'wss://flowpath-news-voice-317729996674.us-east4.run.app/api/session/connect', protocol: 'flowpath-news-guest-v1.' + guest }]);
});

test('continuation accepts bounded text and rejects invalid roles, ids and UTF-8 overflow', () => {
  assert.equal(VoiceContinuationSchema.safeParse({ history: [] }).success, true);
  assert.equal(VoiceContinuationSchema.safeParse({ history: [{ role: 'user', text: 'hello' }], focusedStoryId: 'story_123' }).success, true);
  assert.equal(VoiceContinuationSchema.safeParse({ history: [{ role: 'system', text: 'hello' }] }).success, false);
  assert.equal(VoiceContinuationSchema.safeParse({ history: Array(9).fill({ role: 'user', text: 'a' }) }).success, false);
  assert.equal(VoiceContinuationSchema.safeParse({ history: Array(3).fill({ role: 'user', text: '😀'.repeat(800) }) }).success, false);
  assert.equal(VoiceContinuationSchema.safeParse({ history: [], focusedStoryId: 'bad!' }).success, false);
  assert.equal(VoiceContinuationSchema.safeParse({ history: [], extra: true }).success, false);
});

test('hosted readiness reports time remaining until socket deadline', async () => {
  class FakeSocket extends EventEmitter {
    readyState = 1; bufferedAmount = 0; sent: Record<string, unknown>[] = [];
    send(raw: string) { this.sent.push(JSON.parse(raw)); }
    close() { this.emit('close'); } terminate() { this.emit('close'); } ping() {}
  }
  const socket = new FakeSocket();
  const service = { GET: async () => Response.json({ ready: true }), shutdown: async () => true } as unknown as ReturnType<typeof createSessionService>;
  const done = serveHostedSession(socket as unknown as WebSocket, { origin: 'https://flowpathapp.com', service, claim: async () => async () => {}, lifetimeMs: 60_000 });
  socket.emit('message', Buffer.from(JSON.stringify({ id: randomUUID(), operation: 'GET', sessionId: randomUUID(), installationId: randomUUID() })), false);
  await new Promise<void>(resolve => setImmediate(resolve));
  const response = JSON.parse(String(socket.sent[0].body));
  assert.equal(response.ready, true);
  assert.equal(response.canExtend, undefined);
  assert.ok(response.remainingMs <= 60_000 && response.remainingMs > 59_000);
  socket.emit('close'); await done;
});

function extensionHarness(t: TestContext, lifetimeMs = 620_000) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  class FakeSocket extends EventEmitter {
    readyState = 1; bufferedAmount = 0; sent: Record<string, unknown>[] = []; closeCode?: number;
    send(raw: string) { this.sent.push(JSON.parse(raw)); }
    close(code?: number) { this.closeCode = code; this.emit('close'); } terminate() { this.emit('close'); } ping() {}
  }
  const socket = new FakeSocket();
  let starts = 0, hangups = 0, releases = 0;
  const service = createSessionService({
    hostedConnection: true, apiKey: () => 'fake-test-only',
    fetch: async input => {
      if (String(input).endsWith('/hangup')) { hangups++; return new Response(null, { status: 200 }); }
      starts++; return answer();
    },
    controlFactory: () => ({ ready: Promise.resolve(), close: () => {}, selectStory: () => 1, subscribe: () => () => {} }),
  });
  const done = serveHostedSession(socket as unknown as WebSocket, {
    origin: 'http://127.0.0.1:3210', service, lifetimeMs,
    claim: async () => async () => { releases++; },
  });
  t.after(async () => { socket.emit('close'); await done; });
  const sessionId = randomUUID(), installationId = randomUUID();
  const send = async (operation: string, extra: object = {}, id = randomUUID()) => {
    socket.emit('message', Buffer.from(JSON.stringify({ id, operation, sessionId, installationId, ...extra })), false);
    for (let i = 0; i < 8 && !socket.sent.some(frame => frame.id === id); i++) await new Promise<void>(resolve => setImmediate(resolve));
    const response = socket.sent.find(frame => frame.id === id);
    return response;
  };
  return { socket, done, send, counts: () => ({ starts, hangups, releases }) };
}

test('hosted iPhone extension is explicit, single-use and preserves the existing session', async t => {
  const { send, counts } = extensionHarness(t);
  const ready = JSON.parse(String((await send('GET'))?.body));
  assert.equal(ready.canExtend, true);
  assert.ok(ready.remainingMs <= 300_000);
  const startId = randomUUID();
  assert.equal((await send('POST', { body: offer, newsMode: 'single_card' }, startId))?.status, 200);
  await send('POST', { body: offer, newsMode: 'single_card' }, startId);
  assert.equal(counts().starts, 1, 'replayed RPC cannot start another provider session');
  assert.equal((await send('EXTEND'))?.status, 409, 'early extension is denied');
  t.mock.timers.tick(270_000);
  const extended = await send('EXTEND');
  assert.equal(extended?.status, 200);
  const body = JSON.parse(String(extended?.body));
  assert.equal(body.ok, true);
  assert.equal(body.extended, true);
  assert.equal(body.remainingMs, 330_000);
  assert.equal((await send('EXTEND'))?.status, 409, 'a second extension is denied');
  assert.equal(counts().starts, 1, 'extension does not start a new provider session');
  assert.equal((await send('DELETE'))?.status, 204);
  assert.equal((await send('EXTEND'))?.status, 409, 'a closed session cannot be extended');
  assert.equal(counts().hangups, 1);
  assert.equal(counts().releases, 1);
});

for (const scenario of ['no extension', 'extended expiry', 'short host', 'web', 'interview', 'disconnect', 'wrong owner'] as const) {
  test('hosted extension protects the session boundary: ' + scenario, async t => {
    const { socket, done, send, counts } = extensionHarness(t, scenario === 'short host' ? 300_000 : 620_000);
    const start = { body: offer, ...(scenario === 'web' ? {} : { newsMode: 'single_card' }),
      ...(scenario === 'interview' ? { briefing: { mode: 'interview' } } : {}) };
    assert.equal((await send('POST', start))?.status, 200);
    t.mock.timers.tick(270_000);
    if (scenario === 'wrong owner') {
      await send('EXTEND', { installationId: randomUUID() });
      assert.equal(socket.closeCode, 1008);
    } else if (scenario === 'disconnect') {
      socket.emit('close');
    } else if (scenario === 'extended expiry') {
      assert.equal((await send('EXTEND'))?.status, 200);
      t.mock.timers.tick(329_999);
      assert.equal(counts().hangups, 0);
      t.mock.timers.tick(1);
    } else {
      if (scenario !== 'no extension') assert.equal((await send('EXTEND'))?.status, 409);
      t.mock.timers.tick(29_999);
      assert.equal(counts().hangups, 0);
      t.mock.timers.tick(1);
    }
    await done;
    assert.deepEqual(counts(), { starts: 1, hangups: 1, releases: 1 });
  });
}

test('malformed extension is denied without changing its deadline', async t => {
  const { socket, done, send } = extensionHarness(t);
  assert.equal((await send('POST', { body: offer, newsMode: 'single_card' }))?.status, 200);
  t.mock.timers.tick(270_000);
  assert.equal((await send('EXTEND', { body: '{}' }))?.status, 409);
  assert.equal((await send('EXTEND'))?.status, 200, 'a rejected malformed request does not consume the extension');
  socket.emit('close');
  await done;
});

test('hosted continuation reaches provider and control and streams captions without diagnostics', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  class FakeSocket extends EventEmitter {
    readyState = 1; bufferedAmount = 0; sent: Record<string, unknown>[] = [];
    send(raw: string) { this.sent.push(JSON.parse(raw)); }
    close() { this.emit('close'); } terminate() { this.emit('close'); } ping() {}
  }
  const socket = new FakeSocket();
  let provider: Record<string, unknown> = {};
  let controlContinuation: unknown;
  const continuation = { history: [{ role: 'user' as const, text: 'What happens next?' }], focusedStoryId: 'story_123' };
  const service = createSessionService({
    hostedConnection: true, apiKey: () => 'fake-test-only',
    fetch: async (input, init) => {
      if (String(input).endsWith('/hangup')) return new Response(null, { status: 200 });
      provider = JSON.parse(String(init?.body));
      return answer();
    },
    controlFactory: options => {
      controlContinuation = options.continuation;
      return {
        ready: Promise.resolve(), close: () => {}, selectStory: () => 1,
        subscribe: listener => {
          listener({ type: 'caption', fragment: { role: 'assistant', delta: 'A test answer', start_ms: 0, end_ms: 100 } });
          return () => {};
        },
      };
    },
  });
  const done = serveHostedSession(socket as unknown as WebSocket, { origin: 'http://127.0.0.1:3210', service, lifetimeMs: 60_000, claim: async () => async () => {} });
  t.after(async () => { socket.emit('close'); await done; });
  const sessionId = randomUUID(), installationId = randomUUID();
  const send = (operation: string, extra: object = {}) => socket.emit('message', Buffer.from(JSON.stringify({ id: randomUUID(), operation, sessionId, installationId, ...extra })), false);
  send('POST', { body: offer, newsMode: 'single_card', continuation });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(socket.sent[0].status, 200);
  assert.deepEqual(controlContinuation, continuation);
  assert.match(JSON.stringify(provider), /What happens next/);
  send('EVENTS');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(socket.sent.some(frame => typeof frame.chunk === 'string' && frame.chunk.includes('A test answer')));
  t.mock.timers.tick(60_000);
  await done;
  assert.ok(socket.sent.some(frame => typeof frame.chunk === 'string' && frame.chunk.includes('"reason":"session_limit"')));
});

test('hosted continuation is rejected for interviews before provider access', async () => {
  class FakeSocket extends EventEmitter {
    readyState = 1; bufferedAmount = 0; closeCode = 0;
    send() {} close(code: number) { this.closeCode = code; this.emit('close'); }
    terminate() { this.emit('close'); } ping() {}
  }
  const socket = new FakeSocket();
  let called = false;
  const service = { POST: async () => { called = true; return new Response(); }, shutdown: async () => true } as unknown as ReturnType<typeof createSessionService>;
  const done = serveHostedSession(socket as unknown as WebSocket, { origin: 'https://flowpathapp.com', service, claim: async () => async () => {} });
  socket.emit('message', Buffer.from(JSON.stringify({ id: randomUUID(), operation: 'POST', sessionId: randomUUID(), installationId: randomUUID(), body: offer, newsMode: 'single_card', briefing: { mode: 'interview' }, continuation: { history: [] } })), false);
  await done;
  assert.equal(socket.closeCode, 1008);
  assert.equal(called, false);
});

test('hosted iPhone mode and diagnostics are forwarded only when explicitly selected', async () => {
  for (const [newsMode, diagnostics, briefing] of [
    [undefined, true, undefined], ['single_card', false, undefined], ['single_card', true, undefined],
    ['single_card', true, { mode: 'interview' }],
    ['single_card', true, { mode: 'interview', autoSave: true }],
    ['single_card', true, { mode: 'personalized', depth: 'quick', minutes: 2, order: ['one', 'two'] }],
  ] as const) {
    class FakeSocket extends EventEmitter {
      readyState = 1;
      bufferedAmount = 0;
      sent: object[] = [];
      send(raw: string) { this.sent.push(JSON.parse(raw)); }
      close() { this.emit('close'); }
      terminate() { this.emit('close'); }
      ping() {}
    }
    const socket = new FakeSocket();
    let received: Request | undefined;
    const service = {
      POST: async (request: Request) => { received = request; return new Response('ok'); },
      shutdown: async () => true,
    } as unknown as ReturnType<typeof createSessionService>;
    const done = serveHostedSession(socket as unknown as WebSocket, { origin: 'https://flowpathapp.com', service, claim: async () => async () => {} });
    socket.emit('message', Buffer.from(JSON.stringify({ id: randomUUID(), operation: 'POST', sessionId: randomUUID(), installationId: randomUUID(), body: offer, ...(newsMode ? { newsMode, storyLimit: 30 } : {}), diagnostics, briefing })), false);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(received?.headers.get('x-news-mode'), newsMode ?? null);
    assert.equal(received?.headers.get('x-news-story-limit'), newsMode ? '30' : null);
    assert.equal(received?.headers.get('x-news-diagnostics'), newsMode && diagnostics && briefing?.mode !== 'interview' ? 'true' : null);
    assert.deepEqual(JSON.parse(received?.headers.get('x-news-briefing') ?? 'null'), briefing ?? null);
    assert.equal(socket.sent.length, 1);
    socket.emit('close');
    await done;
  }
});

test('hosted origins stay HTTPS and reject foreign, absent mutation origins and spoofed hosts', () => {
  const env = { NODE_ENV: 'test' as const, VERCEL: '1', VERCEL_URL: 'preview.vercel.app' };
  for (const host of ['flowpathapp.com', 'www.flowpathapp.com', 'news.flowpathapp.com', 'preview.vercel.app']) {
    assert.equal(localRequest(new Request(`https://${host}/api/session`, { headers: { origin: `https://${host}` } }), true, env), true);
    assert.equal(localRequest(new Request(`https://${host}/api/stories`), false, env), true);
  }
  assert.equal(localRequest(new Request('https://flowpathapp.com/api/session'), true, env), false);
  assert.equal(localRequest(new Request('https://flowpathapp.com/api/session', { headers: { origin: 'https://attacker.example' } }), true, env), false);
  assert.equal(localRequest(new Request('https://attacker.example/api/session', { headers: { origin: 'https://attacker.example' } }), true, env), false);
  assert.equal(localRequest(new Request('http://flowpathapp.com/api/session', { headers: { origin: 'http://flowpathapp.com' } }), true, env), false);
  assert.equal(localRequest(new Request('http://localhost:3210/api/session', { headers: { host: 'attacker.example', origin: 'http://attacker.example' } }), true, { NODE_ENV: 'test' }), false);
  assert.equal(localRequest(new Request('https://flowpathapp.com/api/session'), false, { NODE_ENV: 'test' }), false);
});

test('hosted database uses configured remote storage; fixtures and file paths cannot leak into Vercel', () => {
  const env = { NODE_ENV: 'test' as const, VERCEL: '1', DATABASE_URL: 'libsql://fake.example', TURSO_AUTH_TOKEN: 'fake-test-token' };
  assert.deepEqual(resolveGenerationDatabaseConfig(env), { url: env.DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN, local: false });
  assert.throws(() => resolveGenerationDatabaseConfig({ ...env, VOICE_FIXTURE_MODE: '1' }), /shared remote/);
  assert.throws(() => resolveGenerationDatabaseConfig({ NODE_ENV: 'test', VERCEL: '1' }), /shared remote/);
  assert.throws(() => resolveGenerationDatabaseConfig({ ...env, DATABASE_URL: 'https://user:password@example.com' }), /invalid/);
  assert.throws(() => resolveGenerationDatabaseConfig({ ...env, DATABASE_URL: 'postgres://fake.example' }), /invalid/);
  assert.throws(() => resolveGenerationDatabaseConfig({ ...env, TURSO_AUTH_TOKEN: '' }), /not authenticated/);
});

function database(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'voice-hosted-test-'));
  const client = createClient({ url: `file:${folder}/test.db` });
  t.after(() => { client.close(); rmSync(folder, { recursive: true, force: true }); });
  return client;
}

test('different Vercel workers verify the same Cloud Run owner through shared storage', async t => {
  const db = database(t);
  const writer = new GenerationCacheRepository(voiceDatabaseClient(db, true));
  const reader = new GenerationCacheRepository(voiceDatabaseClient(db, true));
  const key = 'hosted-installation:' + randomUUID() + ':' + randomUUID();
  const ownerToken = randomUUID();
  assert.equal(await writer.acquireLease({ key, ownerToken, now: 1000, ttlMs: 630_000 }), true);
  assert.equal(await reader.hasOwnedLease(key, ownerToken, 601_000), true);
  assert.equal(await reader.hasOwnedLease(key, randomUUID(), 601_000), false);
  assert.equal(await reader.hasOwnedLease(key, ownerToken, 631_000), false);
  await reader.releaseLease(key, ownerToken);
  assert.equal(await writer.hasOwnedLease(key, ownerToken, 601_000), false);
});

test('remote tables, indexes and maintenance are isolated from legacy FlowPath records', async t => {
  const client = database(t);
  await client.executeMultiple("CREATE TABLE generation_templates(marker TEXT); INSERT INTO generation_templates VALUES('keep'); CREATE TABLE voice_story_catalogs(marker TEXT); INSERT INTO voice_story_catalogs VALUES('keep');");
  const isolated = voiceDatabaseClient(client, true);
  const repo = new GenerationCacheRepository(isolated);
  await repo.initialize();
  await repo.acquireLease({ key: 'generation_templates', ownerToken: 'voice_stories', now: 1, ttlMs: 30 });
  const row = (await client.execute('SELECT * FROM the_voice_v1_generation_leases')).rows[0];
  assert.equal(row.cache_key, 'generation_templates');
  assert.equal(row.owner_token, 'voice_stories');
  assert.equal(await new StoryCatalogRepository(isolated).latest('test'), null);
  assert.deepEqual((await client.execute('SELECT * FROM generation_templates')).rows.map(row => row.marker), ['keep']);
  assert.deepEqual((await client.execute('SELECT * FROM voice_story_catalogs')).rows.map(row => row.marker), ['keep']);
  const indexes = (await client.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")).rows;
  assert.ok(indexes.every(row => String(row.name).startsWith('the_voice_v1_')));
});

test('voice leases isolate visitors and fresh sessions without shared admission or cooldowns', async t => {
  const repo = new GenerationCacheRepository(voiceDatabaseClient(database(t), true));
  const installationId = randomUUID();
  const sessionId = randomUUID();
  // Old deployments' still-live global locks must not affect this release.
  await repo.acquireLease({ key: 'hosted-voice:active:v1', ownerToken: 'old-release', now: 1000, ttlMs: 500_000 });
  await repo.acquireLease({ key: 'hosted-voice:start:v1', ownerToken: 'old-release', now: 1000, ttlMs: 500_000 });
  const normalID = randomUUID(), longID = randomUUID();
  const normal = await claimHostedSession(repo, normalID, randomUUID(), 1000);
  const extended = await claimHostedSession(repo, longID, randomUUID(), 1000, true);
  assert.equal(await repo.hasHostedSession(normalID, 331_000), false);
  assert.equal(await repo.hasHostedSession(longID, 601_000), true);
  assert.equal(await repo.hasHostedSession(longID, 631_000), false);
  await normal?.(); await extended?.();
  const first = await claimHostedSession(repo, installationId, sessionId, 1000);
  assert.ok(first);
  assert.equal(await repo.hasHostedSession(installationId, 1001), true);
  const other = await claimHostedSession(repo, randomUUID(), randomUUID(), 1001);
  assert.ok(other);
  assert.equal(await claimHostedSession(repo, installationId, sessionId, 1001), null, 'only replaying this exact session is rejected');
  const refreshed = await claimHostedSession(repo, installationId, randomUUID(), 1001);
  assert.ok(refreshed, 'refresh does not wait for an old session or a cooldown');
  await first();
  assert.equal(await repo.hasHostedSession(installationId, 1002), true, 'closing an old session does not remove the new one');
  await refreshed(); await other();
  assert.equal(await repo.hasHostedSession(installationId, 1003), false);
});

async function harness(t: TestContext, options: { durationMs?: number; lifetimeMs?: number; denied?: boolean; repository?: GenerationCacheRepository; cleanupFails?: boolean; create?: () => Promise<Response> } = {}) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error();
  const origin = `http://127.0.0.1:${address.port}`;
  const calls: string[] = [];
  const voices: string[] = [];
  const selections: { id: string; opening?: boolean }[] = [];
  let releases = 0;
  let claims = 0;
  const completions: Promise<void>[] = [];
  server.on('connection', socket => {
    const service = createSessionService({
      hostedConnection: true, apiKey: () => 'fake-test-only', durationMs: options.durationMs ?? 60_000,
      fetch: async (input, init) => {
        const url = String(input); calls.push(url);
        if (url.endsWith('/hangup')) return new Response(null, { status: options.cleanupFails ? 500 : 200 });
        voices.push(JSON.parse(String(init?.body)).session.audio.output.voice);
        return options.create ? options.create() : answer();
      },
      controlFactory: () => ({
        ready: Promise.resolve(), selectStory: (id, opening) => { selections.push({ id, opening }); return 1; },
        act: () => 2,
        subscribe: listener => { listener({ type: 'research', busy: false, message: '', revision: 0 }); return () => {}; },
        close: () => {},
      }),
    });
    completions.push(serveHostedSession(socket, {
      origin, service, lifetimeMs: options.lifetimeMs ?? 60_000,
      claim: async (installationId, sessionId) => {
        claims++;
        if (options.denied) return null;
        const release = options.repository ? await claimHostedSession(options.repository, installationId, sessionId) : async () => {};
        return release ? async () => { await release(); releases++; } : null;
      },
    }));
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { href: origin } } });
  let disconnects = 0;
  let disconnectReason: string | undefined;
  const transport = createSessionTransport({ hosted: true, sessionId: randomUUID(), installationId: randomUUID(), onDisconnect: reason => { disconnects++; disconnectReason = reason; } });
  t.after(async () => {
    transport.close();
    for (const socket of server.clients) socket.terminate();
    await Promise.all(completions);
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return { transport, server, calls, voices, selections, origin, done: () => Promise.all(completions), releases: () => releases, claims: () => claims, disconnects: () => disconnects, disconnectReason: () => disconnectReason };
}

test('hosted transport carries SDP, event stream, actions and hangup through the same connection', async t => {
  const h = await harness(t);
  assert.equal((await (await h.transport.fetch('/api/session')).json()).ready, true);
  assert.equal(await (await h.transport.fetch('/api/session', { method: 'POST', body: offer, headers: { 'X-News-Voice': 'vesper' } })).text(), offer);
  assert.deepEqual(h.voices, ['vesper']);
  const events = await h.transport.fetch('/api/session/events');
  const reader = events.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /"type":"research"/);
  assert.equal((await h.transport.fetch('/api/session/story', { method: 'POST', body: JSON.stringify({ headlineId: 'story-example', opening: true }) })).status, 202);
  assert.equal((await h.transport.fetch('/api/session/story', { method: 'POST', body: JSON.stringify({ headlineId: 'story-other' }) })).status, 202);
  assert.equal((await h.transport.fetch('/api/session/story', { method: 'POST', body: JSON.stringify({ headlineId: 'story-other', opening: 'true' }) })).status, 400);
  assert.deepEqual(h.selections, [{ id: 'story-example', opening: true }, { id: 'story-other', opening: undefined }]);
  assert.equal((await h.transport.fetch('/api/session/action', { method: 'POST', body: JSON.stringify({ action: { type: 'show_stories' } }) })).status, 202);
  assert.equal((await h.transport.fetch('/api/session', { method: 'POST', body: offer })).status, 409);
  await reader.cancel();
  assert.equal((await h.transport.fetch('/api/session', { method: 'DELETE' })).status, 204);
  assert.equal(h.releases(), 1, 'the hangup response confirms that the admission lock is already released');
  h.transport.close(); await h.done();
  assert.equal(h.calls.length, 2); assert.equal(h.claims(), 1); assert.equal(h.releases(), 1); assert.equal(h.disconnects(), 0);
});

test('denied hosted admission never calls the provider', async t => {
  const h = await harness(t, { denied: true });
  const response = await h.transport.fetch('/api/session', { method: 'POST', body: offer });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /This voice session is already open/);
  assert.deepEqual(h.calls, []);
});

test('concurrent hosted users and a refreshed visitor all open independent calls without waiting', async t => {
  const repository = new GenerationCacheRepository(voiceDatabaseClient(database(t), true));
  const h = await harness(t, { repository });
  const installationId = randomUUID();
  const other = createSessionTransport({ hosted: true, sessionId: randomUUID(), installationId, onDisconnect: () => {} });
  const refresh = createSessionTransport({ hosted: true, sessionId: randomUUID(), installationId, onDisconnect: () => {} });
  const transports = [h.transport, other, refresh];
  t.after(() => { for (const transport of transports) transport.close(); });
  const starts = await Promise.all(transports.map(transport => transport.fetch('/api/session', { method: 'POST', body: offer })));
  assert.deepEqual(starts.map(response => response.status), [200, 200, 200]);
  assert.equal(h.calls.length, 3);
  assert.equal((await h.transport.fetch('/api/session', { method: 'DELETE' })).status, 204);
  assert.equal((await other.fetch('/api/session/action', { method: 'POST', body: JSON.stringify({ action: { type: 'show_stories' } }) })).status, 202);
  for (const transport of [other, refresh]) await transport.fetch('/api/session', { method: 'DELETE' });
});

test('one visitor can start more than 60 hosted sessions in succession', async t => {
  const repository = new GenerationCacheRepository(voiceDatabaseClient(database(t), true));
  const h = await harness(t, { repository });
  const installationId = randomUUID();
  for (let index = 0; index < 61; index++) {
    const transport = createSessionTransport({ hosted: true, sessionId: randomUUID(), installationId, onDisconnect: () => {} });
    try {
      assert.equal((await transport.fetch('/api/session', { method: 'POST', body: offer })).status, 200);
      assert.equal((await transport.fetch('/api/session', { method: 'DELETE' })).status, 204);
    } finally {
      transport.close();
    }
  }
  assert.equal(h.calls.filter(url => !url.endsWith('/hangup')).length, 61);
  assert.equal(h.releases(), 61);
});

test('hangup waits for a canceled handshake and releases its lock before a restart can proceed', async t => {
  let finish!: (response: Response) => void;
  let created!: () => void;
  const started = new Promise<void>(resolve => { created = resolve; });
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const h = await harness(t, { create: () => { created(); return pending; } });
  const abort = new AbortController();
  const opening = h.transport.fetch('/api/session', { method: 'POST', body: offer, signal: abort.signal });
  const rejection = assert.rejects(opening, { name: 'AbortError' });
  await started; abort.abort(); await rejection;
  let acknowledged = false;
  const ended = h.transport.fetch('/api/session', { method: 'DELETE' }).then(response => { acknowledged = true; return response; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(acknowledged, false); assert.equal(h.releases(), 0);
  finish(answer());
  assert.equal((await ended).status, 204);
  assert.equal(h.calls.filter(url => url.endsWith('/hangup')).length, 1);
  assert.equal(h.releases(), 1);
});

test('connection loss hangs up the provider and notifies the browser', async t => {
  const h = await harness(t);
  await h.transport.fetch('/api/session', { method: 'POST', body: offer });
  for (const socket of h.server.clients) socket.terminate();
  await h.done();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.calls.filter(url => url.endsWith('/hangup')).length, 1);
  assert.equal(h.disconnects(), 1); assert.equal(h.releases(), 1);
});

test('canceling a handshake waits for its provider call ID and closes that call', async t => {
  let finish!: (response: Response) => void;
  let created!: () => void;
  const started = new Promise<void>(resolve => { created = resolve; });
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const h = await harness(t, { create: () => { created(); return response; } });
  const abort = new AbortController();
  const request = h.transport.fetch('/api/session', { method: 'POST', body: offer, signal: abort.signal });
  const rejection = assert.rejects(request, { name: 'AbortError' });
  await started; abort.abort(); await rejection;
  h.transport.close(); finish(answer()); await h.done();
  assert.equal(h.calls.length, 2); assert.equal(h.releases(), 1);
});

test('failed provider cleanup retains only the old session lease', async t => {
  const h = await harness(t, { cleanupFails: true });
  await h.transport.fetch('/api/session', { method: 'POST', body: offer });
  assert.equal((await h.transport.fetch('/api/session', { method: 'DELETE' })).status, 502);
  assert.equal(h.releases(), 0, 'an unsuccessful hangup must never release admission');
  h.transport.close(); await h.done();
  assert.equal(h.releases(), 0);
});

test('server lifetime closes the provider even when the browser sends nothing', async t => {
  const h = await harness(t, { lifetimeMs: 70 });
  await h.transport.fetch('/api/session', { method: 'POST', body: offer });
  await h.done();
  assert.equal(h.calls.filter(url => url.endsWith('/hangup')).length, 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.disconnectReason(), 'session_limit', 'a normal session boundary is distinguishable from a broken connection');
});

test('duplicate RPC IDs cannot repeat actions; changing the bound installation closes the socket', async t => {
  const h = await harness(t);
  const socket = new WebSocket(h.origin.replace('http:', 'ws:'));
  await once(socket, 'open');
  const id = randomUUID();
  const sessionId = randomUUID(); const installationId = randomUUID();
  const frame = { id, operation: 'POST', sessionId, installationId, body: offer };
  const received = once(socket, 'message');
  socket.send(JSON.stringify(frame)); socket.send(JSON.stringify(frame));
  await received;
  assert.equal(h.calls.filter(url => !url.endsWith('/hangup')).length, 1);
  const closed = once(socket, 'close');
  socket.send(JSON.stringify({ ...frame, id: randomUUID(), installationId: randomUUID() }));
  assert.equal((await closed)[0], 1008);
});
