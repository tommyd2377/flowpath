import assert from 'node:assert/strict';
import test from 'node:test';
import { limitVisibleContent, ScreenSnapshotSchema } from '../lib/screen-contracts';

test('screen content stays bounded in UTF-8 including JSON escaping', () => {
  const content = Array.from({ length: 20 }, () => ({
    section: 'EvidencePanel' as const,
    kind: 'fact' as const,
    text: '📰"\\'.repeat(150),
    sourceIds: Array.from({ length: 8 }, () => '日'.repeat(120)),
  }));
  const limited = limitVisibleContent(content);
  assert.ok(limited.length > 0 && limited.length < content.length);
  assert.ok(new TextEncoder().encode(JSON.stringify(JSON.stringify(limited))).length <= 12_000);
  assert.equal(content.length, 20);
  const screen = { contextKey: '0:stories::', view: 'stories', width: 390, height: 844, scrollY: 0,
    atTop: true, atBottom: false, hidden: false, visibleStoryIds: [], fullyVisibleStoryIds: [],
    visibleSections: [], availableSections: [], visibleContent: limited };
  assert.equal(ScreenSnapshotSchema.safeParse(screen).success, true);
});
