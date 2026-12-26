// Drives the built app against the mock API. Every scenario has its own server and
// profile, so they run side by side. Usage: npm run build && npm run test:e2e [-- --build <main.js>] [name ...]
// With E2E_SIZE=1024x720, the windows are as small as on GitHub's machines.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOKEN } from '../mock/server.mjs';
import { account } from './account.mjs';
import { open, shots } from './app.mjs';
import { background } from './background.mjs';
import { controls } from './controls.mjs';
import { gateway } from './gateway.mjs';
import { insight } from './insight.mjs';
import { logins } from './logins.mjs';
import { products, security } from './products.mjs';
import { refusals } from './refusals.mjs';
import { goTo, part, press } from './steps.mjs';
import { tunnels } from './tunnels.mjs';
import { updates } from './updates.mjs';

const scenarios = {
  products,
  security,
  account,
  insight,
  gateway,
  tunnels,
  refusals,
  updates,
  logins,
  background,
  controls,

  async connect(open) {
    const ui = await open({ connect: false });
    const { page } = ui;
    await ui.shot('01-connect');
    await ui.app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (url) => { globalThis.opened.push(url); }; });
    await ui.btn('Open Cloudflare').click();
    await ui.btn('View only').click();
    await ui.btn('Open Cloudflare').click();
    await page.evaluate(() => Promise.all(['file:///C:/Windows/System32/calc.exe', 'http://example.com', 'ms-settings:'].map((u) => window.slopflare.openExternal(u))));
    const links = (await ui.app.evaluate(() => globalThis.opened)).map((u) => new URL(u));
    assert.deepEqual(links.map((u) => u.origin + u.pathname), Array(2).fill('https://dash.cloudflare.com/profile/api-tokens'), 'only https links may open');
    const [edit, read] = links.map((u) => JSON.parse(u.searchParams.get('permissionGroupKeys')));
    for (const key of ['zone', 'dns', 'workers_r2']) assert.ok(edit.some((p) => p.key === key && p.type === 'edit'), `${key} must be editable`);
    assert.ok(read.length > 10 && read.every((p) => p.type === 'read'), 'view only must not ask for any write access');
    await page.getByLabel('Paste the token here').fill('too-short');
    await ui.btn('Connect', true).click();
    await page.getByText('does not look like an API token').waitFor();
    await page.getByLabel('Paste the token here').fill('wrong-token-wrong-token-wrong');
    await ui.btn('Connect', true).click();
    await page.getByRole('alert').getByText('Cloudflare does not know this token').waitFor();
    await page.getByText('Invalid API Token').waitFor();
    assert.ok(!readdirSync(ui.profile).includes('credentials.bin'), 'a rejected token must not be saved');

    await page.getByLabel('Paste the token here').fill(`  Bearer ${TOKEN}\n`);
    await ui.btn('Connect', true).click();
    await page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    const stored = readFileSync(join(ui.profile, 'credentials.bin'));
    assert.ok(!stored.includes(TOKEN) && !stored.includes(Buffer.from(TOKEN, 'utf16le')), 'token must be encrypted on disk');

    // The page must not be able to read the token, use Node, or reach the network itself.
    const exposed = await page.evaluate(async (token) => ({
      status: JSON.stringify(await window.slopflare.auth.status()).includes(token),
      node: typeof window.require !== 'undefined' || typeof window.process !== 'undefined',
      fetch: await fetch('https://example.com').then(() => true, () => false),
      escape: (await window.slopflare.request({ method: 'DELETE', path: '/accounts/x/r2/buckets/b/objects/..' })).ok,
    }), TOKEN);
    assert.deepEqual(exposed, { status: false, node: false, fetch: false, escape: false });
    assert.equal(ui.last('DELETE', ''), undefined);
    ui.problems.length = 0; // The blocked fetch above is reported by the content policy.
    await ui.close({ keep: true });

    const again = await open({ profile: ui.profile, mock: ui.mock, connect: false });
    await again.page.getByRole('heading', { name: 'Acme Test Lab' }).waitFor();
    await again.btn(/^Logins\./).click();
    await again.btn('Remove Acme Test Lab and 1 more').click();
    await again.dialog().getByRole('button', { name: 'Remove login' }).click();
    await again.page.getByRole('heading', { name: 'Connect your Cloudflare account' }).waitFor();
    assert.ok(!readdirSync(ui.profile).includes('credentials.bin'), 'removing the only login must delete the token');
    return again;
  },

  async zones(open) {
    const ui = await open();
    const { page } = ui;
    await page.getByRole('table').getByText('example.org').waitFor();
    await ui.shot('02-home');
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Go to a domain').fill('example.com dns');
    await ui.shot('03-palette');
    await page.keyboard.press('Enter');
    await page.getByText('203.0.113.10').waitFor();
    await ui.shot('04-dns');

    await ui.btn('Add record').click();
    await ui.input('Name').fill('app');
    await ui.input('IPv4 address').fill('999.1.1.1');
    await ui.dialog().getByRole('button', { name: 'Add record' }).click();
    await page.getByText('Enter an IPv4 address').waitFor();
    await ui.input('IPv4 address').fill('203.0.113.77');
    await ui.shot('05-dns-dialog');
    await ui.dialog().getByRole('button', { name: 'Add record' }).click();
    await ui.toast('Record added');
    assert.deepEqual(ui.last('POST', '/dns_records').body, { type: 'A', name: 'app.example.com', ttl: 1, comment: '', proxied: true, content: '203.0.113.77' });
    const row = page.locator('tr', { hasText: '203.0.113.77' });
    await row.getByRole('button', { name: 'Proxied' }).click();
    await press(ui, 'Switch to DNS only');
    await row.getByText('DNS only').waitFor();
    assert.deepEqual(ui.last('PATCH', '/dns_records/').body, { proxied: false });

    // A refusal by Cloudflare keeps the dialog and what was typed.
    await ui.btn('Add record').click();
    await ui.input('Name').fill('app');
    await ui.input('IPv4 address').fill('203.0.113.77');
    await ui.dialog().getByRole('button', { name: 'Add record' }).click();
    await ui.toast('An identical record already exists.');
    assert.equal(await ui.input('IPv4 address').inputValue(), '203.0.113.77');
    await page.keyboard.press('Escape');
    await ui.dialog().getByText('Close without saving?').waitFor();
    await press(ui, 'Discard changes');
    await page.waitForFunction(() => document.activeElement.textContent.trim() === 'Add record');

    await row.getByRole('button', { name: 'Delete record' }).click();
    await ui.dialog().getByRole('button', { name: 'Cancel' }).click();
    assert.equal(ui.last('POST', '/batch'), undefined, 'cancelling must not delete');
    await row.getByRole('button', { name: 'Delete record' }).click();
    await ui.dialog().getByRole('button', { name: 'Delete record' }).click();
    await ui.toast('Record deleted');
    await row.waitFor({ state: 'detached' });
    assert.equal(ui.last('POST', '/batch').body.deletes.length, 1);

    await ui.btn('Import', true).click();
    await page.getByLabel('Zone file contents').fill('new 300 IN A 203.0.113.5');
    await press(ui, 'Import records');
    await ui.toast('Records imported');
    assert.match(ui.last('POST', '/dns_records/import').headers['content-type'], /^multipart\/form-data/);
    await page.getByRole('switch', { name: 'DNSSEC' }).click();
    await page.getByText('IN DS 2371').waitFor();

    await page.getByRole('tab', { name: 'Analytics' }).click();
    await ui.btn('Where it came from').click();
    await page.getByText('Sri Lanka').waitFor();
    await page.getByRole('img', { name: /^Requests\./ }).hover();
    await ui.shot('06-traffic');
    await ui.btn('30 days', true).click();
    await page.getByText('Each point is one day in UTC').waitFor();
    await ui.btn('Show requests as a table').click();
    await ui.shot('07-traffic-30d');

    await page.getByRole('tab', { name: 'Caching' }).click();
    await page.getByLabel('URLs, one per line').fill(Array.from({ length: 35 }, (_, i) => `https://example.com/${i}`).join('\n'));
    await ui.btn('Purge 35 entries').click();
    await ui.toast('Purged.');
    assert.deepEqual(ui.mock.log.filter((r) => r.path.endsWith('/purge_cache')).map((r) => r.body.files.length), [30, 5]);
    await ui.shot('08-caching');
    await page.getByRole('tab', { name: 'SSL/TLS' }).click();
    const modes = page.getByRole('group', { name: 'Encryption mode' });
    await modes.getByRole('button', { name: /^Flexible/ }).click();
    await press(ui, 'Cancel');
    assert.equal(ui.mock.db.settings.ssl, 'full', 'cancelling must keep the mode');
    await modes.getByRole('button', { name: /^Flexible/ }).click();
    await press(ui, 'Change mode');
    await modes.getByRole('button', { name: /^Flexible/, pressed: true }).waitFor();
    assert.equal(ui.mock.db.settings.ssl, 'flexible');
    await ui.shot('09-ssl');
    await page.getByRole('tab', { name: 'Speed and network' }).click();
    await page.getByRole('switch', { name: 'WebSockets' }).click();
    await ui.toast('WebSockets');
    assert.equal(ui.mock.db.settings.websockets, 'off');
    await page.getByRole('tab', { name: 'Security', exact: true }).click();
    await part(ui, 'Custom rules');
    await page.getByRole('row').filter({ hasText: 'Challenge logins' }).getByRole('switch').waitFor();
    await ui.shot('10-rules');
    await page.getByRole('tab', { name: 'Email', exact: true }).click();
    await page.getByText('hello@example.com', { exact: true }).waitFor();
    await ui.shot('11-email');
    await goTo(ui, 'Domains');
    await ui.btn('pending.example').first().click();
    await ui.btn('Check now').waitFor();
    await ui.shot('12-pending');
    return ui;
  },

  async compute(open) {
    const ui = await open();
    const { page } = ui;
    await goTo(ui, 'Compute', 'Workers');
    await ui.btn('api-gateway', true).waitFor();
    await ui.shot('20-workers');
    await ui.btn('api-gateway', true).click();
    await page.getByText('1.8 ms').waitFor();
    await ui.shot('21-worker-metrics');
    await page.getByRole('tab', { name: 'Deployments' }).click();
    await ui.btn('Roll back').first().click();
    await ui.dialog().getByRole('button', { name: 'Roll back' }).click();
    await ui.toast('Earlier version is live again');
    assert.equal(ui.last('POST', '/deployments').body.strategy, 'percentage');
    await ui.shot('22-worker-deployments');
    await page.getByRole('tab', { name: 'Settings' }).click();
    await ui.btn('Add trigger').click();
    await page.getByLabel('Cron expression').fill('*/30 * * * *');
    await ui.dialog().getByRole('button', { name: 'Add trigger' }).click();
    await ui.toast('Schedule updated');
    assert.deepEqual(ui.mock.db.crons, [{ cron: '0 3 * * *' }, { cron: '*/30 * * * *' }]);
    await ui.btn('Add secret').click();
    await ui.input('Name').fill('NEW_KEY');
    await ui.input('Value').fill('s3cret');
    await ui.dialog().getByRole('button', { name: 'Save secret' }).click();
    await ui.toast('Secret saved');
    assert.deepEqual(ui.last('PUT', '/secrets').body, { name: 'NEW_KEY', text: 's3cret', type: 'secret_text' });
    await ui.shot('23-worker-settings');
    await page.getByRole('tab', { name: 'Code' }).click();
    await page.getByText('async fetch').waitFor();
    await page.getByRole('tab', { name: 'Settings' }).click();
    await ui.btn('Delete Worker').click();
    assert.ok(await ui.dialog().getByRole('button', { name: 'Delete Worker' }).isDisabled(), 'deleting needs the typed name');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'INPUT', 'a dialog starts in its first field');
    await ui.shot('24-worker-delete');
    await page.keyboard.press('Escape');

    await goTo(ui, 'Compute', 'Pages');
    await ui.btn('acme-docs').waitFor();
    await ui.shot('25-pages');
    await ui.btn('acme-docs').click();
    await page.getByText('Fix broken links').waitFor();
    await ui.shot('26-pages-project');
    await ui.btn('View build log').first().click();
    await page.getByText('Assets published').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Custom domains' }).click();
    await ui.btn('docs.example.com', true).waitFor();
    return ui;
  },

  async storage(open) {
    const ui = await open();
    const { page, app, mock } = ui;
    const local = mkdtempSync(join(tmpdir(), 'slopflare-files-'));
    writeFileSync(join(local, 'new file.json'), '{"a":1}');
    writeFileSync(join(local, 'big.bin'), Buffer.alloc(3_000_000, 7));
    await goTo(ui, 'Storage', 'R2 buckets');
    await ui.btn('media', true).click();
    await page.getByText('report.csv').waitFor();
    await ui.shot('30-r2');
    await ui.btn('images', true).click();
    await page.getByText('hero.webp').waitFor();
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, [join(local, 'new file.json'), join(local, 'big.bin')]);
    await ui.btn('Upload files').click();
    await ui.toast('2 files uploaded');
    await page.getByText('new file.json').waitFor();
    const put = mock.log.find((r) => r.method === 'PUT' && r.path.includes('new%20file'));
    assert.ok(put.path.endsWith('/objects/images%2Fnew%20file.json'));
    assert.equal(put.headers['content-type'], 'application/json');
    assert.equal(put.headers['content-length'], '7');
    assert.equal(mock.db.objects.get('images/big.bin').length, 3_000_000);

    await page.getByRole('navigation', { name: 'Folder' }).getByText('media').click();
    const target = join(local, 'saved.txt');
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, target);
    await page.locator('tr', { hasText: 'notes#1?.txt' }).getByRole('button', { name: 'Download' }).click();
    await ui.toast('Saved to');
    assert.equal(readFileSync(target, 'utf8'), 'odd name');
    // A failed download must leave an existing file alone, and no partial file behind.
    mock.db.objects.delete('report.csv');
    await page.locator('tr', { hasText: 'report.csv' }).getByRole('button', { name: 'Download' }).click();
    await ui.toast('The specified key does not exist.');
    assert.equal(readFileSync(target, 'utf8'), 'odd name');
    assert.ok(!readdirSync(local).some((f) => f.endsWith('.part')));
    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByRole('switch', { name: 'Public r2.dev address' }).click();
    await ui.dialog().getByRole('button', { name: 'Make public' }).click();
    await ui.toast('The bucket is now public');

    await goTo(ui, 'Storage', 'KV');
    await ui.btn('sessions', true).click();
    await ui.btn('config:theme').click();
    await page.getByRole('textbox', { name: 'Value' }).waitFor();
    await ui.btn('Format JSON').click();
    await ui.shot('31-kv');
    const before = mock.db.kv.get('config:theme');
    await ui.btn('Save value').click();
    await ui.toast('Value saved');
    const after = mock.db.kv.get('config:theme');
    assert.deepEqual(JSON.parse(after.value), { dark: true, accent: 'cyan' });
    assert.deepEqual([after.metadata, after.expiration], [before.metadata, before.expiration], 'saving must keep metadata and expiry');
    await ui.btn('config:limits').click();
    await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('just data'));
    await ui.btn('user/42').click();
    await page.waitForFunction(() => document.querySelector('textarea')?.value === 'plain text value');
    await ui.btn('blob').click();
    await page.getByText('5 B of binary').waitFor();

    await goTo(ui, 'Storage', 'D1 databases');
    await ui.btn('shop', true).click();
    await ui.btn('customers', true).click();
    await page.getByText('ben@example.com').waitFor();
    await ui.shot('32-d1');
    await page.getByRole('tab', { name: 'SQL console' }).click();
    const sql = page.getByRole('textbox', { name: 'SQL', exact: true });
    await sql.fill('DELETE FROM customers WHERE id = 1');
    await page.keyboard.press('Control+Enter');
    await ui.dialog().getByRole('button', { name: 'Cancel' }).click();
    assert.ok(!mock.log.some((r) => r.body?.sql?.startsWith('DELETE')), 'cancelling must not run the statement');
    await ui.btn('Run', true).click();
    await ui.dialog().getByRole('button', { name: 'Run statement' }).click();
    await page.getByText('1 changed').waitFor();
    await sql.fill('SELECT FROM customers');
    await ui.btn('Run', true).click();
    await page.getByText('syntax error').waitFor();
    rmSync(local, { recursive: true, force: true });
    return ui;
  },

  async account(open) {
    const ui = await open();
    const { page } = ui;
    await goTo(ui, 'Zero Trust', 'Tunnels');
    await page.getByText('cmb01, sin02').waitFor();
    await ui.shot('40-tunnels');
    await goTo(ui, 'Account', 'Audit log');
    await page.getByRole('row').nth(1).waitFor();
    await ui.shot('42-audit');
    await goTo(ui, 'Account', 'API explorer');
    await page.getByLabel('Search endpoints').fill('get list queues');
    await page.locator('.endpoint', { hasText: '/accounts/{account_id}/queues' }).first().click();
    await ui.btn('Send request').click();
    await page.getByText('HTTP 200').waitFor();
    await ui.shot('43-explorer');
    // In a narrow window, the request takes the place of the list.
    if (await ui.btn('All endpoints').isVisible()) await ui.btn('All endpoints').click();
    await page.getByLabel('Search endpoints').fill('post purge_cache');
    await page.locator('.endpoint', { hasText: '/zones/{zone_id}/purge_cache' }).first().click();
    assert.ok(await ui.btn('Send request').isDisabled(), 'a domain has to be chosen first');
    await page.getByLabel('zone_id').selectOption({ label: 'example.net' });
    await page.getByLabel('JSON body').fill('{oops');
    await ui.btn('Send request').click();
    await page.getByText('not valid JSON').waitFor();
    await page.getByLabel('JSON body').fill('{"purge_everything":true}');
    await ui.btn('Send request').click();
    await ui.dialog().getByRole('button', { name: 'Cancel' }).click();
    assert.equal(ui.last('POST', '/purge_cache'), undefined);
    await ui.btn('Send request').click();
    await ui.dialog().getByRole('button', { name: 'Send request' }).click();
    await page.getByText('HTTP 200').waitFor();
    assert.deepEqual(ui.last('POST', '/purge_cache').body, { purge_everything: true });
    await page.getByLabel('Account').first().selectOption({ label: 'Second Account' });
    await page.getByText('No domains yet').waitFor();
    await ui.shot('44-second-account');
    // The smallest window that Windows lets the user choose.
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(940, 600));
    await page.getByLabel('Account').first().selectOption({ label: 'Acme Test Lab' });
    await page.getByText('example.com').first().waitFor();
    await ui.shot('45-small-home');
    await ui.go(`/zones/${ui.mock.db.zones[0].id}/dns`);
    await page.getByText('203.0.113.10').waitFor();
    await ui.shot('46-small-dns');
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.main, .table-wrap')].map((e) => e.scrollWidth - e.clientWidth));
    assert.ok(overflow.every((px) => px <= 0), `nothing may be cut off at the smallest window size: ${overflow}`);
    return ui;
  },
};

