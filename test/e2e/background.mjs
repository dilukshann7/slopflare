// The tray, notifications and the start in the tray. Nothing here reaches Windows itself: a copy that is not installed only says what it would show.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OTHER_TOKEN, TOKEN } from '../mock/server.mjs';
import { press } from './steps.mjs';

const MINUTE = 60_000;
/** Longer than a new window needs. Only for what should not happen. */
const quiet = (ms = 1200) => new Promise((done) => setTimeout(done, ms));

/** Asks until it is so. */
async function until(what, check, most = 8000) {
  for (const end = Date.now() + most; Date.now() < end; await quiet(60)) if (await check()) return;
  assert.fail(`Not in time: ${what}`);
}

const visible = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
const closeWindow = (app) => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
const ended = (app) => new Promise((done) => app.process().once('exit', done));
/** Clicks an entry in the menu of the icon. The click comes back before the app may end. */
const menu = (app, label) => app.evaluate((_, name) => { setImmediate(() => globalThis.trayMenu.items.find((i) => i.label === name).click()); }, label);

/** Keeps the menu and the notifications, and makes the long pauses of the watch short. */
const listen = (app) => app.evaluate(({ app: self, Menu, dialog }) => {
  const make = Menu.buildFromTemplate, wait = globalThis.setTimeout, every = globalThis.setInterval, now = Date.now;
  Menu.buildFromTemplate = (items) => (globalThis.trayMenu = make(items));
  Object.assign(globalThis, { notices: [], gone: 0, questions: 0, answer: 1, later: 0 });
  self.on('notice', (notice, click) => globalThis.notices.push({ notice, click }));
  self.on('notice-closed', () => { globalThis.gone++; });
  dialog.showMessageBoxSync = () => { globalThis.questions++; return globalThis.answer; };
  globalThis.setTimeout = (fn, ms, ...rest) => wait(fn, ms === 2000 || ms === 15_000 ? ms / 50 : ms, ...rest);
  globalThis.setInterval = (fn, ms, ...rest) => every(fn, ms === 60_000 ? 200 : ms, ...rest);
  Date.now = () => now() + globalThis.later;
});
const notices = (app) => app.evaluate(() => globalThis.notices.map((n) => n.notice));
const later = (app, ms) => app.evaluate((_, more) => { globalThis.later += more; }, ms);

