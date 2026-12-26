// Tunnels with their live logs and settings, private networks, Turnstile, lists of rules, insights, scans, Mesh nodes and reported mail.
import assert from 'node:assert/strict';
import { goTo, inRow, only, part, press, row } from './steps.mjs';

const closed = (ui) => ui.page.waitForFunction(() => !document.querySelector('dialog[open]'));
const tab = (ui, name) => ui.page.getByRole('tab', { name, exact: true }).click();
const until = async (what, check) => { for (const end = Date.now() + 6000; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await check()) return; throw new Error(`Waited too long for ${what}`); };

/** Every message at the edge is closed again, so that the next one with the same words is a new one. */
async function said(ui, text) {
  await ui.page.locator('.toast', { hasText: text }).first().waitFor();
  await ui.page.waitForFunction((t) => {
    const left = [...document.querySelectorAll('.toast')];
    for (const toast of left) toast.querySelector('button')?.click();
    return !left.some((e) => e.textContent.includes(t));
  }, text);
}

async function tunnel(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Zero Trust', 'Tunnels');
  await page.getByRole('main').getByRole('button', { name: 'home-server', exact: true }).click();
  await page.getByText('Requests that failed').waitFor();
  await page.getByText('502: The service could not be reached').waitFor();
  await page.getByText('Private connections').waitFor();
  await ui.shot('tunnel-overview');

  // One session for each computer, opened with a short access of its own and without the token of the account.
  await tab(ui, 'Live logs');
  await page.getByText('Registered tunnel connection').first().waitFor();
  assert.deepEqual(db.logAsked.map((a) => [a.type, a.filters.level, a.filters.sampling]), Array(2).fill(['start_streaming', 'info', 1]));
  assert.equal(new Set(db.logAsked.map((a) => a.connector)).size, 2);
  assert.ok(db.logOpened.every((o) => !o.headers.authorization && !o.headers.cookie && !o.headers.origin), 'the token of the account must not be sent to the server of the logs');
  await page.getByText('Request failed').first().click();
  await page.getByText('Nothing answers at this address').waitFor();
  await ui.shot('tunnel-logs');
  await page.getByLabel('Level').selectOption('debug');
  await ui.dialog().getByText('with cookies and sign-in data').waitFor();
  await press(ui, 'Show everything');
  await page.getByText('GET https://photos.example.com/albums/2026').first().waitFor();
  assert.equal(db.logAsked.at(-1).filters.level, 'debug');
  await page.getByLabel('Computer').selectOption({ index: 1 });
  await page.getByLabel('About', { exact: true }).selectOption('tcp');
  await until('the choice', () => db.logAsked.at(-1).filters.events.join() === 'tcp');
  await page.getByPlaceholder('Filter entries').fill('nothing like this');
  await page.getByText('No entry matches your filter').waitFor();
  const secrets = [...db.logAccess.keys()];
  assert.ok(secrets.length > 4);
  const seen = await page.evaluate(() => document.documentElement.outerHTML + location.href + JSON.stringify({ ...localStorage, ...sessionStorage }));
  assert.ok(secrets.every((s) => !seen.includes(s)), 'the short access stays in the main process');
  // Somebody else is reading.
  db.security = { log: 'busy' };
  await page.getByPlaceholder('Filter entries').fill('');
  await ui.btn('Stop', true).click();
  await ui.btn('Start', true).click();
  await page.getByText('Somebody else is reading the log').waitFor();
  db.security = { log: 'refused' };
  await ui.btn('Start', true).click();
  await page.getByText('Cloudflare Tunnel Edit').waitFor();
  db.security = undefined;

  // The settings of one hostname are a part of a configuration that is replaced as a whole.
  await tab(ui, 'Public hostnames');
  const id = db.tunnels[0].id, before = structuredClone(db.network.configs[id]);
  await ui.btn('Settings of nas.example.com').click();
  await ui.dialog().getByLabel('Name in the certificate').fill('https://nas.internal');
  await press(ui, 'Save settings');
  await ui.dialog().getByText('without https://').waitFor();
  await ui.dialog().getByLabel('Name in the certificate').fill('nas.internal');
  await ui.dialog().getByLabel('Skip certificate check').selectOption('off');
  await ui.dialog().getByLabel('Wait for encryption, in seconds').fill('20');
  await ui.shot('tunnel-certificate');
  await ui.dialog().getByRole('button', { name: 'Access', exact: true }).click();
  await ui.dialog().getByText('Applications whose sign-in counts').waitFor();
  await ui.shot('tunnel-access');
  await press(ui, 'Save settings');
  await said(ui, 'Settings saved');
  const expected = structuredClone(before);
  Object.assign(expected.ingress[1].originRequest, { originServerName: 'nas.internal', noTLSVerify: false, tlsTimeout: 20 });
  assert.deepEqual(ui.last('PUT', '/configurations').body, { config: expected }, 'every other rule, unknown property and the last rule stay');
  await closed(ui);
  // Somebody else changes the tunnel while the window is open.
  await page.waitForFunction(() => !document.querySelector('.stale'));
  await ui.btn('Settings of photos.example.com').click();
  await ui.dialog().getByLabel('Host header').fill('photos.lan');
  db.network.versions[id]++;
  const writes = mock.log.filter((r) => r.method === 'PUT').length;
  await press(ui, 'Save settings');
  await ui.dialog().getByText('Somebody changed this tunnel after you opened this window').waitFor();
  assert.equal(mock.log.filter((r) => r.method === 'PUT').length, writes, 'nothing is saved over a change of somebody else');
  await press(ui, 'Cancel');
  await closed(ui);
  await tab(ui, 'Settings');
  await ui.btn('Change settings').click();
  await ui.dialog().getByRole('button', { name: 'Connection', exact: true }).click();
  await ui.dialog().getByLabel('Unused connections to keep').fill('');
  await press(ui, 'Save settings');
  await said(ui, 'Settings saved');
  assert.deepEqual(ui.last('PUT', '/configurations').body.config, { ...expected, originRequest: {} });
  await closed(ui);
}

