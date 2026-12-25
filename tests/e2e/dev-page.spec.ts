import { expect, test } from '../fixtures/network.ts';

test('the development page shows the town of the test server and reacts to its buttons', async ({ page, network }) => {
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('/examples/dev/');
  const events = page.locator('#events');
  const state = page.locator('#state');
  const buttons = page.getByRole('navigation', { name: 'Viewer' });
  await expect(events).toContainText('load sharp  900000010');
  await expect(events).toContainText('next 900000011');
  await buttons.getByRole('button', { name: 'Next' }).click();
  await expect(events).toContainText('load sharp  900000011');
  await expect(state).toContainText('image    900000011, number 12 of');
  await buttons.getByRole('button', { name: 'Zoom in' }).click();
  await expect(state).toContainText('fov      70.0');
  await buttons.getByRole('button', { name: 'Previous' }).click();
  await expect(state).toContainText('image    900000010');
  await page.mouse.click(200, 120);
  await expect(events).toContainText('navigate end  900000011  click');
  await buttons.getByRole('button', { name: 'Play' }).click();
  await expect(events).toContainText('playback');
  await expect(state).toContainText('image    900000012');
  await buttons.getByRole('button', { name: 'Pause' }).click();
  await expect(events).toContainText('playback paused');
  await network.quiet();
  expect(failures).toEqual([]);
  await expect(events).not.toContainText('error');
  expect(network.requests).toEqual([]);
});
