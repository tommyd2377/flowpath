import assert from 'node:assert/strict';
import test from 'node:test';
import { createInterviewControl, runInterviewTurn } from '../lib/briefing-interview';
import { FakeLiveSocket, flushLive } from './helpers/live-fixture';
import type WebSocket from 'ws';

test('interview proposes only a validated profile for phone confirmation', async () => {
  const drafts: unknown[] = [];
  const response = await runInterviewTurn({ apiKey: 'synthetic', signal: new AbortController().signal, transcripts: [], onUsage() {}, onDraft: draft => drafts.push(draft),
    fetch: async () => Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: JSON.stringify({ interests: ['science'], depth: 'deep', minutes: 10 }) }] }) });
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0], { name: '', background: '', region: '', interests: ['science'], depth: 'deep', minutes: 10, perspective: '' });
  assert.match(response.text, /review/i);
});

test('invalid profile cannot reach the phone', async () => {
  const drafts: unknown[] = [];
  await runInterviewTurn({ apiKey: 'synthetic', signal: new AbortController().signal, transcripts: [], onUsage() {}, onDraft: draft => drafts.push(draft),
    fetch: async () => Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: JSON.stringify({ minutes: 300 }) }] }) });
  assert.equal(drafts.length, 0);
});

test('automatic interview prepares a profile without falsely claiming a save', async () => {
  const drafts: unknown[] = [];
  let request: Record<string, unknown> = {};
  const profile = { name: '', background: '', region: '', interests: ['Science'], depth: 'deep', minutes: 5, perspective: '' };
  const response = await runInterviewTurn({ apiKey: 'synthetic', autoSave: true, finish: true, signal: new AbortController().signal,
    transcripts: [{ role: 'user', delta: 'Science, in depth.', start_ms: 0, end_ms: 200 }], onUsage() {}, onDraft: draft => drafts.push(draft),
    fetch: async (_url, init) => { request = JSON.parse(String(init?.body)); return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: JSON.stringify(profile) }] }); } });
  assert.equal(drafts.length, 1);
  assert.match(String(request.instructions), /summary alone is not agreement/i);
  assert.match(String(request.instructions), /cancels, do not call/i);
  assert.equal(response.silent, true);
  assert.doesNotMatch(response.text, /saved|review/i);
});

test('an empty interview or incomplete tool result cannot replace saved preferences', async () => {
  let calls = 0;
  for (const delta of ['[breath]', 'Science']) {
    await runInterviewTurn({ apiKey: 'synthetic', autoSave: true, finish: true, signal: new AbortController().signal,
      transcripts: [{ role: 'user', delta, start_ms: 0, end_ms: 200 }], onUsage() {}, onDraft() { assert.fail('unexpected profile'); },
      fetch: async () => { calls++; return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: '{}' }] }); } });
  }
  assert.equal(calls, 1);
});

test('a spoken finish sends one complete automatic profile and no review prompt', async t => {
  const socket = new FakeLiveSocket();
  const profile = { name: '', background: '', region: '', interests: ['Science'], depth: 'deep', minutes: 5, perspective: '' };
  const drafts: unknown[] = [];
  let calls = 0;
  const control = createInterviewControl({ apiKey: 'synthetic', callId: 'fixture', installationId: 'fixture', onFatal() {},
    briefing: { mode: 'interview', autoSave: true },
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async () => { calls++; return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: JSON.stringify(profile) }] }); },
  });
  t.after(() => control.close());
  control.subscribe(event => { if (event.type === 'briefing_draft') drafts.push(event.profile); });
  socket.open(); await control.ready;
  control.interview?.('start_interview');
  control.interview?.('finish_interview');
  assert.equal(calls, 0);
  socket.user('Science in depth. Yes, finish and save.');
  await flushLive(); await flushLive();
  control.interview?.('finish_interview');
  assert.equal(calls, 1);
  assert.deepEqual(drafts, [profile]);
  assert.doesNotMatch(JSON.stringify(socket.sent), /review|your preferences are saved/i);
});

test('manual finish proposes one draft without a model delegation', async () => {
  const socket = new FakeLiveSocket();
  const events: string[] = [];
  let calls = 0;
  const control = createInterviewControl({ apiKey: 'synthetic', callId: 'fixture', installationId: 'fixture', onFatal() {},
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async () => { calls++; return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: '{}' }] }); },
  });
  control.subscribe(event => events.push(event.type));
  socket.open(); await control.ready;
  control.interview?.('start_interview');
  control.interview?.('finish_interview');
  control.interview?.('finish_interview');
  await flushLive(); await flushLive();
  assert.equal(calls, 1);
  assert.equal(events.filter(event => event === 'briefing_draft').length, 1);
  assert.equal(events.includes('diagnostic'), false);
  await control.close();
});

test('correcting an answer during review invalidates the previous draft and permits another review', async t => {
  const socket = new FakeLiveSocket();
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const events: string[] = [];
  const control = createInterviewControl({ apiKey: 'synthetic', callId: 'fixture', installationId: 'fixture', onFatal() {},
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)).tool_choice, { type: 'function', name: 'propose_profile' });
      if (++calls === 1) await blocked;
      return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: '{}' }] });
    },
  });
  t.after(() => control.close());
  control.subscribe(event => events.push(event.type === 'research' ? String(event.busy) : event.type));
  socket.open(); await control.ready;
  assert.throws(() => control.interview?.('finish_interview'));
  control.interview?.('start_interview');
  control.interview?.('finish_interview');
  control.observeAudio?.({ inputActive: true, outputActive: false });
  release(); await flushLive(); await flushLive();
  assert.equal(events.includes('briefing_draft'), false);
  assert.equal(events.at(-1), 'false');
  control.observeAudio?.({ inputActive: false, outputActive: false });
  control.interview?.('finish_interview');
  await flushLive(); await flushLive();
  assert.equal(events.filter(event => event === 'briefing_draft').length, 1);
});
