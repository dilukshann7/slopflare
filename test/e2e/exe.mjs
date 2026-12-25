// Starts a packaged app and connects to its window.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

/** Runs with a profile of its own, which is deleted afterwards. */
export async function start(exe, env = {}) {
  const port = await freePort(), profile = mkdtempSync(join(tmpdir(), 'slopflare-packaged-'));
  const child = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`], { env: { ...process.env, ...env } });
  const ended = new Promise((r) => child.once('exit', r));
  let browser;
  const stop = async () => {
    await browser?.close().catch(() => {});
    child.kill();
    await ended;
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  };
  try {
    for (let i = 0; !browser; i++) {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(async (e) => {
        if (i > 80) throw e;
        await new Promise((r) => setTimeout(r, 250));
      });
    }
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(20_000);
    await page.getByRole('heading', { name: 'Connect your Cloudflare account' }).waitFor();
    return { page, profile, ended, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
