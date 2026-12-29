import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as http } from 'node:http';
import test from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import WebSocket from 'ws';
import { createVoiceServer, serviceIdentity } from '../cloud/voice/server';
import { createVoiceDataClient } from '../lib/cloud-voice-data';
import { handleVoiceData } from '../lib/news-voice-data';
import { verifyVoiceIdentity } from '../lib/voice-identity';
import { VOICE_DATA_URL } from '../lib/voice-data-url';
import { createSessionService } from '../lib/session-server';
import { NEWS_VOICE_ORIGIN as origin } from '../lib/local-request';
import type { explorationService } from '../lib/exploration-server';

test('only the intended Google identity and audience can use voice data', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const claims = { email: 'flowpath-news-voice@flowpath-studio.iam.gserviceaccount.com', email_verified: true,
    aud: VOICE_DATA_URL, iss: 'https://accounts.google.com', sub: 'test-only' };
  const check = async (changes: object) => {
    const token = await new SignJWT({ ...claims, ...changes }).setProtectedHeader({ alg: 'RS256' }).setIssuedAt().setExpirationTime('1m').sign(privateKey);
    const request = new Request(VOICE_DATA_URL, { headers: { authorization: 'Bearer ' + token } });
    return verifyVoiceIdentity(request, async () => publicKey, 'test-only');
  };
  assert.equal(await check({}), true);
  for (const change of [{ email_verified: false }, { email: 'someone-else' }, { sub: 'wrong' }, { aud: 'another-service' }, { iss: 'foreign' }]) {
    assert.equal(await check(change), false);
  }
  assert.equal(await serviceIdentity(async (url, options) => {
    assert.equal(new URL(String(url)).searchParams.get('audience'), VOICE_DATA_URL);
    assert.equal(options?.redirect, 'error');
    return new Response('mock', { headers: { 'Metadata-Flavor': 'Google' } });
  }), 'mock');
});

test('Cloud Run guest, iPhone socket and Vercel bridge preserve one call and release on End', { timeout: 12000 }, async t => {
  const previous = process.env.K_SERVICE;
  process.env.K_SERVICE = 'flowpath-news-voice';
  t.after(() => { if (previous) process.env.K_SERVICE = previous; else delete process.env.K_SERVICE; });
  const leases = new Map<string, string>();
  const repository = {
    acquireLease: async ({ key, ownerToken }: {key: string; ownerToken: string}) => { if (leases.has(key)) return false; leases.set(key, ownerToken); return true; },
    hasOwnedLease: async (key: string, owner: string) => leases.get(key) === owner,
    releaseLease: async (key: string, owner: string) => { if (leases.get(key) === owner) leases.delete(key); },
  };
  const createData = () => createVoiceDataClient(async () => 'synthetic', async (url, options) => handleVoiceData(new Request(url, options), {
    hosted: true, verify: async request => request.headers.get('authorization') === 'Bearer synthetic', repository,
    exploration: { listStories: async () => ({ items: [{ id: 'story_123' }] }) } as unknown as typeof explorationService,
  }));
  let data = createData();
  const offer = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
  let starts = 0, hangups = 0;
  const app = createVoiceServer(() => { data = createData(); return ({
    claim: data.claim,
    service: createSessionService({ hostedConnection: true, apiKey: () => 'dummy', fetch: async url => {
      if (String(url).endsWith('/hangup')) { hangups++; return new Response(null); }
      starts++; return Response.json({ session: { id: 'live_mock' }, transport: { type: 'webrtc', sdp: offer } });
    }, controlFactory: () => ({ ready: Promise.resolve(), close: () => {}, selectStory: () => 1, subscribe: () => () => {} }) }),
  }); }, async () => true);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(() => app.shutdown());
  const address = app.server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  const host = new URL(origin).host;
  async function call(path: string, headers = { host, origin }) {
    const request = http({ hostname: '127.0.0.1', port, headers, path, method: 'POST' });
    request.end();
    const [response] = await once(request, 'response');
    response.resume();
    return response;
  }
  assert.equal((await call('/api/stories')).statusCode, 404);
  assert.equal((await call('/api/session/guest', { host, origin: 'https://flowpathapp.com' })).statusCode, 403);
  const guest = await call('/api/session/guest');
  assert.equal(guest.statusCode, 204);
  assert.match(guest.headers['set-cookie'][0], /Secure; HttpOnly; SameSite=Strict/);
  const cookie = guest.headers['set-cookie'][0].split(';')[0];
  const endpoint = 'ws://127.0.0.1:' + address.port + '/api/session/connect';
  const denied = new WebSocket(endpoint, { headers: { host, origin } });
  const [error] = await once(denied, 'error');
  assert.match(error.message, /403/);
  const socket = new WebSocket(endpoint, { headers: { host, origin, cookie } });
  await once(socket, 'open');
  const sessionId = randomUUID(), installationId = randomUUID();
  async function rpc(operation: string, extra = {}) {
    socket.send(JSON.stringify({ operation, installationId, sessionId, id: randomUUID(), ...extra }));
    return JSON.parse(String((await once(socket, 'message'))[0]));
  }
  assert.equal(JSON.parse((await rpc('GET')).body).canExtend, true);
  assert.equal((await rpc('POST', { newsMode: 'single_card', body: offer })).status, 200);
  assert.equal(leases.size, 1);
  assert.equal((await data.exploration.listStories!()).items[0].id, 'story_123');
  assert.equal((await rpc('EXTEND')).status, 409);
  assert.equal((await rpc('DELETE')).status, 204);
  assert.deepEqual([starts, hangups, leases.size], [1, 1, 0]);
  socket.close();
  await once(socket, 'close');

  const marker = 'flowpath-news-guest-v1.' + 'a'.repeat(64);
  for (const [webOrigin, protocol] of [['https://foreign.example', marker], ['https://flowpathapp.com', 'invalid'], ['https://flowpathapp.com', undefined]] as const) {
    const deniedWeb = protocol ? new WebSocket(endpoint, protocol, { headers: { host, origin: webOrigin } })
      : new WebSocket(endpoint, { headers: { host, origin: webOrigin } });
    const [failure] = await once(deniedWeb, 'error');
    assert.match(failure.message, /403/);
  }
  assert.equal(starts, 1, 'denied web upgrades never start a provider call');
  const web = new WebSocket(endpoint, marker, { headers: { host, origin: 'https://flowpathapp.com' } });
  await once(web, 'open');
  assert.equal(web.protocol, marker);
  const webSession = randomUUID();
  const webRpc = async (operation: string, extra = {}) => {
    web.send(JSON.stringify({ operation, installationId, sessionId: webSession, id: randomUUID(), ...extra }));
    return JSON.parse(String((await once(web, 'message'))[0]));
  };
  assert.equal(JSON.parse((await webRpc('GET')).body).canExtend, true);
  assert.equal(starts, 1, 'readiness alone is free of model calls');
  assert.equal((await webRpc('POST', { newsMode: 'single_card', storyLimit: 30, body: offer })).status, 200);
  assert.equal((await webRpc('DELETE')).status, 204);
  assert.deepEqual([starts, hangups, leases.size], [2, 2, 0]);
  web.close(); await once(web, 'close');
});
