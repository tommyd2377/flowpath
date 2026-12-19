import assert from 'node:assert/strict';
import test from 'node:test';
import { GET } from '../app/benjamin-franklin/route';

test('the Franklin shortcut leads only to the published Studio demo without forwarding query data', () => {
  const response = GET(new Request('https://flowpathapp.com/benjamin-franklin?next=https://example.org', {
    headers: { host: 'flowpathapp.com' },
  }));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get('location'), 'https://flowpath.studio/w/c538ac44-883b-4d96-8785-4ddf8a151efb');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
});

test('the Franklin shortcut does not appear on News, www or other deployment hosts', () => {
  for (const host of ['news.flowpathapp.com', 'www.flowpathapp.com', 'example.org']) {
    const response = GET(new Request(`https://${host}/benjamin-franklin`, {
      headers: { host, 'x-forwarded-host': 'flowpathapp.com' },
    }));
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('location'), null);
  }
});
