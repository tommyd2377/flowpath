import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceDataClient } from '../lib/cloud-voice-data';

const make = (lines: object[]) => new Response(lines.map(x => JSON.stringify(x)).join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } });

test('bridge binds one owner, uses fixed HTTPS destination and streams updates', async () => {
  const calls: Record<string, unknown>[] = [];
  const fake: typeof fetch = async (input, init) => {
    assert.equal(input, 'https://flowpathapp.com/api/session/voice-data');
    assert.equal(init?.redirect, 'error');
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer synthetic');
    const body = JSON.parse(String(init?.body)); calls.push(body);
    return make(body.op === 'selectStory' ? [{ update: { progress: 1 } }, { result: { ok: true } }] : [{ result: true }]);
  };
  const client = createVoiceDataClient(async () => 'synthetic', fake);
  const release = await client.claim('installation', 'session', true);
  assert.ok(release);
  let seen: unknown;
  await client.exploration.selectStory('installation', 'headline', undefined, value => { seen = value; });
  assert.deepEqual(seen, { progress: 1 });
  await release();
  assert.equal(new Set(calls.map(x => x.ownerToken)).size, 1);
  assert.deepEqual(calls.map(x => x.op), ['claim', 'selectStory', 'release']);
  await assert.rejects(client.exploration.search('installation', 'question'));
});

test('bridge rejects malformed and incomplete responses without retry', async () => {
  for (const response of [new Response('oops', { status: 500 }), make([{ update: {} }]), make([{ result: true }, { result: true }])]) {
    let count = 0;
    const client = createVoiceDataClient(async () => 'synthetic', async () => { count++; return response; });
    await assert.rejects(client.claim('installation', 'session', false));
    assert.equal(count, 1);
  }
});

test('bridge deduplicates simultaneous matching selections', async () => {
  let selects = 0;
  const client = createVoiceDataClient(async () => 'synthetic', async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.op === 'selectStory') { selects++; await new Promise(resolve => setTimeout(resolve, 5)); return make([{ result: { ok: true } }]); }
    return make([{ result: true }]);
  });
  const release = await client.claim('installation', 'session', true);
  await Promise.all([client.exploration.selectStory('installation', 'headline'), client.exploration.selectStory('installation', 'headline')]);
  assert.equal(selects, 1);
  await release?.();
});

test('release cancels active selection and rejects queued work', async () => {
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const ops: string[] = [];
  const client = createVoiceDataClient(async () => 'synthetic', async (_input, init) => {
    const op = JSON.parse(String(init?.body)).op as string;
    ops.push(op);
    if (op === 'selectStory') {
      started();
      return await new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    }
    return make([{ result: true }]);
  });
  const release = await client.claim('installation', 'session', true);
  const selection = client.exploration.selectStory('installation', 'headline');
  await ready;
  const queued = client.exploration.search('installation', 'question');
  const closing = release!();
  await assert.rejects(selection);
  await assert.rejects(queued);
  await closing;
  assert.deepEqual(ops, ['claim', 'selectStory', 'release']);
});

test('End cancels ongoing research even when no caller signal was provided', async () => {
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const client = createVoiceDataClient(async () => 'synthetic', async (_input, init) => {
    if (JSON.parse(String(init?.body)).op === 'search') {
      started();
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    }
    return make([{ result: true }]);
  });
  const release = await client.claim('installation', 'session', true);
  const active = client.exploration.search('installation', 'question');
  await ready;
  const closing = release!();
  await assert.rejects(active, /aborted/);
  await closing;
});
