import { test, expect } from '@playwright/test';
import { build } from 'esbuild';

test('hosted browser voice shares the Cloud Run connection through its extension and hangup', async ({ page }) => {
  const bundle = await build({ entryPoints: ['lib/session-transport.ts'], bundle: true, platform: 'browser', format: 'iife', globalName: 'FlowPathTransport', write: false });
  const frames: Record<string, unknown>[] = [];
  const endpoints: string[] = [];
  let bootstraps = 0;
  await page.route('**/api/session/guest', route => { bootstraps++; return route.fulfill({ json: { guest: 'a'.repeat(64) } }); });
  await page.routeWebSocket('**/api/session/connect', socket => {
    endpoints.push(socket.url());
    socket.onMessage(raw => {
      const frame = JSON.parse(String(raw)); frames.push(frame);
      const body = frame.operation === 'GET' ? JSON.stringify({ ready: true, canExtend: true, remainingMs: 300000 })
        : frame.operation === 'EXTEND' ? JSON.stringify({ ok: true, extended: true, remainingMs: 329000 }) : 'v=0\r\n';
      socket.send(JSON.stringify({ id: frame.id, status: frame.operation === 'DELETE' ? 204 : 200, body: frame.operation === 'DELETE' ? '' : body }));
    });
  });
  await page.goto('/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const result = await page.evaluate(async () => {
    const api = (window as unknown as { FlowPathTransport: { createPublicSessionTransport: (options: object) => { fetch: typeof fetch; close: () => void } } }).FlowPathTransport;
    const transport = api.createPublicSessionTransport({ hosted: true, sessionId: crypto.randomUUID(), installationId: crypto.randomUUID(), onDisconnect() {} });
    try {
      const ready = await (await transport.fetch('/api/session')).json();
      await transport.fetch('/api/session', { method: 'POST', headers: { 'X-News-Mode': 'single_card', 'X-News-Story-Limit': '30' }, body: 'v=0\r\n' });
      const extension = await (await transport.fetch('/api/session/extend', { method: 'POST' })).json();
      const ended = await transport.fetch('/api/session', { method: 'DELETE' });
      return { ready, extension, ended: ended.status };
    } finally { transport.close(); }
  });
  expect(bootstraps).toBe(1);
  expect(endpoints).toEqual(['wss://flowpath-news-voice-317729996674.us-east4.run.app/api/session/connect']);
  expect(frames.map(frame => frame.operation)).toEqual(['GET', 'POST', 'EXTEND', 'DELETE']);
  expect(frames[1]).toMatchObject({ newsMode: 'single_card', storyLimit: 30 });
  expect(result).toMatchObject({ ready: { canExtend: true }, extension: { extended: true }, ended: 204 });
});
