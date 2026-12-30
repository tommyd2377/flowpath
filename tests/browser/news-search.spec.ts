import { test, expect } from '@playwright/test';
import { configureNewsReader, openNews } from './helpers/news-reader';
import { emptyDisplay } from '../../lib/visual-contracts';

for (const width of [1440, 390, 320]) {
  test(`saved outage coverage retains its date and clickable publisher citations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await configureNewsReader(page);
    await page.route('https://**/*', route => route.abort('blockedbyclient'));
    const headline = { id: 'saved-transit', title: 'New York City changes subway schedules', publisher: 'reporting.example', publisherUrl: 'https://reporting.example', googleNewsUrl: 'https://reporting.example/transit', publishedAt: '2026-12-29T02:00:00Z' };
    const story = { ...headline, summary: 'The city announced a revised timetable.', whyItMatters: 'It could affect commute times.', scope: 'us', headlines: [headline], contextSources: [] };
    await page.route('**/api/stories', route => route.fulfill({ json: {
      ok: true, items: [story], fetchedAt: '2026-12-29T03:00:00Z', briefingUpdatedAt: '2026-12-29T03:01:00Z',
      stale: true, reusedBriefing: true, warning: 'Showing the last curated stories while a fresh selection is unavailable.', curated: true, complete: true,
    } }));
    await page.route('**/api/exploration', route => route.fulfill({ json: { display: emptyDisplay() } }));
    await openNews(page);
    await expect(page.locator('.headline-card')).toHaveCount(1);
    await expect(page.locator('.stories-update')).toContainText('Saved stories from');
    await expect(page.locator('.stories-update time')).toHaveAttribute('datetime', '2026-12-29T03:01:00Z');
    const citation = page.getByRole('link', { name: `Read source for ${headline.title}` });
    await expect(citation).toBeVisible();
    await expect(citation).toHaveAttribute('href', headline.googleNewsUrl);
    await expect(citation).toHaveAttribute('target', '_blank');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Refresh stories' }).click();
    await expect(page.locator('.stories-update time')).toHaveAttribute('datetime', '2026-12-29T03:01:00Z');
    await expect(page.locator('.headline-card')).toHaveCount(1);
  });
}
