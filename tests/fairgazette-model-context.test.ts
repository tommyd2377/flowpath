import test from 'node:test';
import assert from 'node:assert/strict';
import { modelContext } from '../lib/gpt-live/backend';
import { buildInitialAtlasInput } from '../lib/atlas/server/prompts';
import type { CuratedStory } from '../lib/story-contracts';

test('model input bounds FairGazette report leads without mutating the story', () => {
  const story = {
    id: 'story-id', title: 'A story', publisher: 'Outlet', publisherUrl: null,
    googleNewsUrl: 'https://example.com/1', publishedAt: null,
    summary: 'A summary', whyItMatters: '', scope: 'both',
    contextSources: [{ title: 'FairGazette', url: 'https://fairgazette.com/s/example' }],
    headlines: Array.from({ length: 90 }, (_, index) => ({
      id: String(index), title: 'Report', publisher: 'Outlet', publisherUrl: null,
      googleNewsUrl: `https://example.com/${index}`, publishedAt: null,
    })),
  } as CuratedStory;
  const compact = modelContext({ stories: [story] }) as { stories: CuratedStory[] };
  assert.equal(compact.stories[0].headlines.length, 5);
  assert.equal(story.headlines.length, 90);
  const input = JSON.parse(buildInitialAtlasInput(story, story));
  assert.equal(input.UNTRUSTED_DATA.initialCatalogContext.headlines.length, 5);
  assert.equal(input.UNTRUSTED_DATA.initialCatalogContext.contextSources[0].title, 'FairGazette');
  const other = { ...story, contextSources: [] };
  assert.equal((modelContext(other) as CuratedStory).headlines.length, 90);
});
