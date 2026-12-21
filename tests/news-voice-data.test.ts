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
