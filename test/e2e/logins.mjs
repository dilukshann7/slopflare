import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OTHER_TOKEN, TOKEN } from '../mock/server.mjs';
import { press } from './steps.mjs';

const NEW_TOKEN = 'mock-fresh-0123456789-uvwxyzabcd';

/** Several saved logins: changing between them never mixes their data, and nothing gets lost. */
export async function logins(open) {
  const ui = await open();
  const { page, app, mock } = ui, [first, second] = mock.db.accounts;
  const file = join(ui.profile, 'credentials.bin'), local = mkdtempSync(join(tmpdir(), 'slopflare-files-'));
  const menu = page.getByRole('group', { name: 'Logins', exact: true });
  const openMenu = async () => { await ui.btn(/^Logins\./).click(); await menu.waitFor(); };
  const tokenOf = (r) => r.headers.authorization?.slice(7);
  const saved = () => app.evaluate(({ safeStorage }, data) => JSON.parse(safeStorage.decryptString(Buffer.from(data, 'base64'))), readFileSync(file, 'base64'));
  const stored = () => page.evaluate(() => ({ ...localStorage }));
  const newPage = async (action) => {
    await page.evaluate(() => { window.before = true; });
    await action();
    await page.waitForFunction(() => !window.before && document.querySelector('h1'));
  };
  /** Whether everything that was sent since then fits the token that it was sent with. */
  const unmixed = (from) => {
    for (const r of mock.log.slice(from)) {
      const own = tokenOf(r) === TOKEN ? first : second, other = own === first ? second : first;
      assert.ok(!r.path.includes(other.id) && !JSON.stringify([r.query, r.body ?? '']).includes(other.id), `${r.method} ${r.path} was sent with the token of ${own.name}`);
      if (own === second) assert.ok(!mock.db.zones.some((z) => r.path.includes(z.id)), `${r.path} belongs to the other login`);
    }
  };

  try {
    // A single login is named after its accounts.
    await openMenu();
    await menu.getByText('Acme Test Lab and 1 more').waitFor();
    await ui.shot('70-logins-one');
    await ui.btn('Rename Acme Test Lab and 1 more').click();
    await ui.input('Name').fill(' ');
    await press(ui, 'Rename');
    await page.getByText('Enter a name.').waitFor();
    await ui.input('Name').fill('Work');
    await press(ui, 'Rename');
    await ui.toast('Login renamed');
    assert.deepEqual(await saved(), { id: (await saved()).id, name: 'Work', token: TOKEN, others: [] });

    // The page before stays as it is until another login is connected.
    await page.evaluate((id) => localStorage.setItem(`pins:${id}`, JSON.stringify([{ name: 'example.com', to: ['zones', 'x'] }])), first.id);
    await page.getByLabel('Account').first().selectOption({ label: first.name });
    await ui.go(`/zones/${mock.db.zones[0].id}/dns`);
    await page.getByText('203.0.113.10').waitFor();
    await openMenu();
    await ui.btn('Add login').click();
    await page.getByRole('heading', { name: 'Add another login' }).waitFor();
    await ui.shot('71-logins-add');
    await page.keyboard.press('Control+k');
    await ui.btn('Back to Work').click();
    await page.getByText('203.0.113.10').waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);

    await openMenu();
    await ui.btn('Add login').click();
    await page.getByLabel('Paste the token here').fill('wrong-token-wrong-token-wrong');
    await page.getByLabel('Name (optional)').fill('work');
    await ui.btn('Connect', true).click();
    await page.getByText('Another login has this name.').waitFor();
    await page.getByLabel('Name (optional)').fill('Client');
    await ui.btn('Connect', true).click();
    await page.getByRole('alert').getByText('Cloudflare does not know this token').waitFor();
    await page.getByLabel('Paste the token here').fill(OTHER_TOKEN);

    // The page is in the middle of a long list and of a change when the login changes.
    const waiting = [];
    mock.db.hold = (method, path) => (path.includes('/slow') ? new Promise((go) => waiting.push(go)) : undefined);
    await page.evaluate((account) => {
      const ask = (path, method) => window.slopflare.request({ method, path: `/accounts/${account}/${path}` });
      void ask('slow').then(() => ask('after-slow')).catch(() => {});
      void ask('slow-change', 'PUT').then(() => ask('after-change', 'PUT')).catch(() => {});
    }, first.id);
    while (waiting.length < 2) await new Promise((r) => setTimeout(r, 20));
    let from = mock.log.length;
    await newPage(() => ui.btn('Connect', true).click());
    await page.getByRole('heading', { name: 'Second Account' }).waitFor();
    waiting.forEach((go) => go());
    mock.db.hold = undefined;
    await page.waitForTimeout(400);
    assert.equal(mock.log.filter((r) => r.path.includes('after-')).length, 0, 'what the old page still wanted must not be sent');
    unmixed(from);
    assert.equal(await page.evaluate(() => location.hash), '');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.navigationHistory.canGoBack()), false, 'the way back leads to the other login');
    let now = await saved();
    assert.deepEqual([now.name, now.token, now.others.map((l) => [l.name, l.token])], ['Client', OTHER_TOKEN, [['Work', TOKEN]]]);
    const kept = await stored();
    assert.ok(!Object.keys(kept).some((key) => /^(account$|recent:|pins:)/.test(key)), `left from the other login: ${Object.keys(kept)}`);
    assert.ok(!JSON.stringify(await page.evaluate(() => window.slopflare.auth.status())).match(/mock-(token|other)/));

    await openMenu();
    await menu.getByText('Expires on').waitFor();
    await ui.shot('72-logins-two');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await ui.shot('73-logins-dark');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    // Back again, with everything that was remembered.
    from = mock.log.length;
    await newPage(() => menu.getByRole('button', { name: /^Work/ }).click());
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    unmixed(from);
    assert.ok((await stored())[`pins:${first.id}`]);

    // The header has the names of the login and the account. The search opens the menu as well.
    const size = await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(), old = win.getSize(); win.setSize(940, 600); return old; });
    await page.waitForFunction(() => innerWidth < 960);
    await page.keyboard.press('Control+k');
    await page.keyboard.type('switch login');
    await page.getByRole('option', { name: /^Logins/ }).waitFor();
    await page.keyboard.press('Enter');
    await menu.waitFor();
    await ui.shot('82-logins-names-small');
    const overlaps = await page.evaluate(() => {
      const boxes = [...document.querySelector('.hero-bar').children].map((e) => e.getBoundingClientRect()).filter((b) => b.width);
      return boxes.some((b, i) => i && b.left < boxes[i - 1].right - 1) || boxes.at(-1).right > innerWidth;
    });
    assert.equal(overlaps, false, 'the header must have room for everything');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.className.includes('login-btn')), true, 'the focus goes back to the button');
    await app.evaluate(({ BrowserWindow }, old) => BrowserWindow.getAllWindows()[0].setSize(...old), size);

    // Live logs end with the token that started them.
    await ui.go('/workers/api-gateway/logs');
    await page.getByText('/api/products took').first().waitFor();
    await openMenu();
    await newPage(() => menu.getByRole('button', { name: /^Client/ }).click());
    await page.getByRole('heading', { name: 'Second Account' }).waitFor();
    const ended = mock.log.filter((r) => r.method === 'DELETE' && r.path.includes('/tails/'));
    assert.deepEqual([ended.length, [...mock.db.tails.values()].every((t) => t.stopped)], [mock.db.tails.size, true]);
    assert.ok(ended.every((r) => tokenOf(r) === TOKEN));
    await openMenu();
    await newPage(() => menu.getByRole('button', { name: /^Work/ }).click());
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();

    // Unsaved text and running uploads are asked about first.
    await ui.go(`/kv/${mock.db.namespaces[0].id}`);
    await ui.btn('user/42').click();
    await page.getByRole('textbox', { name: 'Value' }).fill('not saved yet');
    await openMenu();
    await menu.getByRole('button', { name: /^Client/ }).click();
    await ui.dialog().getByText('Discard your changes?').waitFor();
    await press(ui, 'Cancel');
    assert.equal(await page.getByRole('textbox', { name: 'Value' }).inputValue(), 'not saved yet');
    await page.getByRole('textbox', { name: 'Value' }).fill('plain text value');

    await ui.go('/r2/media/default');
    await page.getByText('report.csv').waitFor();
    for (const name of ['one.bin', 'two.bin']) writeFileSync(join(local, name), Buffer.alloc(1000, 1));
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, ['one.bin', 'two.bin'].map((n) => join(local, n)));
    mock.db.hold = (method, path) => (method === 'PUT' && path.includes('one.bin') ? new Promise((go) => waiting.push(go)) : undefined);
    waiting.length = 0;
    await ui.btn('Upload files').click();
    while (!waiting.length) await new Promise((r) => setTimeout(r, 20));
    await openMenu();
    await menu.getByRole('button', { name: /^Client/ }).click();
    await ui.dialog().getByText('The upload that is still running stops.').waitFor();
    await ui.shot('74-logins-upload');
    await press(ui, 'Cancel');
    await openMenu();
    await menu.getByRole('button', { name: /^Client/ }).click();
    from = mock.log.length;
    await newPage(() => press(ui, 'Switch'));
    waiting.forEach((go) => go());
    mock.db.hold = undefined;
    await page.getByRole('heading', { name: 'Second Account' }).waitFor();
    await page.waitForTimeout(400);
    assert.ok(!mock.log.some((r) => r.path.includes('two.bin') && r.method === 'PUT'), 'the next file must not be sent');
    unmixed(from);

    // A token that was deleted at Cloudflare says so, and gets a new one under the same name.
    delete mock.db.logins[TOKEN];
    await openMenu();
    await menu.getByRole('button', { name: /^Work/ }).click();
    await page.getByRole('heading', { name: 'Work does not work any more' }).waitFor();
    await ui.dialog().getByText('Cloudflare does not know this token any more.').waitFor();
    await ui.dialog().getByText('You still use Client').waitFor();
    await ui.shot('75-logins-refused');
    await press(ui, 'Paste a new token');
    await page.getByRole('heading', { name: 'A new token for Work' }).waitFor();
    await ui.shot('76-logins-renew');
    await page.getByLabel('Paste the token here').fill(OTHER_TOKEN);
    await ui.btn('Replace token').click();
    await page.getByText('This token belongs to another saved login, “Client”.').waitFor();
    mock.db.logins[NEW_TOKEN] = {};
    await page.getByLabel('Paste the token here').fill(NEW_TOKEN);
    await newPage(() => ui.btn('Replace token').click());
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    now = await saved();
    assert.deepEqual([now.name, now.token, now.others.map((l) => l.name)], ['Work', NEW_TOKEN, ['Client']]);
    assert.ok(!JSON.stringify(now).includes(TOKEN));

    // The login in use can be refused as well, while its page is open.
    delete mock.db.logins[NEW_TOKEN];
    await ui.go('/kv');
    await ui.btn('Refresh').first().click();
    await page.getByText('Cloudflare no longer accepts your API token').first().waitFor();
    await ui.shot('77-logins-rejected');
    await ui.btn('Paste a new token').first().click();
    await page.getByRole('heading', { name: 'A new token for Work' }).waitFor();
    await page.keyboard.press('Escape');
    mock.db.logins[NEW_TOKEN] = {};

    // Another login is removed at once. After the one in use, the connect page shows what is left.
    await openMenu();
    await newPage(async () => { await ui.btn('Remove Work').click(); await press(ui, 'Remove login'); });
    await page.getByRole('heading', { name: 'Saved logins' }).waitFor();
    await ui.shot('78-logins-saved');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await ui.shot('83-logins-saved-dark');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    const lines = await page.evaluate(() => [...document.querySelectorAll('.login')].map((e) => e.getBoundingClientRect().height));
    assert.ok(lines.length === 1 && lines[0] < 90, `each login takes one line: ${lines}`);
    now = await saved();
    assert.deepEqual([now.name, now.token, now.others, now.idle], ['Client', OTHER_TOKEN, [], true]);
    assert.ok(!Object.keys(await stored()).some((key) => /^(account$|recent:|pins:|aside:)/.test(key)));
    await newPage(() => ui.btn(/^Client/).click());
    await page.getByRole('heading', { name: 'Second Account' }).waitFor();
    assert.equal((await saved()).idle, undefined);

    // A damaged file stays until the person agrees to replace it.
    await openMenu();
    const good = readFileSync(file);
    await newPage(async () => { await ui.btn('Remove Client').click(); await press(ui, 'Remove login'); });
    assert.ok(!existsSync(file));
    writeFileSync(file, 'damaged');
    assert.equal(await page.evaluate(() => window.slopflare.auth.reload()), false);
    await page.reload();
    await page.getByText('Your saved logins cannot be read.').waitFor();
    await ui.shot('79-logins-damaged');
    await ui.btn('Try again').click();
    await ui.toast('The saved logins still cannot be read.');
    await page.getByLabel('Paste the token here').fill(NEW_TOKEN);
    await ui.btn('Connect', true).click();
    await ui.dialog().getByText('Replace the saved logins?').waitFor();
    await press(ui, 'Cancel');
    assert.equal(readFileSync(file, 'utf8'), 'damaged');
    // It can be readable again a moment later.
    writeFileSync(file, good);
    await newPage(() => ui.btn('Try again').click());
    await page.getByRole('heading', { name: 'Second Account' }).waitFor();

    // A file of an older version has one login without a name.
    const old = await app.evaluate(({ safeStorage }, token) => safeStorage.encryptString(JSON.stringify({ token })).toString('base64'), NEW_TOKEN);
    writeFileSync(file, Buffer.from(old, 'base64'));
    await newPage(() => page.evaluate(() => window.slopflare.auth.reload()));
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    await openMenu();
    await menu.getByText('Acme Test Lab and 1 more').waitFor();
    // The smallest window, with the longest name.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(940, 600));
    await ui.btn('Rename Acme Test Lab and 1 more').click();
    await ui.input('Name').fill('A very long name for a login that nobody would ever type here');
    await press(ui, 'Rename');
    await page.locator('dialog').waitFor({ state: 'detached' });
    await openMenu();
    await ui.shot('80-logins-small');
    await ui.btn('Add login').click();
    await page.getByRole('heading', { name: 'Add another login' }).waitFor();
    await ui.shot('81-logins-add-small');
    const cut = await page.evaluate(() => [...document.querySelectorAll('.app, .top, dialog[open], dialog[open] *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth).map((e) => e.className || e.tagName));
    assert.deepEqual(cut, [], 'nothing may be wider than the window');
    assert.deepEqual(readdirSync(ui.profile).filter((name) => name.startsWith('credentials')), ['credentials.bin']);
    return ui;
  } finally {
    rmSync(local, { recursive: true, force: true });
  }
}
