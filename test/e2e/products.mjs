// Scenarios for the products that data/resources.ts describes. All of them share one component,
// so each scenario picks the products that use a different part of it.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROLES } from '../mock/seeds.mjs';
import { count, goTo, inRow, item, only, part, press, row } from './steps.mjs';

/** Create, edit, switch, action, delete, export, and lists that belong to an item. */
export async function products(open) {
  const ui = await open();
  const { page } = ui;
  await goTo(ui, 'Compute', 'Queues');
  await ui.btn('Add queue').click();
  await press(ui, 'Add');
  await ui.dialog().getByText('Name is required.').waitFor();
  assert.equal(ui.last('POST', '/queues'), undefined, 'an incomplete form must not be sent');
  await ui.input('Name').fill('  orders-new ');
  await press(ui, 'Add');
  await ui.toast('Queue added');
  assert.deepEqual(ui.last('POST', '/queues').body, { queue_name: 'orders-new' });
  await row(ui, 'orders-new').waitFor();

  const emails = item(ui, 'queues', 'queue_name', 'emails');
  await ui.btn('Edit emails').click();
  await ui.input('Keep messages for').fill('two days');
  await press(ui, 'Save');
  await ui.dialog().getByText('must be a number').waitFor();
  await ui.input('Keep messages for').fill('172800');
  await press(ui, 'Save');
  await ui.toast('Changes saved');
  assert.ok(ui.last('PATCH', '/queues/').path.endsWith(`/queues/${emails.queue_id}`));
  assert.deepEqual(ui.last('PATCH', '/queues/').body, { settings: { ...emails.settings, message_retention_period: 172_800 } });
  await row(ui, 'emails').getByText('2 days').waitFor();

  // Nested settings are replaced as a whole, so a change made elsewhere in the meantime stops the save.
  await ui.btn('Edit emails').click();
  await ui.input('Keep messages for').fill('3600');
  ui.mock.db.products.get('queues').find((q) => q.queue_name === 'emails').settings.message_retention_period = 86_400;
  await press(ui, 'Save');
  await ui.dialog().getByText('was changed elsewhere after you opened it').waitFor();
  await press(ui, 'Cancel');
  await row(ui, 'emails').getByText('1 day').waitFor();

  const invoices = item(ui, 'queues', 'queue_name', 'invoices');
  await page.getByRole('switch', { name: 'Delivering: invoices', checked: false }).click();
  await ui.toast('invoices is on');
  assert.deepEqual(ui.last('PATCH', '/queues/').body, { settings: { ...invoices.settings, delivery_paused: false } });
  await page.getByRole('switch', { name: 'Delivering: invoices', checked: true }).waitFor();

  await inRow(ui, 'emails', 'Send a message').click();
  await ui.input('Message').fill('hello\nthere');
  await press(ui, 'Send');
  await ui.toast('Message sent');
  assert.ok(ui.last('POST', '/messages').path.endsWith(`/queues/${emails.queue_id}/messages`));
  assert.deepEqual(ui.last('POST', '/messages').body, { content_type: 'text', body: 'hello\nthere' });

  await inRow(ui, 'emails', 'Delete all messages').click();
  await press(ui, 'Cancel');
  assert.equal(ui.last('POST', '/purge'), undefined, 'cancelling must not empty the queue');
  await inRow(ui, 'emails', 'Delete all messages').click();
  await press(ui, 'Delete all messages');
  await ui.toast('Queue emptied');
  assert.deepEqual(ui.last('POST', '/purge').body, { delete_messages_permanently: true });

  const dead = item(ui, 'queues', 'queue_name', 'dead-letters');
  await ui.btn('Delete dead-letters').click();
  const finish = ui.dialog().getByRole('button', { name: 'Delete queue' });
  await page.getByLabel('Type dead-letters to confirm').fill('dead-letter');
  assert.ok(await finish.isDisabled(), 'deleting needs the exact name');
  await page.getByLabel('Type dead-letters to confirm').fill('dead-letters');
  await ui.shot('50-product-delete');
  await finish.click();
  await ui.toast('Queue deleted');
  assert.ok(ui.last('DELETE', '').path.endsWith(`/queues/${dead.queue_id}`));
  await row(ui, 'dead-letters').waitFor({ state: 'detached' });

  // The export holds what is shown, and nothing that a spreadsheet would run.
  ui.mock.db.products.get('queues').push({ ...dead, queue_id: 'x1', queue_name: '=cmd|calc, "x"' });
  await ui.btn('Refresh').click();
  await row(ui, '=cmd').waitFor();
  const local = mkdtempSync(join(tmpdir(), 'slopflare-csv-'));
  await ui.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async (_window, options) => { globalThis.suggested = options.defaultPath; return { canceled: false, filePath }; }; }, join(local, 'queues.csv'));
  await page.getByRole('searchbox', { name: 'Filter queues' }).fill('x1');
  await row(ui, 'emails').waitFor({ state: 'detached' });
  await ui.btn('Export CSV').click();
  await ui.toast('Saved to');
  const csv = readFileSync(join(local, 'queues.csv'), 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  assert.deepEqual([csv[0], csv.length], ['Name,Producers,Consumers,Keeps messages,Created', 2], 'only the filtered rows');
  assert.ok(csv[1].startsWith('"\'=cmd|calc, ""x""",0,0,345600,'), csv[1]);
  assert.ok((await ui.app.evaluate(() => globalThis.suggested)).endsWith('queues.csv'));
  rmSync(local, { recursive: true, force: true });
  await page.getByRole('searchbox', { name: 'Filter queues' }).fill('zzz');
  await page.getByText('Nothing matches').waitFor();

  await goTo(ui, 'Compute', 'Workflows');
  await inRow(ui, 'order-fulfilment', 'Start a run').click();
  await ui.input('Parameters as JSON').fill('{"order": 42');
  await press(ui, 'Start');
  await ui.dialog().getByText('is not valid JSON').waitFor();
  await ui.input('Parameters as JSON').fill('{"order": 42}');
  await press(ui, 'Start');
  await ui.toast('Run started');
  assert.ok(ui.last('POST', '/instances').path.endsWith('/workflows/order-fulfilment/instances'));
  assert.deepEqual(ui.last('POST', '/instances').body, { params: { order: 42 } }, 'the code gets an object, not text');
  await ui.btn('order-fulfilment', true).click();
  await page.getByRole('heading', { name: 'order-fulfilment' }).waitFor();
  await row(ui, 'Running').waitFor();
  const running = item(ui, 'workflows/order-fulfilment/instances', 'status', 'running');
  assert.equal(await row(ui, 'Complete').first().getByRole('button', { name: 'Pause' }).count(), 0, 'a finished run cannot be paused');
  await inRow(ui, 'Running', 'Pause').click();
  await ui.toast('Pausing the run');
  assert.ok(ui.last('PATCH', '/instances/').path.endsWith(`/workflows/order-fulfilment/instances/${running.id}/status`));
  assert.deepEqual(ui.last('PATCH', '/instances/').body, { status: 'pause' });
  await ui.shot('51-product-child');

  // A field that is chosen from another list, and a body that needs more than the form.
  await goTo(ui, 'Compute', 'Custom domains');
  await ui.btn('Add domain').click();
  await ui.dialog().getByLabel(/^Domain/).selectOption({ label: 'example.net' });
  await ui.input('Hostname').fill('new.example.net');
  await ui.dialog().getByLabel(/^Worker/).selectOption('api-gateway');
  await press(ui, 'Add');
  await ui.toast('Domain added');
  assert.deepEqual(ui.last('PUT', '/workers/domains').body, { enabled: true, previews_enabled: false, zone_id: ui.mock.db.zones[1].id, hostname: 'new.example.net', service: 'api-gateway', zone_name: 'example.net' });
  return ui;
}

