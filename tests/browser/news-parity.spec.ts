import { expect, test, type Page } from '@playwright/test';
import { fakeAudio } from './helpers/fake-news-audio';
import { toStoryHeadline, type CuratedStory } from '../../lib/story-contracts';
import { emptyDisplay } from '../../lib/visual-contracts';
import { createFixtureStartResponse } from '../../lib/atlas/server/fixtures';
import type { BriefingProfile } from '../../lib/briefing-profile';

const profile: BriefingProfile = { name: 'Reader', background: 'Engineer', region: 'Brooklyn', interests: ['Technology'], perspective: '', depth: 'deep', minutes: 7 };
const stories: CuratedStory[] = Array.from({ length: 6 }, (_, index) => ({ id: 'parity-story-' + index, title: 'Headline ' + (index + 1),
  publisher: 'Example News', publisherUrl: 'https://news.example/', googleNewsUrl: 'https://news.example/story-' + index, publishedAt: '2026-12-29T10:00:00Z',
  summary: index === 5 ? 'Brooklyn technology companies report a development.' : 'A development in public affairs.', whyItMatters: 'The decision could affect local residents.',
  scope: 'us' as const, headlines: [], contextSources: [] }));
for (const story of stories) story.headlines = [toStoryHeadline(story)];
const headline = toStoryHeadline(stories[0]);
const fixture = createFixtureStartResponse({ installationId: '00000000-0000-4000-8000-000000000099', graphId: '00000000-0000-4000-8000-000000000001', headline });
if (fixture.kind !== 'atlas') throw new Error('Fixture missing');
const storyDisplay = { ...emptyDisplay(1), view: 'exploration' as const, headline, stories, storyPreview: stories[0],
  exploration: { kind: 'exploration' as const, headline, snapshot: fixture.snapshot, graphId: '00000000-0000-4000-8000-000000000001', choices: fixture.nodes } };
const insight = { title: 'The answer', summary: 'Here is the comparison.', points: ['The costs depend on funding.'], assumptions: [], signals: [] };

async function seed(page: Page, withProfile = true) {
  await page.addInitScript(({ profile, withProfile }) => {
    localStorage.setItem('flowpath.news.voiceConsent', 'true'); localStorage.setItem('flowpath.news.researchConsent', 'true');
    if (withProfile) localStorage.setItem('flowpath.news.briefing', JSON.stringify(profile));
  }, { profile, withProfile });
}
async function read(page: Page) { await page.goto('/'); await page.getByRole('button', { name: 'Read without voice', exact: true }).click(); }
async function emit(page: Page, event: object) {
  await expect.poll(() => page.evaluate(() => (window as unknown as { voiceTest: { eventConnections: number } }).voiceTest.eventConnections)).toBeGreaterThan(0);
  await page.evaluate(value => (window as unknown as { voiceTest: { emitServer: (event: object) => void } }).voiceTest.emitServer(value), event);
}
async function speaking(page: Page) {
  await page.evaluate(() => (window as unknown as { voiceTest: { emit: (event: object) => void } }).voiceTest.emit({ type: 'media.input.active' }));
}
async function start(page: Page) {
  await page.getByRole('button', { name: 'Start conversation', exact: true }).click();
  await expect(page.locator('main')).toHaveClass(/phase-listening/);
}

test.beforeEach(async ({ page }) => {
  await fakeAudio(page);
  await page.route('https://api.openai.com/**', route => route.abort('blockedbyclient'));
  await page.route('**/api/stories', route => route.fulfill({ json: { ok: true, items: stories, fetchedAt: '2026-12-29T11:00:00Z', stale: false, warning: null, curated: true } }));
  await page.route('**/api/exploration', route => route.fulfill({ json: { display: route.request().method() === 'GET' ? emptyDisplay() : storyDisplay } }));
  await page.route('**/api/session', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ready: true, canExtend: true, remainingMs: 300_000 } });
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 });
    return route.fulfill({ contentType: 'application/sdp', body: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' });
  });
  await page.route('**/api/session/action', route => route.fulfill({ status: 202, json: { ok: true } }));
  await page.route('**/api/session/screen', route => route.fulfill({ status: 204 }));
  await page.route('**/api/session/story', async route => {
    await route.fulfill({ status: 202, json: { ok: true, revision: 1 } });
    await emit(page, { type: 'display', display: storyDisplay, revision: 1 });
    await emit(page, { type: 'research', busy: false, message: '', revision: 1 });
  });
});

