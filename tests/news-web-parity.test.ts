import assert from 'node:assert/strict';
import test from 'node:test';
import { appendConversation, continuationHeader, conversationContinuation } from '../lib/news-conversation';
import { NewsIssueLog, issueReport } from '../lib/news-issues';
import { readableAccent, validAccent } from '../lib/news-appearance';
import { createSessionService } from '../lib/session-server';
import { randomUUID } from 'node:crypto';
import { emptyDisplay } from '../lib/visual-contracts';
import { createFixtureStartResponse } from '../lib/atlas/server/fixtures';
import { buildExplorationProgram } from '../components/exploration-program';
import { createParser } from '@openuidev/react-lang';
import { explorationLibrary } from '../components/exploration-library';

const offer = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';

test('conversation memory merges fragments, bounds UTF-8 and never adds system messages', () => {
  let history = appendConversation([], 'user', 'Hello');
  history = appendConversation(history, 'user', ' again');
  assert.deepEqual(history, [{ role: 'user', text: 'Hello again' }]);
  const unicode = { history: [{ role: 'user' as const, text: 'Let’s compare 東京 🌍.' }] };
  const headers = new Headers({ 'X-News-Continuation': continuationHeader(unicode) });
  assert.deepEqual(JSON.parse(headers.get('X-News-Continuation')!), unicode);
  for (let i = 0; i < 20; i++) history = appendConversation(history, i % 2 ? 'assistant' : 'user', '😀'.repeat(800));
  assert.ok(history.length <= 8);
  assert.ok(new TextEncoder().encode(history.map(item => item.text).join('')).length <= 6400);
  assert.deepEqual(conversationContinuation(history, 'bad id', null), { history: [], resume: true });
});

test('issue marks include only bounded operational events, honor opt-in and exclude interviews', () => {
  let now = 1_000_000;
  const log = new NewsIssueLog(() => now);
  log.begin(true); log.record('connected'); log.mark(); assert.equal(log.marks.length, 0);
  log.begin(false); log.record('connected');
  now += 91_000; log.record('story'); log.mark();
  now += 5000; log.record('screen interrupted');
  assert.deepEqual(log.marks[0].entries.map(item => item.event), ['story', 'screen interrupted']);
  now += 6000; log.record('extension added');
  assert.equal(log.marks[0].entries.length, 2);
  const report = issueReport('Voice', 'A problem', log.marks, true);
  assert.match(report, /screen interrupted/); assert.doesNotMatch(report, /extension added/);
  assert.doesNotMatch(issueReport('Voice', 'A note', log.marks, false), /screen interrupted/);
  log.end(); assert.ok(log.recentReport()); now += 90_001; assert.equal(log.recentReport(), null);
  log.clear(); assert.equal(log.marks.length, 0);
});

test('appearance rejects malformed colors and supplies readable light/dark shades', () => {
  assert.equal(validAccent('red'), false); assert.equal(validAccent('#aabbcc'), true);
  assert.notEqual(readableAccent('#ffffff', false), '#ffffff');
  assert.notEqual(readableAccent('#000000', true), '#000000');
});

test('news panels keep story, latest answer and sources separate without exposing paths', () => {
  const headline = { id: 'web-panel-story', title: 'A city considers a transit plan', publisher: 'News', publisherUrl: 'https://news.example/', googleNewsUrl: 'https://news.example/transit', publishedAt: null };
  const result = createFixtureStartResponse({ installationId: randomUUID(), graphId: randomUUID(), headline });
  if (result.kind !== 'atlas') throw new Error('Expected atlas');
  const display = { ...emptyDisplay(), view: 'exploration' as const, headline,
    exploration: { kind: 'exploration' as const, headline, snapshot: result.snapshot, choices: result.nodes, graphId: randomUUID() },
    insight: { title: 'The trade-offs', summary: 'Funding is uncertain.', points: [], assumptions: [], signals: [] },
    research: { kind: 'web_research' as const, status: 'supported' as const, question: 'Funding?', researchedAt: '', findings: [], implications: [], uncertainties: [], sources: [{ id: 'followup', title: 'Follow-up', url: 'https://followup.example/report', domain: 'followup.example' }] },
  };
  for (const panel of ['story', 'answer', 'sources'] as const) {
    const program = buildExplorationProgram(display, panel);
    const parsed = createParser(explorationLibrary.toJSONSchema(), explorationLibrary.root).parse(program);
    assert.deepEqual(parsed.meta.errors, []);
    assert.doesNotMatch(program, /ChoiceCards\(|PathComparison\(|ScenarioDetail\(/);
    if (panel === 'story') { assert.match(program, /StoryOverview\(/); assert.doesNotMatch(program, /ConversationInsight\(/); }
    if (panel === 'answer') { assert.match(program, /ConversationInsight\(/); assert.doesNotMatch(program, /ResearchUpdate\(/); }
    if (panel === 'sources') { assert.match(program, /followup.example/); assert.match(program, /EvidencePanel\(/); }
  }
});

test('local continuation accepts a bounded JSON envelope and extends the same session once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  let starts = 0, hangups = 0;
  const id = randomUUID(), installation = randomUUID();
  const service = createSessionService({ apiKey: () => 'fake-only',
    fetch: async input => { if (String(input).endsWith('/hangup')) { hangups++; return new Response(null, { status: 200 }); }
      starts++; return Response.json({ session: { id: 'live_mock' }, transport: { type: 'webrtc', sdp: offer } }); },
    controlFactory: options => { assert.deepEqual(options.continuation?.history, [{ role: 'user', text: 'Our prior question' }]);
      return { ready: Promise.resolve(), close: () => {}, selectStory: () => 1, subscribe: () => () => {} }; },
  });
  const request = (path: string, body?: string) => new Request('http://127.0.0.1:3210' + path, { method: 'POST',
    headers: { origin: 'http://127.0.0.1:3210', 'x-voice-session': id, 'x-voice-installation': installation, 'x-news-mode': 'single_card', 'content-type': 'application/json' }, body });
  const response = await service.POST(request('/api/session', JSON.stringify({ sdp: offer, continuation: { history: [{ role: 'user', text: 'Our prior question' }], resume: true } })));
  assert.equal(response.status, 200); assert.equal(response.headers.get('X-Voice-Can-Extend'), 'true');
  assert.equal((await service.EXTEND(request('/api/session/extend'))).status, 409);
  t.mock.timers.tick(270_000);
  assert.equal((await service.EXTEND(request('/api/session/extend'))).status, 200);
  assert.equal((await service.EXTEND(request('/api/session/extend'))).status, 409);
  t.mock.timers.tick(329_999); assert.equal(hangups, 0);
  t.mock.timers.tick(1); await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(starts, 1); assert.equal(hangups, 1); await service.shutdown();
});
