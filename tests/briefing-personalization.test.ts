import assert from 'node:assert/strict';
import test from 'node:test';
import { BriefingProfileSchema, briefingGuidance, orderBriefing } from '../lib/briefing-profile';
import { BriefingGuidanceSchema } from '../lib/briefing-guidance';
import { ExplorationDisplaySchema, emptyDisplay } from '../lib/visual-contracts';
import { ScreenSnapshotSchema } from '../lib/screen-contracts';
import { FIXTURE_HEADLINES, StoryCatalogResponseSchema } from '../lib/story-contracts';

const stories = (titles: string[]) => titles.map((title, i) => ({ id: `story-${String(i).padStart(3, '0')}`, title, summary: '', whyItMatters: '' }));
const shared = ['Major US decision', 'Major world emergency', 'Major scientific discovery'];

test('location aliases, profession and interests prioritize the rest without moving the shared first three', () => {
  const input = stories([...shared, 'Foreign minister appoints deputy', 'Film industry changes streaming contracts', 'New York City expands subway service', 'Renewable energy pilot begins']);
  const profile = BriefingProfileSchema.parse({ region: 'NYC', background: 'Actor', interests: ['Climate'] });
  const ranked = orderBriefing(input, profile);
  assert.deepEqual(ranked.slice(0, 3), input.slice(0, 3));
  assert.deepEqual(ranked.slice(3).map(s => s.title), [input[5].title, input[6].title, input[4].title, input[3].title]);
  assert.deepEqual(orderBriefing(input, null), input);
  assert.deepEqual(input.map(s => s.title), [...shared, 'Foreign minister appoints deputy', 'Film industry changes streaming contracts', 'New York City expands subway service', 'Renewable energy pilot begins']);
});

test('whole place names avoid matching unrelated places and short interests still work', () => {
  const input = stories([...shared, 'New Hampshire changes school funding', 'New York expands transit funding', 'AI chip production increases']);
  assert.equal(orderBriefing(input, BriefingProfileSchema.parse({ region: 'New York' }))[3].id, input[4].id);
  assert.equal(orderBriefing(input, BriefingProfileSchema.parse({ interests: ['AI'] }))[3].id, input[5].id);
  assert.deepEqual(orderBriefing(input, BriefingProfileSchema.parse({})), input);
  assert.deepEqual(orderBriefing(input.slice(0, 2), BriefingProfileSchema.parse({ region: 'NYC' })), input.slice(0, 2));
});

test('profession matching finds related reporting and ties retain the original editorial order', () => {
  for (const [profession, headline] of [['Teacher', 'University changes education funding'], ['Nurse', 'Hospitals expand patient services'], ['Software developer', 'Cybersecurity rules take effect']]) {
    const input = stories([...shared, 'Unrelated development', headline, 'Another unrelated development']);
    const ranked = orderBriefing(input, BriefingProfileSchema.parse({ background: profession }));
    assert.deepEqual(ranked.slice(3).map(s => s.id), [input[4].id, input[3].id, input[5].id]);
  }
});

test('all 30 stories cross catalog, display, screen and private voice-guidance boundaries', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ ...FIXTURE_HEADLINES[0], id: `story-${String(i).padStart(3, '0')}`, summary: 'Original summary.', whyItMatters: 'Potential impact.', scope: 'us', headlines: [FIXTURE_HEADLINES[0]], contextSources: [] }));
  const catalog = { ok: true, items, fetchedAt: '2026-12-29T12:00:00Z', stale: false, warning: null, curated: true };
  assert.equal(StoryCatalogResponseSchema.safeParse(catalog).success, true);
  assert.equal(StoryCatalogResponseSchema.safeParse({ ...catalog, items: [...items, items[0]] }).success, false);
  assert.equal(ExplorationDisplaySchema.safeParse({ ...emptyDisplay(), stories: items }).success, true);
  const profile = BriefingProfileSchema.parse({ region: 'Brooklyn', background: 'Actor', interests: ['Film'] });
  const guidance = briefingGuidance(profile, items);
  assert.equal(BriefingGuidanceSchema.safeParse(guidance).success, true);
  assert.deepEqual(Object.keys(guidance!).sort(), ['depth', 'minutes', 'mode', 'order']);
  assert.equal(guidance?.mode === 'personalized' && guidance.order.length, 30);
  assert.equal(BriefingGuidanceSchema.safeParse({ ...guidance, order: [...items.map(s => s.id), 'story-031'] }).success, false);
  const ids = items.map(s => s.id);
  assert.equal(ScreenSnapshotSchema.safeParse({ contextKey: 'stories', view: 'stories', width: 1440, height: 1000, scrollY: 0, atTop: true, atBottom: false, hidden: false, renderedStoryIds: ids, visibleStoryIds: ids, fullyVisibleStoryIds: ids, visibleSections: ['stories'], availableSections: ['stories'] }).success, true);
});
