import assert from 'node:assert/strict';

export default async function test({ context, url }) {
  await context.addInitScript(() => {
    new MutationObserver((_, observer) => {
      window.serverNode = document.querySelector('.street');
      if (window.serverNode) observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });

  for (const path of ['/', '/prerendered']) {
    const answer = await context.request.get(url + path);
    const html = await answer.text();
    assert.equal(answer.status(), 200, html);
    assert.match(html, /<main data-state="server"[^>]*><div class="street"[^>]*>.*Street photo/);

    const page = await context.newPage();
    await page.goto(url + path);
    await page.locator('main[data-state="hydrated"]').waitFor();
    assert.ok(await page.evaluate(() => window.serverNode === document.querySelector('.street')));

    await page.locator('main[data-opened="true"]').waitFor();
    assert.ok(await page.locator('.street').evaluate((street) => street.shadowRoot.childElementCount > 0));

    await page.getByRole('link', { name: 'Next page' }).click();
    await page.waitForURL((address) => address.pathname !== path);
    await page.locator('main[data-state="hydrated"]').waitFor();
    await page.close();
  }

  const page = await context.newPage();
  await page.goto(`${url}/drive`);
  await page.locator('main[data-shown="0"]').waitFor();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.locator('main[data-shown$=" 17"]').waitFor();
  const shown = (await page.locator('main').getAttribute('data-shown')).split(' ').map(Number);
  const steps = shown.slice(1).map((id, i) => id - shown[i]);
  assert.ok(steps.some((step) => step > 1) && steps.every((step) => step <= 3), `Shown: ${shown}`);
}
