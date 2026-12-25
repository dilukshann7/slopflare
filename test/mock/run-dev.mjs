// Runs the app in development mode against made-up data, without a Cloudflare account.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OTHER_TOKEN, startMock, TOKEN } from './server.mjs';

const mock = await startMock();
console.log(`Mock API: ${mock.base}\nConnect with this token: ${TOKEN}\nThis one sees only the second account: ${OTHER_TOKEN}\n`);
const profile = mkdtempSync(join(tmpdir(), 'slopflare-mock-'));
const cli = join(import.meta.dirname, '../../node_modules/electron-vite/bin/electron-vite.js');
const child = spawn(process.execPath, [cli, 'dev', ...process.argv.slice(2), '--', `--user-data-dir=${profile}`], { stdio: 'inherit', env: { ...process.env, SLOPFLARE_API_BASE: mock.base } });
child.on('exit', (code) => process.exit(code ?? 0));