const args = process.argv.slice(2);
const at = args.indexOf('--build');
const build = at < 0 ? {} : { build: args.splice(at, 2)[1] };
const names = args.length ? args : Object.keys(scenarios);
const started = Date.now();

async function run(name) {
  const opened = [], begun = Date.now(), took = () => `${((Date.now() - begun) / 1000).toFixed(1)}s`;
  const start = async (options) => {
    const ui = await open(opened, { ...build, ...options });
    // The real mouse pointer may be over the window. Clicks of the test do not go through the system.
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true));
    return ui;
  };
  try {
    const ui = await scenarios[name](start);
    assert.deepEqual(ui.problems, [], 'the page reported problems');
    await ui.close();
    return [name, null, took()];
  } catch (error) {
    await opened.at(-1)?.page.screenshot({ path: join(shots, `failed-${name}.jpg`), type: 'jpeg', quality: 80 }).catch(() => {});
    for (const each of opened) await each.close().catch(() => {});
    return [name, error, took()];
  }
}
// Three windows at a time: each has its own graphics process and takes a lot of memory.
const waiting = [...names], results = [];
await Promise.all([1, 2, 3].map(async () => { for (let name; (name = waiting.shift());) results.push(await run(name)); }));
for (const [name, error, time] of results) console.log(error ? `FAIL ${name} (${time})\n${error.stack}\n` : `ok   ${name} (${time})`);
console.log(`${results.filter(([, e]) => !e).length}/${results.length} scenarios passed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(results.some(([, e]) => e) ? 1 : 0);
