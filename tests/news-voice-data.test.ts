import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { handleVoiceData } from '../lib/news-voice-data';
import type { explorationService } from '../lib/exploration-server';

test('bridge requires identity and an owned lease and streams updates before results', async () => {
  const id = { installationId: randomUUID(), sessionId: randomUUID(), ownerToken: randomUUID() };
  let owner = '', touched = 0;
  const repository = {
    acquireLease: async ({ ownerToken }: { ownerToken: string }) => { touched++; if (owner) return false; owner = ownerToken; return true; },
    hasOwnedLease: async (_key: string, token: string) => { touched++; return owner === token; },
    releaseLease: async (_key: string, token: string) => { touched++; if (owner === token) owner = ''; },
  };
  const exploration = { listStories: async (_signal: AbortSignal, onUpdate: (v: object) => void) => {
    onUpdate({ stage: 'partial' }); return { complete: true };
  } } as unknown as typeof explorationService;
  let authorized = false;
  const deps = { hosted: true, verify: async () => authorized, repository, exploration };
  const call = (body: object, host = 'flowpathapp.com') => handleVoiceData(new Request(`https://${host}/api/session/voice-data`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), deps);
  assert.equal((await call({ ...id, op: 'claim', canExtend: true })).status, 403);
  assert.equal(touched, 0);
  authorized = true;
  assert.equal((await call({ ...id, op: 'claim', canExtend: true }, 'example.com')).status, 403);
  assert.equal(touched, 0);
  assert.deepEqual(await (await call({ ...id, op: 'claim', canExtend: true })).text(), '{"result":true}\n');
  assert.deepEqual(await (await call({ ...id, ownerToken: randomUUID(), op: 'listStories' })).text(), '{"error":true}\n');
  assert.deepEqual(await (await call({ ...id, op: 'listStories' })).text(), '{"update":{"stage":"partial"}}\n{"result":{"complete":true}}\n');
  assert.equal((await call({ ...id, op: 'search', question: 'x'.repeat(1201) })).status, 400);
  assert.equal((await call({ ...id, op: 'execute', name: 'x', args: { data: 'x'.repeat(17_000) } })).status, 413);
  assert.equal(await (await call({ ...id, op: 'release' })).text(), '{"result":true}\n');
  assert.equal(await (await call({ ...id, op: 'listStories' })).text(), '{"error":true}\n');
});