async function networks(ui) {
  const { page, mock } = ui, { db } = mock, id = db.tunnels[0].id;
  await tab(ui, 'Private networks');
  await page.getByText('Why connections ended').waitFor();
  await ui.shot('tunnel-networks');
  await ui.btn('Add network').click();
  await ui.dialog().getByLabel('Network', { exact: true }).fill('172.16.4.1/22');
  await press(ui, 'Add');
  await ui.dialog().getByText('Enter 172.16.4.0/22').waitFor();
  await ui.dialog().getByLabel('Network', { exact: true }).fill('172.16.4.0/22');
  await press(ui, 'Add');
  await said(ui, 'Network added');
  assert.deepEqual(ui.last('POST', '/teamnet/routes').body, { tunnel_id: id, network: '172.16.4.0/22' });
  await row(ui, '172.16.4.0/22').waitFor();
  await goTo(ui, 'Zero Trust', 'Private networks');
  const find = async (text, answer) => { await page.getByLabel('Address or name').fill(text); await ui.btn('Find', true).click(); await page.locator('.tn-answer', { hasText: answer }).waitFor(); };
  await find('172.16.5.9', 'goes through home-server, because of the network 172.16.4.0/22 in the virtual network default');
  await ui.shot('networks-find');
  await find('https://docs.wiki.internal.example.com/start', 'the hostname route wiki.internal.example.com and its subdomains');
  await find('192.0.2.1', 'is behind no tunnel');
  await part(ui, 'Settings');
  await page.getByRole('switch', { name: 'Devices reach each other' }).click();
  await press(ui, 'Turn on');
  await said(ui, 'Changes saved');
  assert.deepEqual(ui.last('PATCH', '/connectivity_settings').body, { offramp_warp_enabled: true });
}

