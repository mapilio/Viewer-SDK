import { execFileSync } from 'node:child_process';
import next from 'next';
import { listen } from '../shared/serve.mjs';

process.env.NEXT_TELEMETRY_DISABLED = '1';
execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], { stdio: 'inherit' });

const app = next({ dev: false, dir: '.' });
await app.prepare();
listen(app.getRequestHandler());
