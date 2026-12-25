import { expect, test } from '@playwright/test';
import { GL } from '../../scripts/build.mjs';

test('the browser under test offers WebGL 2 with array textures', async ({ page }) => {
  await page.goto('/tests/browser/pages/gl.html');
  const result = await page.evaluate(() => (window as unknown as { result: { webgl2: boolean; maxTextureSize: number; maxLayers: number } }).result);
  expect(result.webgl2).toBe(true);
  expect(result.maxTextureSize).toBeGreaterThanOrEqual(2048);
  expect(result.maxLayers).toBeGreaterThanOrEqual(256);
});

test('the test server bundles TypeScript sources on request', async ({ page }) => {
  await page.goto('/tests/browser/pages/bundle.html');
  await expect(page).toHaveTitle('270');
});

test('a page can be served minified and under a content security policy', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text());
  });
  const response = await page.goto('/tests/browser/pages/bundle-min.html');
  expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
  await expect(page).toHaveTitle('270');
  expect(violations).toEqual([]);
});

test('the constants that the build writes as numbers are those of the browser', async ({ page }) => {
  await page.goto('/tests/browser/pages/gl.html');
  const names = Object.keys(GL);
  const values = await page.evaluate((list) => list.map((name) => (WebGL2RenderingContext as unknown as Record<string, number>)[name]), names);
  expect(Object.fromEntries(names.map((name, i) => [name, values[i]]))).toEqual(GL);
});
