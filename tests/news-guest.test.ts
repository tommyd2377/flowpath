import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { createClient } from '@libsql/client';
import { GenerationCacheRepository } from '../lib/atlas/server/generation-cache';
import { voiceDatabaseClient } from '../lib/voice-database';
import { prepareNewsGuest, readNewsGuest, reserveNewsVoice } from '../lib/news-guest';
import { createSessionService } from '../lib/session-server';

const site = 'https://flowpathapp.com';
const env = { NODE_ENV: 'test' as const, VERCEL: '1' };
const request = (origin: string, cookie = '') => new Request(site + '/api/session/guest', {
  method: 'POST', headers: { origin, cookie },
});
const guest = () => randomBytes(32).toString('hex');

test('guest preparation is same-origin and reuses a secure browser cookie', () => {
  assert.equal(prepareNewsGuest(request('https://foreign.example'), env).status, 403);
  assert.equal(prepareNewsGuest(request(site), { NODE_ENV: 'test' }).status, 403);
  const first = prepareNewsGuest(request(site), env);
  assert.equal(first.status, 204);
  const value = first.headers.get('set-cookie')!;
  assert.match(value, /^__Host-flowpath_news_guest=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict/);
  const cookie = value.split(';')[0];
  assert.ok(readNewsGuest(request(site, cookie)));
  assert.equal(prepareNewsGuest(request(site, cookie), env).headers.get('set-cookie'), null);
  assert.equal(readNewsGuest(request(site, cookie + '; ' + cookie)), undefined);
});

test('exact one browser admission atomic under concurrency with UTC daily and monthly ceilings', async t => {
  const client = createClient({ url: 'file::memory:' });
  t.after(() => client.close());
  const store = new GenerationCacheRepository(voiceDatabaseClient(client, true));
  await store.initialize();
  const dayOne = Date.UTC(2026, 10, 1);
  const browser = guest();
  const reserve = (id: string, time: number) => reserveNewsVoice(() => store, id, time);
  const first = await Promise.all(Array.from({ length: 8 }, () => reserve(browser, dayOne)));
  assert.equal(first.filter(x => x === null).length, 1);
  assert.ok(first.filter(Boolean).every(x => x?.status === 429));
  const fresh = await Promise.all(Array.from({ length: 16 }, () => reserve(guest(), dayOne)));
  assert.equal(fresh.filter(x => x === null).length, 7);
  assert.equal(await reserve(browser, dayOne + 86_400_000), null);
  let total = 9;
  for (let day = 2; day <= 10; day++) {
    const attempts = await Promise.all(Array.from({ length: 9 }, () => reserve(guest(), Date.UTC(2026, 10, day))));
    assert.ok(attempts.filter(Boolean).every(x => x?.status === 429));
    total += attempts.filter(x => x === null).length;
  }
  assert.equal(total, 60);
  assert.equal(await reserve(browser, Date.UTC(2026, 11, 1)), null);
  assert.equal((await reserveNewsVoice(() => { throw new Error('offline'); }, browser))?.status, 503);
});

test('hosted gate is fail-closed and only invoked for a validated provider start', async () => {
  let reservations = 0;
  const service = createSessionService({
    apiKey: () => 'fixture-only', hostedConnection: true,
    admitHostedStart: async () => { reservations++; return new Response(null, { status: 429 }); },
    fetch: async () => { throw new Error('Must not call provider.'); },
  });
  const base = 'http://localhost:3210';
  const body = (s: string) => new Request(base + '/api/session', {
    method: 'POST', headers: { 'content-type': 'application/sdp', origin: base }, body: s,
  });
  assert.equal((await service.GET(new Request(base + '/api/session'))).status, 200);
  assert.equal((await service.POST(body('bad'))).status, 400);
  assert.equal(reservations, 0);
  assert.equal((await service.POST(body('v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'))).status, 429);
  assert.equal(reservations, 1);
});
