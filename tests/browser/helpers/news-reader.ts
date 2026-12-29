import type { Page } from '@playwright/test';

export async function configureNewsReader(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('flowpath.news.briefing', '{}');
    localStorage.setItem('flowpath.news.voiceConsent', 'true');
    localStorage.setItem('flowpath.news.researchConsent', 'true');
  });
}

export async function openNews(page: Page, url = '/') {
  await page.goto(url);
  await page.getByRole('button', { name: 'Read without voice', exact: true }).click();
}