export async function background(open) {
  const files = mkdtempSync(join(tmpdir(), 'slopflare-files-'));
  try {
    // Without any of the switches, closing the window ends the app, and nothing was asked for them.
    const first = await open();
    const { mock, profile } = first, settings = join(profile, 'background.json');
    await first.btn('Settings', true).click();
    const off = async (count) => { await until('the switches', async () => (await first.dialog().getByRole('switch').count()) === count); const all = await first.dialog().getByRole('switch').all(); for (const box of all) assert.equal(await box.getAttribute('aria-checked'), 'false'); };
    await first.dialog().getByRole('tab', { name: 'Notifications' }).click();
    await off(9);
    await first.dialog().getByRole('tab', { name: 'Tray and start' }).click();
    await off(2);
    assert.ok(await first.dialog().getByRole('switch', { name: 'Start with Windows' }).isDisabled(), 'it starts in the tray, so it needs one');
    await first.shot('80-background-off');
    assert.ok(!existsSync(settings) && !existsSync(join(profile, 'watch.json')) && !first.last('GET', '/cfd_tunnel'));
    assert.deepEqual(first.problems, []);
    const over = ended(first.app);
    await closeWindow(first.app);
    await over;
    await first.close({ keep: true });

    const ui = await open({ profile, mock, connect: false });
    const { app, page } = ui;
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    await listen(app);
    const toggle = async (name, on = true) => {
      await ui.dialog().getByRole('switch', { name }).click();
      await ui.dialog().getByRole('switch', { name, checked: on }).waitFor();
    };
    await ui.btn('Settings', true).click();
    await ui.dialog().getByRole('tab', { name: 'Tray and start' }).click();
    await toggle('Keep Slopflare in the tray when the window is closed');
    await toggle('Start with Windows');
    await ui.dialog().getByRole('tab', { name: 'Notifications' }).click();
    for (const name of ['A new version is live', 'A Worker keeps failing', 'A website has server errors', 'A Pages or Workers build failed', 'A tunnel went down', 'A certificate expires within 14 days', 'A domain no longer points to Cloudflare']) await toggle(name);
    // The first look only remembers, and says here what it found.
    await ui.dialog().getByText('Down: old-laptop').waitFor();
    await ui.dialog().getByText('Failed: api-gateway').waitFor();
    await ui.dialog().getByText('Expires soon: example.com').waitFor();
    await until('all looks', async () => (await ui.dialog().getByText('Last look:').count()) === 7);
    assert.equal(await ui.dialog().getByText('Nothing is wrong').count(), 3);
    await press(ui, 'Send a test');
    await until('the test', async () => (await notices(app)).length === 1);
    assert.equal((await notices(app))[0].title, 'Notifications work');
    await app.evaluate(() => { globalThis.notices.length = 0; });
    await ui.shot('81-background-on');
    await quiet();
    assert.deepEqual(await notices(app), []);

    // Closed, the app goes on. What happens now is one message, and its click leads to the page.
    const server = mock.db.tunnels.find((t) => t.name === 'home-server');
    await closeWindow(app);
    await until('the window is hidden', async () => (await visible(app))[0] === false);
    server.status = 'down';
    await later(app, 6 * MINUTE);
    await until('the notification', async () => (await notices(app)).length);
    await later(app, 6 * MINUTE);
    await quiet();
    assert.deepEqual((await notices(app)).map((n) => n.title), ['Tunnel down: home-server']);
    await app.evaluate(() => globalThis.notices[0].click());
    await page.waitForFunction((id) => location.hash === `#/tunnels/${id}`, server.id);
    await until('the window is back', async () => (await visible(app))[0] === true);
    assert.equal(await page.locator('dialog[open]').count(), 0, 'the settings may not stand over the page');
    await ui.shot('82-background-page');
    await ui.btn('Notifications. There are new ones.', true).click();
    await page.locator('.bell-menu').getByText('Wrong now').waitFor();
    await ui.shot('83-bell');
    await page.locator('.bell-menu').getByRole('button', { name: 'Tunnel down: home-server' }).click();
    await ui.btn('Notifications', true).waitFor();

    // A new deployment and a Worker with errors, in one message.
    mock.db.projects[0].canonical_deployment = { ...mock.db.deployments[0], id: 'made-up-new' };
    mock.db.failing = ['api-gateway'];
    await later(app, 6 * MINUTE);
    await until('the second notification', async () => (await notices(app)).length === 2);
    const { title, body } = (await notices(app))[1];
    assert.deepEqual({ title, body }, { title: '2 things happened at Cloudflare', body: 'Worker keeps failing: api-gateway\nNew version is live: acme-docs' });

    await closeWindow(app);
    await menu(app, 'Look for a new version');
    await ui.dialog().getByRole('tab', { name: 'Updates', selected: true }).waitFor();
    await until('the window is back', async () => (await visible(app))[0] === true);
    await ui.btn('Close', true).last().click();

    // Text that is not saved: closing keeps it, and quitting asks.
    await ui.go('/workers/api-gateway/code');
    await page.locator('.cm-content').click();
    await page.keyboard.type('// not deployed');
    await closeWindow(app);
    await until('the window is hidden', async () => (await visible(app))[0] === false);
    await menu(app, 'Quit');
    await ui.dialog().getByText('Close without deploying?').waitFor();
    await until('the question can be seen', async () => (await visible(app))[0] === true);
    await press(ui, 'Cancel');
    await until('the app stays', async () => !(await page.locator('dialog[open]').count()));
    await closeWindow(app);
    await until('the window goes to the tray again', async () => (await visible(app))[0] === false);

    // An upload goes on in the tray. Only the end of the app asks about it.
    const file = join(files, 'clip.txt'), held = [];
    writeFileSync(file, 'made up');
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, file);
    mock.db.hold = (method) => (method === 'PUT' ? new Promise((go) => held.push(go)) : undefined);
    await page.evaluate((accountId) => { void window.slopflare.uploadToR2({ accountId, bucket: 'media', prefix: '', jurisdiction: 'default' }); }, mock.db.accounts[0].id);
    await until('the upload', async () => held.length);
    assert.equal(await app.evaluate(() => globalThis.questions), 0, 'going to the tray stops nothing');
    await menu(app, 'Quit');
    await until('the question about the upload', () => app.evaluate(() => globalThis.questions === 1));
    assert.deepEqual(await visible(app), [true]);
    await closeWindow(app);
    await until('the window goes to the tray again', async () => (await visible(app))[0] === false);
    assert.equal(await app.evaluate(() => globalThis.questions), 1);
    mock.db.hold = undefined;
    held.forEach((go) => go());
    await until('the end of the upload', () => page.evaluate(async () => !(await window.slopflare.auth.running()).uploads));

    // Another login: nothing more of the one before.
    const { logins } = await page.evaluate(() => window.slopflare.auth.status());
    await page.evaluate((token) => { void window.slopflare.auth.connect(token); }, OTHER_TOKEN);
    await until('the old notifications are taken away', () => app.evaluate(() => globalThis.gone === 3));
    const from = mock.log.length;
    server.status = 'healthy';
    await later(app, 40 * MINUTE);
    await until('a look with the other login', async () => mock.log.slice(from).some((r) => r.path.endsWith('/cfd_tunnel')));
    assert.ok(mock.log.slice(from).every((r) => r.headers.authorization !== `Bearer ${TOKEN}`), 'the login before is not watched any more');
    assert.equal((await notices(app)).length, 2);
    await page.waitForFunction(() => document.querySelector('h1'));
    await page.evaluate((id) => { void window.slopflare.auth.use(id); }, logins[0].id);
    await until('a look with the first login', async () => (await page.evaluate(async () => (await window.slopflare.background.state()).looks.tunnels?.wrong).catch(() => null))?.length === 1);

    assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { tray: true, notify: { deploys: true, alerts: false, builds: true, errors: true, sites: true, tunnels: true, certificates: true, nameservers: true, renewals: false } });
    assert.ok(!/example\.com|home-server|api-gateway|acme-docs|mock-/.test(readFileSync(join(profile, 'watch.json'), 'utf8')), 'no names and no tokens in the file');
    assert.deepEqual(ui.problems, []);
    const quit = ended(app);
    await menu(app, 'Quit');
    await quit;
    await ui.close({ keep: true });

    // Windows starts it without a window. What was told stays told.
    let started = [];
    const last = await open({ profile, mock, connect: false, args: ['--in-tray'], before: async (self) => {
      await listen(self);
      await quiet(2500);
      started = await visible(self);
      await self.evaluate(({ app: me }) => { me.emit('second-instance', {}, ['Slopflare.exe', '--in-tray']); });
      await quiet(300);
      started.push(...await visible(self));
      await self.evaluate(({ app: me }) => { me.emit('second-instance', {}, ['Slopflare.exe']); });
    } });
    assert.deepEqual(started, [], 'no window may open before somebody asks for it');
    await last.page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    // On a busy computer the app is faster than listen(), and then really waits a minute.
    await until('the look after the start', () => last.page.evaluate(async () => !!(await window.slopflare.background.state()).looks.tunnels), 80_000);
    assert.deepEqual(await notices(last.app), []);
    return last;
  } finally {
    rmSync(files, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
