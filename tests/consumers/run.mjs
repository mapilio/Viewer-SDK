// Installs the packed package into small outside projects and runs them the way a host would.
//
//   node tests/consumers/run.mjs                     pack the package as built, run every project
//   node tests/consumers/run.mjs next12 react18      only these
//     --tarball <file>   use a package that is already packed
//     --keep             leave the temporary folder in place
//
// VIEWER_CONSUMER_NODE names the Node binary that runs the projects. A project has a check.mjs or check.cjs that fails
// when something is wrong, or a serve.mjs and the browser test page.mjs.

import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const NODE = process.env.VIEWER_CONSUMER_NODE || process.execPath;
const TIMEOUT = 240_000;
const PARALLEL = 4;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: { tarball: { type: 'string' }, keep: { type: 'boolean' } },
});

const projects = readdirSync(HERE).filter((name) => existsSync(join(HERE, name, 'package.json')));
const unknown = positionals.filter((name) => !projects.includes(name));
if (unknown.length) fail(`No such project: ${unknown.join(', ')}. There are ${projects.join(', ')}.`);
if (!flags.tarball && !existsSync(join(ROOT, 'dist/esm/index.js'))) fail('Nothing is built yet: npm run build');

const work = mkdtempSync(join(realpathSync(tmpdir()), 'viewer-consumers-'));
process.on('exit', () => {
  if (flags.keep) console.log(`Kept ${work}`);
  else rmSync(work, { recursive: true, force: true, maxRetries: 3 });
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** `done` rejects with the output unless the program ends with 0. */
function start(command, args, cwd) {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT });
  const run = { child, output: '' };
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (text) => {
      run.output += text;
    });
  }
  run.done = new Promise((ok, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) ok(run.output);
      else reject(new Error(`${[command, ...args].join(' ')} ended with ${signal ?? code}\n${run.output}`));
    });
  });
  return run;
}

const npm = (args, cwd) =>
  start('npm', [...args, '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], cwd).done;

async function pack() {
  const target = join(work, 'viewer.tgz');
  if (flags.tarball) cpSync(resolve(flags.tarball), target);
  else {
    await npm(['pack', '--pack-destination', work], ROOT);
    renameSync(join(work, readdirSync(work).find((name) => name.endsWith('.tgz'))), target);
  }
  return target;
}

async function install(name, tarball) {
  const dir = join(work, name);
  cpSync(join(HERE, name), dir, { recursive: true });
  if (existsSync(join(dir, 'package-lock.json'))) await npm(['ci', '--prefer-offline'], dir);
  await npm(['install', '--no-save', '--no-package-lock', '--prefer-offline', tarball], dir);
  return dir;
}

function address(server) {
  return new Promise((ok, reject) => {
    const look = () => {
      const url = /^Listening on (\S+)$/m.exec(server.output)?.[1];
      if (url) ok(url);
    };
    server.child.stdout.on('data', look);
    const ended = () => reject(new Error('The server ended before the test'));
    server.done.then(ended, ended);
  });
}

/** Errors of the page and requests that leave this machine fail it as well. */
async function visit(name, browser, dir) {
  const server = start(NODE, ['serve.mjs'], dir);
  const log = [];
  const problems = [];
  let context;
  try {
    const url = await address(server);
    context = await browser.newContext({ viewport: { width: 960, height: 540 } });
    context.setDefaultTimeout(20_000);
    context.on('weberror', (event) => problems.push(`Uncaught ${event.error().stack}`));
    context.on('console', (message) => {
      log.push(message.text());
      if (message.type() === 'error') problems.push(`Console: ${message.text()}`);
    });
    await context.route(
      (address) => address.origin !== url && address.protocol.startsWith('http'),
      (route) => {
        problems.push(`Request to ${route.request().url()}`);
        return route.abort();
      },
    );
    const { default: test } = await import(pathToFileURL(join(HERE, name, 'page.mjs')).href);
    await test({ context, url });
    if (problems.length) throw new Error('The page reported errors');
    return [server.output, ...log].join('\n');
  } catch (error) {
    throw new Error([error.stack, ...problems, server.output].join('\n'));
  } finally {
    await context?.close();
    server.done.catch(() => {});
    server.child.kill();
  }
}

async function run(name, tarball, browser) {
  const dir = await install(name, tarball);
  const script = ['check.mjs', 'check.cjs'].find((file) => existsSync(join(dir, file)));
  return script ? start(NODE, [script], dir).done : visit(name, await browser(), dir);
}

let launched;
const launch = () =>
  (launched ??= import(pathToFileURL(join(ROOT, 'playwright.config.ts')).href).then(({ default: config }) =>
    chromium.launch(config.projects.find((project) => project.name === 'chromium').use.launchOptions),
  ));

const seconds = (since) => `${((performance.now() - since) / 1000).toFixed(1)} s`;

const begin = performance.now();
const version = (await start(NODE, ['--version'], ROOT).done).trim();
const tarball = await pack();
cpSync(join(HERE, 'shared'), join(work, 'shared'), { recursive: true });
const queue = positionals.length ? [...new Set(positionals)] : [...projects];
const selected = queue.length;
let failed = 0;

async function worker() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const since = performance.now();
    const line = (state) => `${name.padEnd(10)} ${state.padEnd(6)} ${seconds(since).padStart(7)}`;
    try {
      await run(name, tarball, launch);
      console.log(line('ok'));
    } catch (error) {
      failed++;
      console.log(`${line('FAILED')}\n${error.message.trim().replace(/^/gm, '    ')}`);
    }
  }
}

await Promise.all(Array.from({ length: PARALLEL }, worker));
await (await launched)?.close();
console.log(`${selected - failed} of ${selected} passed with Node ${version} in ${seconds(begin)}`);
process.exitCode = failed ? 1 : 0;