test('fresh welcome offers reading and manual setup without opening the microphone', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Start voice interview', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up manually' })).toBeVisible();
  await expect(page.locator('.headline-card').first()).toBeHidden();
  await page.getByRole('button', { name: 'Read without voice' }).click();
  await expect(page.locator('.headline-card')).toHaveCount(6);
  await expect(page.locator('.dashboard-stage')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: '/private/tmp/flowpath-web-parity-light.png', fullPage: true });
  expect(await page.evaluate(() => (window as unknown as { voiceTest: { microphoneCalls: number } }).voiceTest.microphoneCalls)).toBe(0);
});

test('manual preferences persist, reorder locally, and can be deleted', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Set up manually' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Alex');
  await page.getByLabel('City or region', { exact: true }).fill('Brooklyn');
  await page.getByLabel('Interests, separated by commas').fill('Technology');
  await page.getByLabel('Available minutes').fill('8');
  await page.getByRole('button', { name: 'Save briefing' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Briefing saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Read without voice' }).click();
  await expect(page.locator('.headline-card').nth(3)).toContainText('Headline 6');
  await page.reload(); await page.getByRole('button', { name: 'About', exact: true }).click();
  await page.getByRole('button', { name: 'Your Briefing', exact: true }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Alex');
  await page.getByRole('button', { name: 'Delete saved preferences' }).click(); await page.getByRole('button', { name: 'Delete preferences', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('flowpath.news.briefing'))).toBeNull();
});

test('Story, Answer and Sources keep reporting separate and tabs support keyboard navigation', async ({ page }) => {
  await seed(page); await read(page);
  await page.locator('.headline-card').first().click();
  await expect(page.getByRole('tab', { name: 'Story', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.possibility-card')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Sources', exact: true }).click();
  await expect(page.getByText('Reporting & sources', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Sources', exact: true }).press('Home');
  await expect(page.getByRole('tab', { name: 'Story', exact: true })).toBeFocused();
  await page.getByRole('tab', { name: 'Story', exact: true }).press('ArrowRight');
  await expect(page.getByText('Ask a follow-up question by voice. Your answer will appear here.')).toBeVisible();
});

test('voice starts in iPhone mode with guidance only, continues dialogue, and clears it on Start fresh', async ({ page }) => {
  const starts: { headers: Record<string, string>; body: { continuation: { history: { text: string }[]; resume?: boolean } } }[] = [];
  page.on('request', request => { if (request.url().endsWith('/api/session') && request.method() === 'POST') starts.push({ headers: request.headers(), body: request.postDataJSON() }); });
  await seed(page); await read(page); await start(page);
  expect(starts[0].headers['x-news-mode']).toBe('single_card');
  expect(starts[0].headers['x-news-story-limit']).toBe('30');
  expect(JSON.parse(starts[0].headers['x-news-briefing'])).toMatchObject({ mode: 'personalized', depth: 'deep', minutes: 7 });
  expect(JSON.stringify(starts[0])).not.toContain('Brooklyn'); expect(JSON.stringify(starts[0])).not.toContain('Engineer');
  await emit(page, { type: 'caption', fragment: { role: 'user', delta: 'How does funding work? Let’s compare 東京 🌍.', start_ms: 0, end_ms: 1000 } });
  await page.getByRole('button', { name: 'End conversation', exact: true }).click();
  await page.getByRole('button', { name: 'Continue conversation', exact: true }).last().click();
  await expect.poll(() => starts.length).toBe(2);
  expect(starts[1].body.continuation.resume).toBe(true); expect(starts[1].body.continuation.history[0].text).toBe('How does funding work? Let’s compare 東京 🌍.');
  await expect(page.locator('main')).toHaveClass(/phase-listening/);
  await page.getByRole('button', { name: 'End conversation', exact: true }).click();
  await page.getByRole('button', { name: 'Start fresh', exact: true }).click();
  await expect.poll(() => starts.length).toBe(3); expect(starts[2].body.continuation.history).toEqual([]); expect(starts[2].body.continuation.resume).toBeUndefined();
});

test('voice interview saves the received profile and canceling a retake preserves it', async ({ page }) => {
  await seed(page, false); await page.goto('/');
  await page.getByRole('button', { name: 'Start voice interview', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish interview' })).toBeEnabled();
  const finish = page.waitForRequest(request => request.url().endsWith('/api/session/action') && request.postDataJSON()?.action.type === 'finish_interview');
  await page.getByRole('button', { name: 'Finish interview' }).click(); await finish;
  await emit(page, { type: 'briefing_draft', profile });
  await expect(page.getByText('Briefing saved in this browser')).toBeVisible();
  await page.getByRole('button', { name: 'About', exact: true }).click(); await page.getByRole('button', { name: 'Your Briefing', exact: true }).click();
  await page.getByRole('button', { name: 'Retake voice interview' }).click();
  await expect(page.getByRole('button', { name: 'End interview', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End interview', exact: true }).click(); await page.getByRole('button', { name: 'Cancel interview' }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('flowpath.news.briefing')!).name)).toBe('Reader');
});

test('extension adds time to the existing call once and still stops by ten minutes', async ({ page }) => {
  await seed(page); await page.clock.install(); await read(page); await start(page); await speaking(page);
  let extensions = 0, starts = 0;
  page.on('request', request => { if (request.url().endsWith('/api/session') && request.method() === 'POST') starts++; });
  await page.route('**/api/session/extend', route => { extensions++; return route.fulfill({ json: { extended: true, remainingMs: 329_000 } }); });
  await page.clock.fastForward(270_100);
  await page.getByRole('button', { name: 'Add 5 minutes', exact: true }).click();
  await expect(page.getByText('5 minutes added', { exact: true })).toBeVisible();
  expect(extensions).toBe(1); expect(starts).toBe(0);
  await page.clock.fastForward(31_000); await expect(page.getByRole('button', { name: 'End conversation', exact: true })).toBeVisible();
  await page.clock.fastForward(301_000); await expect(page.getByRole('button', { name: 'End conversation', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { voiceTest: { createdPeers: number } }).voiceTest.createdPeers)).toBe(1);
});

test('a declined extension does not restart or prolong the call', async ({ page }) => {
  await seed(page); await page.clock.install(); await read(page); await start(page); await speaking(page);
  await page.route('**/api/session/extend', route => route.fulfill({ status: 409, json: { error: 'Unavailable' } }));
  await page.clock.fastForward(270_100); await page.getByRole('button', { name: 'Add 5 minutes' }).click();
  await expect(page.getByText('Couldn’t add time. This call will end as scheduled.')).toBeVisible();
  await page.clock.fastForward(31_000); await expect(page.getByRole('button', { name: 'End conversation', exact: true })).toHaveCount(0);
});

test('a new answer opens Answer and voice can reveal the Sources panel', async ({ page }) => {
  await seed(page); await read(page); await start(page); await page.locator('.headline-card').first().click();
  await expect(page.getByRole('tab', { name: 'Story', exact: true })).toBeVisible();
  await emit(page, { type: 'display', display: { ...storyDisplay, insight }, revision: 1 });
  await expect(page.getByRole('tab', { name: 'Answer', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Here is the comparison.', { exact: true })).toBeVisible();
  const { screenContextKey } = await import('../../lib/screen-contracts');
  await emit(page, { type: 'screen_request', requestId: '00000000-0000-4000-8000-000000000088', contextKey: screenContextKey(storyDisplay),
    revision: 1, scroll: { direction: 'section', section: 'EvidencePanel' } });
  await expect(page.getByRole('tab', { name: 'Sources', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('appearance persists and report previews omit conversation text', async ({ page }) => {
  await seed(page); await read(page);
  await page.getByRole('button', { name: /Voice.*Marin/ }).click(); await page.getByRole('button', { name: 'rose app color', exact: true }).click(); await page.getByRole('button', { name: 'Close voice picker' }).click();
  await page.getByRole('button', { name: 'About', exact: true }).click(); await page.getByRole('button', { name: 'Dark', exact: true }).click(); await page.getByRole('button', { name: 'Close About FlowPath News' }).click();
  await page.reload(); await expect(page.locator('main')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('flowpath.news.accent'))).toBe('#eb518c');
  await page.getByRole('button', { name: 'Read without voice' }).click(); await start(page);
  await emit(page, { type: 'caption', fragment: { role: 'user', delta: 'Private conversation content', start_ms: 0, end_ms: 1000 } });
  await page.getByRole('button', { name: 'Mark issue', exact: true }).click(); await page.getByRole('button', { name: 'End conversation', exact: true }).click();
  await page.getByRole('button', { name: 'Review marked issues (1)', exact: true }).click();
  await expect(page.locator('.news-report-preview')).toContainText('connected'); await expect(page.locator('.news-report-preview')).not.toContainText('Private conversation content');
});

test('fresh consent gates voice and story analysis independently', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Read without voice' }).click(); await page.locator('.headline-card').first().click();
  await expect(page.getByRole('dialog', { name: 'Explore this story with AI?' })).toBeVisible(); await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Start conversation', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Talk with an AI voice?' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { voiceTest: { microphoneCalls: number } }).voiceTest.microphoneCalls)).toBe(0);
  await page.getByRole('button', { name: 'Allow and continue' }).click(); await expect(page.locator('main')).toHaveClass(/phase-listening/);
});

test('mobile reading, swipes, hold previews and long content fit the viewport', async ({ page }) => {
  await seed(page); await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: 'reduce' }); await read(page);
  const card = page.locator('.headline-card').first();
  await card.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 90, clientY: 300 }); await page.waitForTimeout(400);
  await expect(card).toHaveAttribute('data-expanded', 'true');
  await card.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 90, clientY: 300 });
  // Keyboard focus is deliberately independent of the hold preview.
  await page.locator('.news-topbar button').first().focus(); await expect(card).toHaveAttribute('data-expanded', 'false');
  await card.click(); await page.getByRole('tab', { name: 'Sources', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(page.locator('.dashboard-stage')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: '/private/tmp/flowpath-web-parity-mobile.png', fullPage: true });
});

for (const refreshed of [false, true]) {
test('personalized voice startup acknowledges the exact rendered catalog order' + (refreshed ? ' after an edition change' : ''), async ({ page }) => {
  await seed(page); await read(page);
  let guide: { order: string[] } | undefined;
  const reports: { outcome?: string; requestId?: string; screen?: { renderedStoryIds?: string[]; storyCatalogId?: string } }[] = [];
  let announcedOrder: string[] = [];
  const catalogID = '00000000-0000-4000-8000-000000000044';
  const requestID = '00000000-0000-4000-8000-000000000045';
  page.on('request', request => {
    if (request.url().endsWith('/api/session') && request.method() === 'POST') guide = JSON.parse(request.headers()['x-news-briefing']);
  });
  await page.route('**/api/session/screen', route => {
    reports.push(route.request().postDataJSON()); return route.fulfill({ status: 204 });
  });
  await page.route('**/api/session/action', async route => {
    await route.fulfill({ status: 202, json: { ok: true } });
    if (route.request().postDataJSON().action.type !== 'start_briefing') return;
    const ordered = refreshed ? stories.map(story => ({ ...story, id: 'new-' + story.id })) : guide!.order.map(id => stories.find(story => story.id === id)!);
    announcedOrder = ordered.map(story => story.id);
    const display = { ...emptyDisplay(), stories: ordered, storyCatalogId: catalogID,
      storyCatalog: { fetchedAt: '2026-12-29T11:00:00Z', stale: false, warning: null, curated: true, complete: true } };
    const { screenContextKey } = await import('../../lib/screen-contracts');
    await emit(page, { type: 'display', display, revision: 0 });
    await emit(page, { type: 'research', busy: false, message: '', revision: 0 });
    await emit(page, { type: 'screen_request', requestId: requestID, revision: 0, contextKey: screenContextKey(display), catalog: { id: catalogID, storyIds: announcedOrder } });
  });
  await start(page);
  await expect.poll(() => reports.find(report => report.requestId === requestID)?.outcome).toBe('ok');
  const report = reports.find(report => report.requestId === requestID)!;
  expect(report.screen?.storyCatalogId).toBe(catalogID); expect(report.screen?.renderedStoryIds).toEqual(announcedOrder);
  expect(guide!.order[3]).toBe('parity-story-5');
  if (refreshed) expect(announcedOrder[3]).toBe('new-parity-story-3');
});
}

test('withdrawal clears continuation and reports; backgrounding releases media and wake lock', async ({ page }) => {
  await seed(page);
  await page.addInitScript(() => {
    const tracker = { acquired: 0, released: 0 };
    Object.assign(window, { wakeTest: tracker });
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
      tracker.acquired++; return { release: async () => { tracker.released++; } };
    } } });
  });
  await read(page); await start(page); await page.getByRole('button', { name: 'Mark issue', exact: true }).click();
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.getByRole('button', { name: 'End conversation', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { voiceTest: { stoppedTracks: number } }).voiceTest.stoppedTracks)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { wakeTest: { acquired: number; released: number } }).wakeTest)).toEqual({ acquired: 1, released: 1 });
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.getByRole('button', { name: 'About', exact: true }).click(); await page.getByRole('button', { name: 'Withdraw all AI permissions' }).click();
  await page.getByRole('button', { name: 'Close About FlowPath News' }).click();
  await expect(page.getByRole('button', { name: 'Continue conversation', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Review marked issues/ })).toHaveCount(0);
});

test('a blocked preference save reports the failure and leaves the form available', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) { if (key === 'flowpath.news.briefing') throw new DOMException('Blocked', 'QuotaExceededError'); setItem.call(this, key, value); };
  });
  await page.goto('/'); await page.getByRole('button', { name: 'Set up manually' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Alex'); await page.getByRole('button', { name: 'Save briefing' }).click();
  await expect(page.getByRole('dialog', { name: 'Your Briefing', exact: true }).getByRole('alert')).toContainText('Couldn’t save preferences'); await expect(page.getByRole('dialog', { name: 'Your Briefing', exact: true })).toBeVisible();
});
