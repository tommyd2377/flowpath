import { test, expect } from '@playwright/test';
import { emptyDisplay } from '../../lib/visual-contracts';

for (const width of [1440, 390]) {
  test(`thirty stories retain shared headlines and prioritize local and professional coverage at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const titles = ['Major US decision', 'Major world emergency', 'Major scientific discovery',
      ...Array.from({ length: 24 }, (_, i) => `Other development ${i + 1}`),
      'Film industry changes streaming contracts', 'Renewable energy pilot begins', 'New York City expands subway service'];
    const items = titles.map((title, i) => {
      const headline = { id: `article-${String(i).padStart(3, '0')}`, title, publisher: 'Fixture News', publisherUrl: 'https://example.com', googleNewsUrl: `https://example.com/report-${i}`, publishedAt: '2026-12-29T12:00:00Z' };
      return { ...headline, summary: 'An original report.', whyItMatters: 'A potential consequence.', scope: 'us', headlines: [headline], contextSources: [] };
    });
    await page.addInitScript(() => localStorage.setItem('flowpath.news.briefing', JSON.stringify({
      name: '', background: 'Actor', region: 'NYC', interests: ['Climate'], depth: 'balanced', minutes: 5, perspective: '',
    })));
    await page.route('https://**/*', route => route.abort('blockedbyclient'));
    await page.route('**/api/stories', route => route.fulfill({ json: { ok: true, items, fetchedAt: '2026-12-29T12:00:00Z', stale: false, warning: null, curated: true, complete: true } }));
    await page.route('**/api/exploration', route => route.fulfill({ json: { display: emptyDisplay() } }));
    await page.goto('/');
    const read = page.getByRole('button', { name: 'Read without voice', exact: true });
    if (await read.isVisible()) await read.click();
    const cards = page.locator('.headline-card[data-story-id]');
    await expect(cards).toHaveCount(30);
    await expect(cards.nth(0)).toHaveAttribute('data-story-id', 'article-000');
    await expect(cards.nth(1)).toHaveAttribute('data-story-id', 'article-001');
    await expect(cards.nth(2)).toHaveAttribute('data-story-id', 'article-002');
    await expect(cards.nth(3)).toHaveAttribute('data-story-id', 'article-029');
    await expect(cards.nth(4)).toHaveAttribute('data-story-id', 'article-028');
    await expect(cards.nth(5)).toHaveAttribute('data-story-id', 'article-027');
    await cards.last().scrollIntoViewIfNeeded();
    await expect(cards.last()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