async function turnstile(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Security', 'Turnstile');
  await page.getByText('Checked by your server').waitFor();
  await ui.shot('turnstile');
  await ui.btn('Add widget').click();
  await ui.input(/^Name/).fill('Feedback');
  await ui.input('Hostnames').fill('https://example.com');
  await press(ui, 'Add');
  await ui.dialog().getByText('Enter only the hostname').waitFor();
  await ui.input('Hostnames').fill('example.com');
  await ui.dialog().getByLabel('Spare them other challenges afterwards').selectOption('managed');
  await press(ui, 'Add');
  await ui.dialog().getByText('Copy this now').waitFor();
  assert.deepEqual(ui.last('POST', '/challenges/widgets').body, { name: 'Feedback', domains: ['example.com'], mode: 'managed', clearance_level: 'managed' });
  await press(ui, 'I have saved it');
  await page.getByRole('main').getByRole('button', { name: 'Sign-up form', exact: true }).click();
  await page.getByTitle('Show only: Netherlands').click();
  await ui.btn('Remove the filter: Country is Netherlands').waitFor();
  await until('the figures with the filter', () => { const asked = mock.log.findLast((r) => r.body?.query?.includes('query TurnstileLists'))?.body; return asked?.variables.f0 === 'NL' && asked.query.includes('countryCode: $f0'); });
  assert.equal(mock.log.some((r) => r.body?.query?.includes('TurnstileAddresses')), false, 'addresses are loaded only when somebody asks for them');
  await ui.btn('Show addresses').click();
  await page.getByText('198.51.100.140').waitFor();
  await ui.shot('turnstile-widget');
  await tab(ui, 'Add to your site');
  await page.getByLabel('Colours').selectOption('dark');
  await page.getByText('data-theme="dark"').waitFor();
  await ui.shot('turnstile-code');
  await ui.btn('Copy secret key').click();
  await said(ui, 'Secret key copied');
  await tab(ui, 'Settings');
  const sitekey = new URL(page.url()).hash.split('/')[3], widget = structuredClone(db.products.get('challenges/widgets').find((w) => w.sitekey === sitekey));
  await ui.btn('Change the hostnames').click();
  await ui.input('Hostnames').fill('example.com\nshop.example.com');
  await press(ui, 'Save');
  await said(ui, 'Widget saved');
  const KEEP = ['bot_fight_mode', 'clearance_level', 'domains', 'ephemeral_id', 'mode', 'name', 'offlabel'];
  assert.deepEqual(ui.last('PUT', '/challenges/widgets').body, { ...only(widget, ...KEEP), domains: ['example.com', 'shop.example.com'] });
  await closed(ui);
  await ui.shot('turnstile-settings');
}

async function lists(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Security', 'IP rules and lists');
  await part(ui, 'Lists');
  await page.getByRole('main').getByRole('button', { name: 'office_addresses', exact: true }).click();
  await page.getByText('Head office').waitFor();
  await ui.btn('Add many').click();
  await ui.input('Entries').fill('192.0.2.14,Moved\n10.1.0.1/16\n198.18.0.0/24,"Lab, second floor"');
  await ui.dialog().getByText('Write 10.1.0.0/16').waitFor();
  await ui.shot('list-many');
  await ui.input('Entries').fill('192.0.2.14,Moved\n10.1.0.0/16\n198.18.0.0/24,"Lab, second floor"');
  await ui.dialog().getByText('3 addresses, 1 of them is in the list already').waitFor();
  await press(ui, 'Add to the list');
  // One of them gets another comment, so that is asked first.
  await ui.dialog().getByText('Change 1 entry that is in the list already?').waitFor();
  assert.equal(ui.last('POST', '/items'), undefined, 'nothing is sent before the answer');
  await press(ui, 'Add and change');
  await said(ui, 'The entries are in the list');
  assert.deepEqual(ui.last('POST', '/items').body, [{ ip: '192.0.2.14', comment: 'Moved' }, { ip: '10.1.0.0/16' }, { ip: '198.18.0.0/24', comment: 'Lab, second floor' }]);
  await row(ui, 'Lab, second floor').waitFor();
  await closed(ui);
  // A long list takes a while to read. Whoever closes the window in that time sends nothing.
  const sent = mock.log.filter((r) => r.method === 'POST').length;
  await ui.btn('Add many').click();
  await ui.input('Entries').fill('203.0.113.77');
  let read = () => {};
  db.hold = (method, path) => (method === 'GET' && path.endsWith('/items') ? new Promise((go) => { read = go; }) : undefined);
  await press(ui, 'Add to the list');
  await ui.dialog().getByText('Reading what is in the list now').waitFor();
  await press(ui, 'Cancel');
  await closed(ui);
  db.hold = undefined;
  read();
  await page.waitForTimeout(400);
  assert.deepEqual([mock.log.filter((r) => r.method === 'POST').length, await page.locator('dialog[open]').count()], [sent, 0], 'a closed window sends nothing and asks nothing');
  // Another address is a new entry, and the old one goes afterwards.
  const old = db.listEntries.get(db.products.get('rules/lists')[0].id).find((e) => e.ip === '10.1.0.0/16');
  await ui.btn('Edit 10.1.0.0/16').click();
  await ui.input('IP address or range').fill('10.2.0.0/16');
  await press(ui, 'Save');
  await said(ui, 'Entry saved');
  assert.deepEqual([ui.last('POST', '/items').body, ui.last('DELETE', '/items').body], [[{ ip: '10.2.0.0/16' }], { items: [{ id: old.id }] }]);
  assert.ok(mock.log.findLastIndex((r) => r.method === 'DELETE' && r.path.endsWith('/items')) > mock.log.findLastIndex((r) => r.method === 'POST' && r.path.endsWith('/items')));
  await closed(ui);
  await row(ui, '10.2.0.0/16').waitFor();
  db.security = { lists: 'failed' };
  await ui.btn('Delete 10.2.0.0/16').click();
  await press(ui, 'Delete entry');
  await said(ui, 'duplicate of an item');
  db.security = undefined;
  await ui.btn('Add many').click();
  await ui.input('Entries').fill('203.0.113.1');
  await ui.dialog().getByRole('button', { name: 'Replace the whole list' }).click();
  await press(ui, 'Replace the list');
  await ui.dialog().getByText('The list then has only the 1 entry from your text').waitFor();
  assert.ok(await ui.dialog().getByRole('button', { name: 'Replace list', exact: true }).isDisabled());
  await ui.dialog().getByRole('textbox').fill('office_addresses');
  await press(ui, 'Replace list');
  await said(ui, 'The list was replaced');
  assert.deepEqual(ui.last('PUT', '/items').body, [{ ip: '203.0.113.1' }]);
  await closed(ui);
  await page.getByRole('button', { name: 'Lists', exact: true }).first().click();
  await page.getByRole('main').getByRole('button', { name: 'marketing_redirects', exact: true }).click();
  await ui.btn('Add redirect').first().click();
  await ui.input('From').fill('example.com/spring');
  await ui.input('To', { exact: true }).fill('https://example.com/sale');
  await ui.dialog().getByRole('switch', { name: 'Keep the query string' }).click();
  await ui.dialog().getByText('https://example.com/sale?a=1').waitFor();
  await ui.shot('list-redirect');
  await press(ui, 'Add redirect');
  await said(ui, 'Entry added');
  assert.deepEqual(ui.last('POST', '/items').body, [{ redirect: { source_url: 'example.com/spring', target_url: 'https://example.com/sale', status_code: 301, preserve_query_string: true } }]);
  await closed(ui);
  await ui.shot('list-redirects');
}

