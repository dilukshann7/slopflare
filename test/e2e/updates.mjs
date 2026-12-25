// A new version of the app itself, from a server that stands in for GitHub. Nothing is ever installed here.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export async function updates(open) {
  const folder = mkdtempSync(join(tmpdir(), 'slopflare-e2e-update-'));
  // The library keeps downloads in a folder of this name.
  const cache = join(process.env.LOCALAPPDATA, basename(folder));
  const installer = randomBytes(300_000), seen = [];
  let version = '99.1.0', sum = 'wrong';
  const server = createServer((req, res) => {
    seen.push(req.headers);
    if (req.url.startsWith('/latest.yml')) return res.end(`version: ${version}\nfiles:\n  - url: Setup.exe\n    sha512: ${sum}\n    size: ${installer.length}\npath: Setup.exe\nsha512: ${sum}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`);
    if (req.url === '/Setup.exe') return res.end(installer);
    res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const config = join(folder, 'app-update.yml');
  writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${server.address().port}\nupdaterCacheDirName: ${basename(folder)}\n`);
  try {
    // The button is there before anybody connects, in case an old version no longer can.
    const ui = await open({ connect: false, env: { SLOPFLARE_UPDATE_CONFIG: config } });
    const { page } = ui, dialog = ui.dialog();
    await ui.btn('Settings', true).click();
    await dialog.getByRole('tab', { name: 'About' }).click();
    await dialog.getByText('not made or endorsed by Cloudflare').waitFor();
    await ui.shot('60-about');
    await dialog.getByRole('tab', { name: 'Updates' }).click();
    await ui.btn('Look for a new version').click();
    await page.getByRole('heading', { name: 'Slopflare 99.1.0 is available' }).waitFor();
    await ui.shot('61-update');
    assert.ok(!existsSync(join(cache, 'pending')), 'nothing may be downloaded before the user says so');

    await ui.btn('Download', true).click();
    await dialog.getByRole('alert').getByText('The file is not the one that was published').waitFor();
    sum = createHash('sha512').update(installer).digest('base64');
    await ui.btn('Later').click();
    // Only another look finds what was published meanwhile.
    await page.evaluate(() => window.slopflare.updates.check());
    await ui.btn('Update to 99.1.0').click();
    await ui.btn('Download', true).click();
    await ui.btn('Restart and install').waitFor();
    await ui.shot('62-update-ready');
    const [file] = readdirSync(join(cache, 'pending')).filter((f) => f.endsWith('.exe'));
    assert.ok(readFileSync(join(cache, 'pending', file)).equals(installer));
    assert.ok(seen.every((h) => h['x-user-staging-id'] === 'none' && !h.cookie && !h.authorization), 'nothing may tell this computer from others');

    await page.getByRole('switch', { name: 'Look for new versions' }).click();
    await page.getByRole('switch', { name: 'Look for new versions', checked: false }).waitFor();
    assert.deepEqual(JSON.parse(readFileSync(join(ui.profile, 'updates.json'), 'utf8')), { auto: false });
    assert.deepEqual(ui.problems, []);
    await ui.close();

    version = '0.0.1';
    const same = await open({ connect: false, env: { SLOPFLARE_UPDATE_CONFIG: config } });
    await same.btn('Settings', true).click();
    await same.dialog().getByRole('tab', { name: 'Updates' }).click();
    await same.btn('Look for a new version').click();
    await same.dialog().getByText('This is the newest version').waitFor();
    return same;
  } finally {
    server.close();
    for (const dir of [folder, cache]) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
