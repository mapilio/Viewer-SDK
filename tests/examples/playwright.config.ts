import base from '../../playwright.config.ts';

const port = Number(process.env.VIEWER_TEST_PORT ?? 5179);

// The examples have a server of their own, see scripts/examples.mjs.
export default {
  ...base,
  testDir: '.',
  testMatch: '*.spec.ts',
  globalSetup: undefined,
  outputDir: `../../test-results/${port}`,
  webServer: {
    command: `node scripts/examples.mjs --port ${port}`,
    cwd: new URL('../../', import.meta.url).pathname,
    url: `http://127.0.0.1:${port}/package.json`,
    reuseExistingServer: false,
  },
};
