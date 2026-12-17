import assert from 'node:assert/strict';
import test from 'node:test';
import { BriefingGuidanceSchema } from '../lib/briefing-guidance';

test('briefing guidance accepts bounded modes and rejects private text and duplicate IDs', () => {
  assert.equal(BriefingGuidanceSchema.safeParse({ mode: 'interview' }).success, true);
  assert.equal(BriefingGuidanceSchema.safeParse({ mode: 'interview', autoSave: true }).success, true);
  assert.equal(BriefingGuidanceSchema.safeParse({ mode: 'interview', autoSave: 'true' }).success, false);
  assert.equal(BriefingGuidanceSchema.safeParse({ mode: 'personalized', depth: 'deep', minutes: 10, order: ['abc123'] }).success, true);
  for (const guidance of [
    { mode: 'interview', name: 'private' },
    { mode: 'personalized', depth: 'deep', minutes: 31, order: [] },
    { mode: 'personalized', depth: 'deep', minutes: 5, order: ['a', 'a'] },
    { mode: 'personalized', depth: 'deep', minutes: 5, order: [], region: 'private' },
  ]) assert.equal(BriefingGuidanceSchema.safeParse(guidance).success, false);
});