async function insights(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Security', 'Insights');
  await page.getByRole('main').getByRole('button', { name: 'Exposed infrastructure', exact: true }).click();
  await ui.dialog().getByText('22, 3306, 9200').waitFor();
  await ui.dialog().getByText('Cloudflare found the problem').waitFor();
  await ui.shot('insight-details');
  await press(ui, 'Archive');
  await ui.input('Note').fill('A test server');
  await press(ui, 'Archive');
  await said(ui, 'Insight archived');
  const steps = mock.log.filter((r) => /insights\/[^/]+\/(dismiss|classification)$/.test(r.path)).map((r) => [r.method, r.path.split('/').at(-1), r.body]);
  assert.deepEqual(steps, [['PATCH', 'classification', { classification: 'accept_risk', rationale: 'A test server' }], ['PUT', 'dismiss', { dismiss: true }]]);
  await closed(ui);
  await page.getByLabel('Choose all').check();
  await ui.btn('Archive chosen').click();
  await ui.dialog().getByRole('radio', { name: /It is wrong/ }).check();
  await press(ui, 'Archive');
  await said(ui, '5 insights archived');
  await ui.btn('Archived', true).click();
  await inRow(ui, 'noor@example.com', /back into the list/).click();
  await said(ui, 'It is in the list again');
  await page.getByLabel('Domain', { exact: true }).selectOption({ label: 'example.com' });
  await until('the insights of one domain', () => ui.last('GET', '/security-center/insights/severity').path.startsWith('/zones/'));
  await ui.btn('Open', true).click();
  await ui.shot('insights');
}

async function scanner(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Security', 'URL Scanner');
  await page.getByRole('textbox', { name: 'Address', exact: true }).fill('https://parcel.example.org/');
  await page.getByText('More options').click();
  await page.getByLabel('Open it from').selectOption('DE');
  await page.getByRole('textbox', { name: /^More headers/ }).fill('Accept-Language de');
  await ui.btn('Scan', true).click();
  await page.getByText('Write each header as').waitFor();
  await page.getByRole('textbox', { name: /^More headers/ }).fill('Accept-Language: de');
  await ui.shot('scan-options');
  await ui.btn('Scan', true).click();
  await page.waitForFunction(() => /url-scanner\/./.test(location.hash));
  assert.deepEqual(ui.last('POST', '/urlscanner/v2/scan').body, { url: 'https://parcel.example.org/', visibility: 'Unlisted', screenshotsResolutions: ['desktop'], country: 'DE', customHeaders: { 'Accept-Language': 'de' } });
  await ui.go(`/url-scanner/${db.scans.at(-5).uuid}`);
  await ui.btn('Page source').click();
  await page.getByText('<h1>Acme').waitFor();
  await ui.btn(/^Cookies/).click();
  await page.getByText('_tracker_visitor').waitFor();
  assert.ok(!(await page.evaluate(() => document.documentElement.outerHTML)).includes('must-not-be-kept'));
  await ui.shot('scan-cookies');
}

