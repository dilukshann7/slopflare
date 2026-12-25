// Installs the app, lets it update itself, and uninstalls it. This replaces an installed Slopflare and deletes its
// data, so it only runs on GitHub's machines. Usage: node test/e2e/installer.mjs <folder with the installer> <folder with a newer one>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';
import { start } from './exe.mjs';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This test would replace your own Slopflare. It only runs on GitHub.');

const [now, newer] = process.argv.slice(2);
const program = join(process.env.LOCALAPPDATA, 'Programs/Slopflare'), exe = join(program, 'Slopflare.exe'), data = join(process.env.APPDATA, 'Slopflare');
const setupIn = (folder) => join(folder, readdirSync(folder).find((f) => /^Slopflare-Setup-.*\.exe$/.test(f)));
const versionOf = (file) => /Setup-(.*)\.exe$/.exec(file)[1];
const ps = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim();
/** What starts the app with Windows. */
const autostart = () => ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'dev.slopflare.app'");
const installed = () => (existsSync(exe) ? ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`) : undefined);
async function until(what, test, seconds = 90) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    try { if (test()) return; } catch { /* Files are being replaced. */ }
  }
  throw new Error(`Timed out: ${what}`);
}

const server = createServer((req, res) => {
  const file = join(newer, basename(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Length', statSync(file).size);
  createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));

const setup = setupIn(now), next = versionOf(setupIn(newer));
execFileSync(setup, ['/S']);
assert.ok(installed()?.startsWith(versionOf(setup)), `installed ${installed()}`);
console.log(`ok   installed ${installed()}`);

// An update has to leave the data of the user alone.
mkdirSync(data, { recursive: true });
writeFileSync(join(data, 'marker.txt'), 'kept');
writeFileSync(join(program, 'resources/app-update.yml'), `provider: generic\nurl: http://127.0.0.1:${server.address().port}\nupdaterCacheDirName: slopflare-updater\n`);
const { page, ended } = await start(exe);
await page.getByRole('button', { name: 'Settings', exact: true }).click();
await page.getByRole('tab', { name: 'Tray and notifications' }).click();
await page.getByRole('switch', { name: 'Keep Slopflare in the tray when the window is closed' }).click();
await page.getByRole('switch', { name: 'Start with Windows' }).click();
await until('it starts with Windows', () => autostart().includes('--in-tray'), 20);
await page.getByRole('tab', { name: 'Updates' }).click();
await page.getByRole('button', { name: 'Look for a new version' }).click();
await page.getByRole('heading', { name: `Slopflare ${next} is available` }).waitFor();
await page.getByRole('button', { name: 'Download', exact: true }).click();
const ready = page.getByRole('button', { name: 'Restart and install' });
await ready.waitFor({ timeout: 60_000 });
await ready.click();
await ended;
await until('the new version is installed', () => installed()?.startsWith(next));
await until('the new version opens by itself', () => ps('@(Get-Process Slopflare -ErrorAction SilentlyContinue).Count') !== '0');
assert.ok(existsSync(join(data, 'marker.txt')), 'an update must keep the data');
assert.ok(autostart().includes('--in-tray'), 'an update must keep the start with Windows');
console.log(`ok   updated itself to ${installed()}`);

ps('Stop-Process -Name Slopflare -Force; Start-Sleep 2');
execFileSync(join(program, 'Uninstall Slopflare.exe'), ['/S']);
await until('the program is gone', () => !existsSync(exe));
await until('the data is gone', () => !existsSync(join(data, 'marker.txt')), 20);
await until('it does not start with Windows any more', () => !autostart(), 20);
console.log('ok   uninstalled, with its data');
server.close();
process.exit(0);