test('overlapping stateful operations run serially and retain story selection', async () => {
  const id = { installationId: randomUUID(), sessionId: randomUUID(), ownerToken: randomUUID() };
  const leases = new Map<string, string>();
  const repository = {
    acquireLease: async ({ key, ownerToken }: { key: string; ownerToken: string }) => {
      if (leases.has(key)) return false;
      leases.set(key, ownerToken); return true;
    },
    hasOwnedLease: async (key: string, owner: string) => leases.get(key) === owner,
    releaseLease: async (key: string, owner: string) => { if (leases.get(key) === owner) leases.delete(key); },
  };
  const steps: string[] = [];
  let unblock!: () => void;
  const hold = new Promise<void>(resolve => { unblock = resolve; });
  const exploration = {
    selectStory: async () => { steps.push('select start'); await hold; steps.push('select end'); return {}; },
    search: async (_id: string, _question: string, _signal: AbortSignal, headline: string) => { steps.push(headline); return {}; },
  } as unknown as typeof explorationService;
  const deps = { hosted: true, verify: async () => true, repository, exploration };
  const call = (body: object) => handleVoiceData(new Request('https://flowpathapp.com/api/session/voice-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), deps);
  await (await call({ ...id, op: 'claim', canExtend: true })).text();
  const first = await call({ ...id, op: 'selectStory', headlineId: 'headline-one' });
  while (!steps.length) await new Promise(resolve => setTimeout(resolve, 1));
  const second = await call({ ...id, op: 'search', question: 'Why?', expectedHeadlineId: 'headline-one' });
  unblock();
  await Promise.all([first.text(), second.text()]);
  assert.deepEqual(steps, ['select start', 'select end', 'headline-one']);
  assert.equal(leases.size, 1);
});

test('a revised search waits for canceled remote work to release its lease', async () => {
  const id = { installationId: randomUUID(), sessionId: randomUUID(), ownerToken: randomUUID() };
  const leases = new Map<string, string>();
  let time = 0, waits = 0, started!: () => void, finish!: () => void;
  const began = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { finish = resolve; });
  const repository = {
    acquireLease: async ({ key, ownerToken }: { key: string; ownerToken: string }) => {
      if (leases.has(key)) return false;
      leases.set(key, ownerToken); return true;
    },
    hasOwnedLease: async (key: string, owner: string) => leases.get(key) === owner,
    releaseLease: async (key: string, owner: string) => { if (leases.get(key) === owner) leases.delete(key); },
  };
  let calls = 0;
  const exploration = {
    search: async () => {
      calls++;
      if (calls === 1) { started(); await held; }
      return { success: true };
    },
  } as unknown as typeof explorationService;
  const deps = { hosted: true, verify: async () => true, repository, exploration,
    now: () => time,
    wait: async (ms: number) => {
      time += ms;
      waits++;
      if (time >= 4_500) { finish(); await new Promise(resolve => setImmediate(resolve)); }
    },
  };
  const call = (body: object, signal?: AbortSignal) => handleVoiceData(new Request('https://flowpathapp.com/api/session/voice-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  }), deps);
  await (await call({ ...id, op: 'claim', canExtend: true })).text();
  const firstAbort = new AbortController();
  const first = await call({ ...id, op: 'search', question: 'Initial question' }, firstAbort.signal);
  await began;
  firstAbort.abort();
  const second = await call({ ...id, op: 'search', question: 'Revised question' });
  assert.equal(await second.text(), '{"result":{"success":true}}\n');
  await first.text();
  assert.equal(calls, 2);
  assert.equal(time, 4_500);
  assert.ok(waits <= 20);
  assert.equal(leases.size, 1);
});

test('a canceled waiting search never starts research', async () => {
  const id = { installationId: randomUUID(), sessionId: randomUUID(), ownerToken: randomUUID() };
  const abort = new AbortController();
  let calls = 0;
  const repository = {
    acquireLease: async ({ key }: { key: string }) => !key.startsWith('hosted-voice-operation:'),
    hasOwnedLease: async () => true,
    releaseLease: async () => {},
  };
  const exploration = { search: async () => { calls++; return {}; } } as unknown as typeof explorationService;
  const deps = { hosted: true, verify: async () => true, repository, exploration,
    now: () => 0, wait: async () => { abort.abort(); } };
  const request = new Request('https://flowpathapp.com/api/session/voice-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...id, op: 'search', question: 'A question' }), signal: abort.signal,
  });
  assert.equal(await (await handleVoiceData(request, deps)).text(), '{"error":true}\n');
  assert.equal(calls, 0);
});

test('a busy search times out without starting research', async () => {
  const id = { installationId: randomUUID(), sessionId: randomUUID(), ownerToken: randomUUID() };
  let time = 0, calls = 0;
  const repository = {
    acquireLease: async ({ key }: { key: string }) => !key.startsWith('hosted-voice-operation:'),
    hasOwnedLease: async () => true,
    releaseLease: async () => {},
  };
  const exploration = { search: async () => { calls++; return {}; } } as unknown as typeof explorationService;
  const deps = { hosted: true, verify: async () => true, repository, exploration,
    now: () => time, wait: async (ms: number) => { time += ms; } };
  const request = new Request('https://flowpathapp.com/api/session/voice-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...id, op: 'search', question: 'A question' }),
  });
  assert.equal(await (await handleVoiceData(request, deps)).text(), '{"error":true}\n');
  assert.equal(time, 15_000);
  assert.equal(calls, 0);
});

test('the voice relay closing its reader cancels research and releases the operation lease', async () => {
  const id = { installationId: randomUUID(), sessionId: randomUUID(), ownerToken: randomUUID() };
  let entered!: () => void, released!: () => void, canceled = false;
  const began = new Promise<void>(resolve => { entered = resolve; });
  const finished = new Promise<void>(resolve => { released = resolve; });
  const repository = {
    acquireLease: async () => true, hasOwnedLease: async () => true,
    releaseLease: async () => { released(); },
  };
  const exploration = {
    search: async (_id: string, _question: string, signal: AbortSignal) => {
      entered();
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { canceled = true; resolve(); }, { once: true }));
      signal.throwIfAborted();
    },
  } as unknown as typeof explorationService;
  const response = await handleVoiceData(new Request('https://flowpathapp.com/api/session/voice-data', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...id, op: 'search', question: 'An old question' }),
  }), { hosted: true, verify: async () => true, repository, exploration });
  await began;
  await response.body!.cancel();
  await finished;
  assert.equal(canceled, true);
});