/** Endpoints that replace the whole item, one-time secrets, "Edit as JSON", and a refusal. */
export async function security(open) {
  const ui = await open();
  const { page } = ui;
  await goTo(ui, 'Zero Trust', 'Access');

  // Everything that the form does not show has to survive an edit.
  const name = 'Staging environment for the new checkout and payments flow';
  await ui.btn(`Edit ${name}`).click();
  const app = item(ui, 'access/apps', 'name', name);
  await ui.dialog().getByRole('checkbox', { name: 'Everyone at Acme', checked: true }).waitFor();
  await ui.input('Name').fill('Staging');
  await press(ui, 'Save');
  await ui.toast('Changes saved');
  assert.ok(ui.last('PUT', '/access/apps/').path.endsWith(`/access/apps/${app.id}`));
  assert.deepEqual(ui.last('PUT', '/access/apps/').body, {
    ...only(app, 'allowed_idps', 'destinations', 'domain', 'self_hosted_domains', 'type', 'app_launcher_visible', 'auto_redirect_to_identity', 'cors_headers', 'custom_deny_message', 'enable_binding_cookie', 'http_only_cookie_attribute', 'session_duration', 'tags'),
    name: 'Staging',
  }, 'the policies were not changed, so they are not sent');
  await page.locator('dialog').waitFor({ state: 'detached' });

  // Order counts for policies. An emptied list is sent as empty, because Cloudflare keeps what is not mentioned.
  await ui.btn('Edit Admin panel').click();
  const [staff, contractors] = item(ui, 'access/apps', 'name', 'Admin panel').policies;
  await ui.btn(`Move ${contractors.name} up`).click();
  await press(ui, 'Save');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(ui.last('PUT', '/access/apps/').body.policies, [{ id: contractors.id, precedence: 1 }, { id: staff.id, precedence: 2 }]);
  await ui.btn('Edit Internal wiki').click();
  await ui.dialog().getByRole('checkbox', { name: 'Everyone at Acme' }).uncheck();
  await press(ui, 'Save');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(ui.last('PUT', '/access/apps/').body.policies, []);

  // A new address keeps the paths that stay public, and policies that only this application has.
  await ui.btn('Edit Old intranet').click();
  const { destinations: [place] } = item(ui, 'access/apps', 'name', 'Old intranet');
  await ui.input('Address').fill('intranet.example.net');
  await press(ui, 'Save');
  await page.locator('dialog').waitFor({ state: 'detached' });
  const moved = ui.last('PUT', '/access/apps/').body;
  assert.deepEqual([moved.domain, moved.destinations, 'policies' in moved, 'self_hosted_domains' in moved], ['intranet.example.net', [{ ...place, uri: 'intranet.example.net' }], false, false]);
  assert.equal(await ui.btn('Edit Time sheets').count(), 0, 'an update would drop the secret for provisioning');

  await part(ui, 'Policies');
  await ui.btn('Edit Deployment scripts').click();
  const policy = item(ui, 'access/policies', 'name', 'Deployment scripts');
  await ui.dialog().getByText('more detailed than this form can show').waitFor();
  await ui.shot('52-product-edit');
  await ui.input('Name').fill('Robots');
  await press(ui, 'Save');
  await row(ui, 'Robots').waitFor();
  assert.deepEqual(ui.last('PUT', '/access/policies/').body, { ...only(policy, 'decision', 'exclude', 'include', 'require', 'session_duration'), name: 'Robots' });

  // The secret is shown once, and is gone when the dialog is closed.
  await part(ui, 'Service tokens');
  await ui.btn('Add service token').click();
  await ui.input('Name').fill('Release script');
  await press(ui, 'Add');
  await ui.dialog().getByText('made-up-client_secret-value').waitFor();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Escape');
  assert.ok(await ui.dialog().getByText('made-up-client_secret-value').isVisible(), 'Escape must not close the only view of a secret');
  assert.deepEqual(ui.last('POST', '/access/service_tokens').body, { name: 'Release script', duration: '8760h' });
  await ui.shot('53-product-secret');
  await ui.app.evaluate(({ clipboard }) => {
    clipboard.writeText = async (text) => { globalThis.copied = [text, false]; };
    clipboard.write = async ([item]) => { globalThis.copied = [await (await item.getType('text/plain')).text(), item.types.some((type) => type.includes('ExcludeClipboardContentFromMonitorProcessing'))]; };
  });
  await ui.btn('Copy CF-Access-Client-Secret').click();
  await ui.toast('Copied');
  assert.deepEqual(await ui.app.evaluate(() => globalThis.copied), ['made-up-client_secret-value', true], 'a secret must stay out of the clipboard history');
  await press(ui, 'I have saved it');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.ok(!(await page.evaluate(() => document.documentElement.outerHTML + location.href + JSON.stringify({ ...localStorage, ...sessionStorage }))).includes('made-up-client_secret'), 'the secret must be gone');
  await inRow(ui, 'Deployment pipeline', 'Create a new secret').click();
  await press(ui, 'Create a new secret');
  await ui.dialog().getByText('made-up-new-client_secret').waitFor();
  await press(ui, 'I have saved it');
  await ui.btn('Revoke Never used').click();
  await page.getByLabel('Type Never used to confirm').fill('Never used');
  await press(ui, 'Revoke service token');
  await ui.toast('Service token revoked');

  await goTo(ui, 'Zero Trust', 'Gateway');
  // A policy without a condition blocks everything, so it needs a second look.
  await ui.btn('Add policy').click();
  await ui.input('Name').fill('Everything');
  await ui.dialog().getByLabel('Applies to').selectOption({ label: 'Network connections' });
  assert.equal(await ui.dialog().getByLabel('Action').getByRole('option', { name: 'Restrict YouTube' }).count(), 0, 'only actions for this kind of traffic');
  await ui.dialog().getByRole('switch', { name: 'Turn on right away' }).click();
  await press(ui, 'Add');
  await ui.dialog().getByText('it blocks all network connections of every device').waitFor();
  await press(ui, 'Cancel');
  assert.equal(ui.last('POST', '/gateway/rules'), undefined, 'cancelling the question must not add the policy');
  await press(ui, 'Cancel');
  const safe = page.getByRole('switch', { name: 'On: Safe search on guest Wi-Fi' });
  await safe.waitFor();
  const kept = (r) => only(r, 'action', 'description', 'device_posture', 'enabled', 'expiration', 'filters', 'identity', 'name', 'precedence', 'rule_settings', 'schedule', 'traffic');
  const rule = item(ui, 'gateway/rules', 'name', 'Safe search on guest Wi-Fi');
  await safe.click();
  await ui.toast('Safe search on guest Wi-Fi is on');
  assert.deepEqual(ui.last('PUT', '/gateway/rules/').body, { ...kept(rule), enabled: true });
  await safe.click();
  await ui.dialog().getByText('Traffic is no longer filtered by this policy.').waitFor();
  await press(ui, 'Turn off policy');
  await ui.toast('Safe search on guest Wi-Fi is off');
  assert.equal(ui.last('PUT', '/gateway/rules/').body.enabled, false);

  // "Edit as JSON" starts from the exact request, and sends exactly what was written.
  const ssh = item(ui, 'gateway/rules', 'name', 'No SSH to production');
  await ui.btn('Edit No SSH to production').click();
  await ui.input('Description').fill('Ask the platform team');
  await press(ui, 'Edit as JSON');
  const json = ui.input('Request body');
  const draft = JSON.parse(await json.inputValue());
  assert.deepEqual(draft, { ...kept(ssh), description: 'Ask the platform team' });
  await json.fill('{"name": ');
  await press(ui, 'Save');
  await ui.dialog().getByText('This is not valid JSON').waitFor();
  const written = { ...draft, rule_settings: { notification_settings: { enabled: true } } };
  await json.fill(JSON.stringify(written));
  await ui.shot('54-product-json');
  await press(ui, 'Save');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(ui.last('PUT', '/gateway/rules/').body, written);

  await part(ui, 'Lists');
  await ui.btn('Blocked sites', true).click();
  await ui.btn('Add entry').click();
  await ui.input('Entries').fill('one.example.net\n two.example.net\none.example.net\n');
  await press(ui, 'Add');
  await row(ui, 'two.example.net').waitFor();
  const list = item(ui, 'gateway/lists', 'name', 'Blocked sites');
  assert.ok(ui.last('PATCH', '/gateway/lists/').path.endsWith(`/gateway/lists/${list.id}`));
  assert.deepEqual(ui.last('PATCH', '/gateway/lists/').body, { append: [{ value: 'one.example.net' }, { value: 'two.example.net' }] });
  await ui.btn('Delete bad.example.net').click();
  await press(ui, 'Delete entry');
  await row(ui, 'bad.example.net').waitFor({ state: 'detached' });
  assert.deepEqual(ui.last('PATCH', '/gateway/lists/').body, { remove: ['bad.example.net'] });

  await goTo(ui, 'Storage', 'Secrets store');
  await ui.btn('payments', true).click();
  await ui.btn('Add secret').click();
  await ui.input('Name').fill('SIGNING_KEY');
  await ui.input('Value').fill(' s3cret ');
  await ui.dialog().getByRole('checkbox', { name: 'AI Gateway' }).check();
  await press(ui, 'Add');
  await ui.toast('Secret added');
  assert.deepEqual(ui.last('POST', '/secrets').body, [{ name: 'SIGNING_KEY', value: ' s3cret ', scopes: ['workers', 'ai_gateway'] }]);
  await page.locator('dialog').waitFor({ state: 'detached' });

  // Zone products are asked for at the domain, not at the account.
  const zone = ui.mock.db.zones[0].id;
  await ui.go(`/zones/${zone}/balancing/health`);
  await page.getByRole('switch', { name: 'On: Old API' }).click();
  await ui.toast('Old API is on');
  assert.ok(ui.last('PATCH', '/healthchecks/').path.startsWith(`/zones/${zone}/healthchecks/`));
  assert.deepEqual(ui.last('PATCH', '/healthchecks/').body, { suspended: false });

  await goTo(ui, 'Account', 'Members');
  // This member has a right that the app does not understand, so nothing can be changed.
  await ui.btn('lee@example.org', true).click();
  await page.getByText('does not understand every right here').waitFor();
  assert.equal(await ui.btn('Change rights').count(), 0);
  await ui.btn('Members', true).last().click();
  await ui.btn('noor@example.com', true).click();
  await ui.btn('Change rights').click();
  await ui.dialog().getByRole('checkbox', { name: /^Billing/ }).check();
  await ui.dialog().getByRole('checkbox', { name: /^Analytics/ }).uncheck();
  await press(ui, 'Save');
  await ui.dialog().getByText('Billing, DNS and Workers Platform Admin in the whole account').waitFor();
  await press(ui, 'Save rights');
  await ui.toast('Rights saved');
  const roles = Object.fromEntries(ROLES.map((r) => [r.name, r.id]));
  const [noor] = ui.last('PUT', '/members/').body.policies;
  assert.deepEqual(Object.keys(ui.last('PUT', '/members/').body), ['policies'], 'roles alone would count for the whole account');
  assert.deepEqual(noor.permission_groups, [roles.DNS, roles['Workers Platform Admin'], roles.Billing].map((id) => ({ id })));

  await goTo(ui, 'Account', 'Notifications');
  await ui.btn('Add notification').click();
  await ui.input('Name').fill('Attack');
  await ui.dialog().getByLabel('Tell me about').selectOption({ label: 'HTTP DDoS attack alert' });
  await ui.input('Send email to').fill('ops@example.com, security@example.com');
  await press(ui, 'Add');
  await ui.toast('Notification added');
  assert.deepEqual(ui.last('POST', '/alerting/v3/policies').body, { enabled: true, mechanisms: { email: [{ id: 'ops@example.com' }, { id: 'security@example.com' }] }, name: 'Attack', alert_type: 'dos_attack_l7' });

  // A permission that the token lacks.
  await goTo(ui, 'Account', 'Logpush');
  await page.getByText('Your API token cannot access this').waitFor();
  await page.getByRole('alert').getByText('Logs', { exact: true }).waitFor();
  assert.equal(await ui.btn('Export CSV').count(), 0);
  await ui.shot('55-product-refused');
  const asked = count(ui, 'GET', '/logpush/jobs');
  await ui.btn('Try again').click();
  for (let i = 0; i < 30 && count(ui, 'GET', '/logpush/jobs') === asked; i++) await page.waitForTimeout(100);
  assert.equal(count(ui, 'GET', '/logpush/jobs'), asked + 1, 'trying again asks once');

  // The key of the storage is part of the address of a job, and shows up nowhere.
  ui.mock.db.logpush = true;
  await ui.btn('Try again').click();
  await row(ui, 'requests-to-r2').getByText('r2://logs/http').waitFor();
  await ui.btn('requests-to-r2', true).click();
  await page.getByRole('heading', { name: 'What is sent' }).waitFor();
  await page.getByText('r2://logs/http/{DATE}').waitFor();
  assert.ok(!(await page.content()).includes('made-up-storage-key'), 'neither the list nor the page of the job shows the key');
  await ui.btn('Logpush', true).last().click();
  const local = mkdtempSync(join(tmpdir(), 'slopflare-csv-'));
  await ui.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, join(local, 'logpush.csv'));
  await ui.btn('Export CSV').click();
  await ui.toast('Saved to');
  const csv = readFileSync(join(local, 'logpush.csv'), 'utf8');
  rmSync(local, { recursive: true, force: true });
  assert.ok(csv.includes('r2://logs/http') && !csv.includes('made-up-storage-key'), 'the export has no key');
  return ui;
}