async function mesh(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Zero Trust', 'Mesh nodes');
  await page.getByRole('main').getByRole('button', { name: 'office-server', exact: true }).click();
  await ui.btn(/^Let .* take over/).click();
  await press(ui, 'Take over');
  await said(ui, 'This server takes over now');
  assert.deepEqual(ui.last('PUT', '/failover').body, { client_id: db.mesh.hosts[db.mesh.nodes[0].id][1].id });
  await ui.shot('mesh-node');
  await tab(ui, 'Settings');
  await page.getByRole('switch', { name: 'Hide the addresses of devices' }).click();
  await press(ui, 'Show addresses');
  await said(ui, 'Changes saved');
  assert.deepEqual(ui.last('PUT', '/configurations').body, { ha_mode: 'local', nat_mode: false, config: { vips: [{ address: '10.20.0.2' }] } }, 'the addresses of the node stay');
  await ui.btn('Add name').click();
  await ui.input(/^Name/).fill('front desk');
  await press(ui, 'Add');
  await ui.dialog().getByText('Use one word').waitFor();
  await ui.input(/^Name/).fill('front-desk');
  await press(ui, 'Add');
  await said(ui, 'Name added');
  await inRow(ui, 'front-desk', 'Make it the main name').click();
  await press(ui, 'Make it the main name');
  await said(ui, 'Main name changed');
  assert.deepEqual(ui.last('PATCH', '/hostnames/').body, { canonical: true });
  await ui.shot('mesh-settings');
}

async function mail(ui) {
  const { page, mock } = ui, { db } = mock;
  await goTo(ui, 'Zero Trust', 'Email security');
  await page.getByText('Unwanted mail').waitFor();
  await ui.shot('mail-overview');
  await part(ui, 'Messages');
  await page.getByLabel('Also clean mail').check();
  await until('clean mail', () => mock.log.findLast((r) => r.path.endsWith('/email-security/investigate')).query.detections_only === 'false');
  await page.getByRole('button', { name: 'Minutes of Monday’s meeting', exact: true }).click();
  await press(ui, 'Show its way');
  await ui.dialog().getByText('status=sent').waitFor();
  await ui.shot('mail-message');
  await press(ui, 'Wrong verdict');
  await ui.dialog().getByRole('radio', { name: /^Malicious/ }).check();
  await press(ui, 'Report to Cloudflare');
  await said(ui, 'Reported to Cloudflare');
  const mail = db.emailSecurity.messages.find((m) => m.subject === 'Minutes of Monday’s meeting');
  assert.deepEqual(ui.last('POST', '/email-security/submissions').body, { type: 'missed_detection', messages: [{ message_id: mail.message_id, postfix_id: mail.postfix_id, recipient_emails: mail.to, expected_disposition: 'MALICIOUS' }] });
  await press(ui, 'Close');
  await part(ui, 'Reported');
  await page.getByText('The verdict stays').first().waitFor();
  await ui.shot('mail-reported');
}

export const steps = { tunnel, networks, turnstile, lists, insights, scanner, mesh, mail, inARow };

/** Changes two servers of a pool right after each other, while the list takes its time. The second form must not begin with what was there before the first. */
async function inARow(ui) {
  const { page, mock: { db } } = ui, path = 'load-balancing/pools';
  await ui.go(`/${path}`);
  const pools = () => [...db.products].find(([key]) => key.endsWith('/pools'))?.[1];
  await until('the pools', () => pools());
  const [pool] = pools(), [first, second] = pool.origins;
  await ui.go(`/${path}/${pool.id}`);
  db.hold = (method, at) => (method === 'GET' && at.endsWith('/pools') ? new Promise((go) => { setTimeout(go, 500); }) : undefined);
  for (const [server, weight] of [[first, '0.41'], [second, '0.91']]) {
    await ui.btn(`Edit ${server.name}`, true).click();
    await ui.dialog().getByLabel('Weight').fill(weight);
    await press(ui, 'Save server');
    await closed(ui);
  }
  db.hold = undefined;
  assert.deepEqual([first.name, second.name].map((name) => pool.origins.find((o) => o.name === name).weight), [0.41, 0.91]);
}

export async function tunnels(open) {
  const ui = await open();
  await ui.app.evaluate(({ clipboard }) => { clipboard.write = () => {}; clipboard.writeText = () => {}; });
  for (const step of Object.values(steps)) await step(ui);
  return ui;
}
