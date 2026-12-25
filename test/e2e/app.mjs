import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { startMock, TOKEN } from '../mock/server.mjs';

const root = join(import.meta.dirname, '../..');
export const shots = join(import.meta.dirname, 'shots');
mkdirSync(shots, { recursive: true });

/** At most this many app windows run at the same time on this computer, over all test runs. */
const SLOTS = 3;
const slots = join(tmpdir(), 'slopflare-slots');
mkdirSync(slots, { recursive: true });

/** Keeps caches off the drive. A test profile is thrown away anyway. */
const QUIET = ['--disk-cache-size=1', '--disable-gpu-shader-disk-cache', '--disable-gpu-program-cache', '--v8-cache-options=none'];

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function takeSlot() {
  for (const end = Date.now() + 100_000; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    for (let i = 0; i < SLOTS; i++) {
      const file = join(slots, String(i));
      try {
        writeFileSync(file, String(process.pid), { flag: 'wx' });
        return () => rmSync(file, { force: true });
      } catch {
        // Taken. Free it if its process has ended.
        try { if (!alive(Number(readFileSync(file, 'utf8')))) rmSync(file, { force: true }); } catch { /* Just released. */ }
      }
    }
  }
  throw new Error('No free slot for another app window');
}

/** Starts the app against its own mock server and profile. `before` gets the app when it has no window yet. `opened` collects the apps of a scenario, so that a failure can be photographed and cleaned up. */
export async function open(opened, { build = root, profile = mkdtempSync(join(tmpdir(), 'slopflare-e2e-')), connect = true, mock, env: more, args = [], before } = {}) {
  mock ??= await startMock();
  const [width, height] = (process.env.E2E_SIZE ?? '').split('x').map(Number);
  if (height && !existsSync(join(profile, 'window.json'))) writeFileSync(join(profile, 'window.json'), JSON.stringify({ width, height }));
  const release = await takeSlot();
  const env = { ...process.env, SLOPFLARE_API_BASE: mock.base, ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: electronPath, args: [build, `--user-data-dir=${profile}`, ...QUIET, ...args], env }).catch((error) => { release(); throw error; });
  await before?.(app);
  const page = await app.firstWindow();
  // The real mouse pointer may be over the window.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true));
  page.setDefaultTimeout(6000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`console: ${m.text()}`));
  const ui = {
    app, page, mock, profile, problems,
    btn: (name, exact = false) => page.getByRole('button', { name, exact }),
    go: (hash) => page.evaluate((h) => { location.hash = h; }, hash),
    shot: async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.jpg`), type: 'jpeg', quality: 80 }); },
    last: (method, part) => mock.log.findLast((r) => r.method === method && r.path.includes(part)),
    toast: (text) => page.locator('.toast', { hasText: text }).waitFor(),
    dialog: () => page.locator('dialog[open]').last(),
    input: (name) => page.locator('dialog[open]').last().getByRole('textbox', { name }),
    close: async ({ keep } = {}) => { await app.close(); release(); if (!keep) { mock.close(); rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } },
  };
  opened.push(ui);
  if (connect) {
    await page.getByLabel('Paste the token here').fill(TOKEN);
    await ui.btn('Connect', true).click();
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
  }
  return ui;
}
