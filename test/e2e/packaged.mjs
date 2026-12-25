// Starts the packaged app, which always uses the real Cloudflare API, and checks that it
// loads and that Cloudflare turns away a made-up token. Usage: npm run dist && node test/e2e/packaged.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const port = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const profile = mkdtempSync(join(tmpdir(), 'slopflare-packaged-'));
const exe = join(import.meta.dirname, '../../dist/win-unpacked/Slopflare.exe');
// The override has to be ignored here: an installed app must only ever talk to Cloudflare.
const child = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`], { env: { ...process.env, SLOPFLARE_API_BASE: 'http://127.0.0.1:9/client/v4' } });
let browser;
try {
  for (let i = 0; !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(async (e) => {
      if (i > 40) throw e;
      await new Promise((r) => setTimeout(r, 250));
    });
  }
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(15_000);
  await page.getByRole('heading', { name: 'Connect your Cloudflare account' }).waitFor();
  await page.getByLabel('Paste the token here').fill('slopflare-made-up-token-000000000000000');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const answer = await page.getByRole('alert').textContent();
  console.log(`Cloudflare answered: ${answer}`);
  assert.doesNotMatch(answer, /Could not reach/, 'the packaged app must reach the real API');
  assert.ok(!readdirSync(profile).includes('credentials.bin'));
  console.log('ok   packaged');
} finally {
  await browser?.close().catch(() => {});
  child.kill();
  await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)));
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
