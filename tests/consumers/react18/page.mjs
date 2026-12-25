import assert from 'node:assert/strict';

export default async function test({ context, url }) {
  const page = await context.newPage();
  await page.goto(url);
  await page.evaluate(() => host.mount());
  await page.waitForFunction(() => host.ref.current && host.ready.includes(host.ref.current));
  await page.getByRole('button', { name: 'Close street' }).waitFor();
  assert.equal(await page.locator('.street').count(), 1);
  assert.ok(await page.evaluate(() => host.ref.current.element === document.querySelector('.street')));
  assert.ok(await page.evaluate(() => host.ref.current.element.shadowRoot.childElementCount > 0));

  const replaced = () => Promise.all(host.ready.filter((viewer) => viewer !== host.ref.current).map(host.answer));
  for (const code of await page.evaluate(replaced)) assert.equal(code, 'destroyed');

  await page.evaluate(() => host.unmount());
  await page.waitForFunction(() => !document.querySelector('.street'));
  assert.equal(await page.evaluate(() => host.ref.current), null);
  assert.deepEqual([...new Set(await page.evaluate(replaced))], ['destroyed']);
}
