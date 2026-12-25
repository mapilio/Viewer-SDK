import { expect, test } from '../../fixtures/network.ts';

test.skip(!process.env.VIEWER_SPEED, 'measures, and depends on what else the machine does: VIEWER_SPEED=1 runs it');

test('time of a frame of a phone', async ({ page }) => {
  await page.goto('/tests/browser/core/pages/speed.html');
  await page.waitForFunction(() => 'speed' in window);
  const result = await page.evaluate(() => window.speed());
  console.log(JSON.stringify(result, null, 2));
  expect(result.error).toBe(0);
});
