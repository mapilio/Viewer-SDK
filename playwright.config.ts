import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from '@playwright/test';
import type { LaunchOptions } from '@playwright/test';

// Browsers are asked for software rendering so that the tests behave the same on a laptop
// and on a server without a GPU. A machine that needs more (a browser in an unusual place,
// extra libraries, a virtual display) can point VIEWER_PW_LOCAL at a JSON file with launch
// options per browser, for example { "webkit": { "executablePath": "..." } }.
const defaults: Record<string, LaunchOptions> = {
  chromium: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  firefox: { firefoxUserPrefs: { 'webgl.force-enabled': true, 'gfx.webrender.software': true } },
  webkit: {},
};

const localFile = process.env.VIEWER_PW_LOCAL;
const local: Record<string, LaunchOptions> = localFile && existsSync(localFile) ? JSON.parse(readFileSync(localFile, 'utf8')) : {};

function launch(name: string): LaunchOptions {
  const options: LaunchOptions = { ...defaults[name], ...local[name] };
  if (process.env.VIEWER_HEADED?.split(',').includes(name)) options.headless = false;
  return options.env ? { ...options, env: { ...(process.env as Record<string, string>), ...options.env } } : options;
}

// Runs on different ports keep their results apart, so two of them can work side by side.
// The proxy points at a closed port: a request that is not for this machine fails at once
// instead of reaching a real host.
const port = Number(process.env.VIEWER_TEST_PORT ?? 5179);

export default defineConfig({
  testDir: 'tests',
  testMatch: '{browser,e2e,device}/**/*.spec.ts',
  globalSetup: './tests/browser/setup.ts',
  outputDir: `test-results/${port}`,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: {
    timeout: 15_000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 960, height: 540 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
    proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1, localhost' },
  },
  webServer: {
    command: `node scripts/serve.mjs --port ${port} --quiet`,
    url: `http://127.0.0.1:${port}/package.json`,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: launch('chromium') } },
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: launch('firefox') } },
    { name: 'webkit', use: { browserName: 'webkit', launchOptions: launch('webkit') } },
  ],
});
