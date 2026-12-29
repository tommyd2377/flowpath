import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareNewsGuest, prepareWebNewsGuest, readNewsGuest } from '../lib/news-guest';

const site = 'https://flowpathapp.com';
const env = { NODE_ENV: 'test' as const, VERCEL: '1' };
const request = (origin: string, cookie = '') => new Request(site + '/api/session/guest', {
  method: 'POST', headers: { origin, cookie },
});

test('the iPhone and News web origins each prepare their own guest and reject cross-origin requests', () => {
  const news = 'https://news.flowpathapp.com';
  for (const [host, other] of [[site, news], [news, site]]) {
    const guest = (origin: string) => prepareNewsGuest(new Request(host + '/api/session/guest', {
      method: 'POST', headers: { origin },
    }), env);
    const response = guest(host);
    assert.equal(response.status, 204);
    assert.doesNotMatch(response.headers.get('set-cookie')!, /;\s*Domain=/i);
    assert.equal(guest(other).status, 403);
  }
});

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

test('web signaling gets a separate anonymous marker without exposing or weakening its cookie', async () => {
  const response = prepareWebNewsGuest(request(site), env);
  const { guest } = await response.json();
  assert.match(guest, /^[a-f0-9]{64}$/);
  const cookie = response.headers.get('set-cookie')!;
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
  assert.ok(!cookie.includes(guest));
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(prepareWebNewsGuest(request('https://foreign.example'), env).status, 403);
});
