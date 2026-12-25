import { expect, test } from '../../fixtures/network.ts';
import type { TestNetwork } from '../../fixtures/network.ts';
import { MOCK_IMAGE_HOST } from '../../helpers/mock-world.ts';
import { SCRIPTS } from '../../unit/viewer/behaviour.ts';

test.use({ worldOptions: { images: MOCK_IMAGE_HOST } });

function answerLate({ world }: TestNetwork): void {
  let bases = 0;
  world.behave('crop', { delay: ({ url }) => (url.endsWith('/1024') && !bases++ ? 600 : 120) });
}

for (const name of Object.keys(SCRIPTS)) {
  test(`the viewer and its mock agree on ${name}`, async ({ page, network }) => {
    answerLate(network);
    await page.goto('/tests/browser/viewer/pages/behaviour.html');
    await page.waitForFunction(() => 'runScript' in window);
    const mock = await page.evaluate((script) => window.runScript(script, 'mock'), name);
    expect(network.requests).toEqual([]);
    expect(await page.locator('#photo > *').count()).toBe(0);
    if (name === 'functions of the host that throw') expect(mock).toEqual(['shared', 'shared', null, true, expect.any(String)]);
    const real = await page.evaluate((script) => window.runScript(script, 'real'), name);
    expect(real).toEqual(mock);
    expect(await page.locator('#photo > *').count()).toBe(0);
  });
}

test('the viewer does the same when it is minified', async ({ page, network }) => {
  answerLate(network);
  await page.goto('/tests/browser/viewer/pages/behaviour.html');
  await page.waitForFunction(() => 'runScript' in window);
  const run = (kind: 'real' | 'mock'): Promise<unknown[]> =>
    page.evaluate(async (which) => {
      const results: unknown[] = [];
      for (const name of ['the first image', 'playback', 'what is handed over to the host', 'the end']) results.push(await window.runScript(name, which));
      return results;
    }, kind);
  const mock = await run('mock');
  const plain = await page.evaluateHandle(() => window.runScript);
  await page.addScriptTag({ type: 'module', url: '/tests/browser/viewer/pages/behaviour.ts?min=1' });
  await page.waitForFunction((former) => window.runScript !== former, plain);
  expect(await run('real')).toEqual(mock);
});
