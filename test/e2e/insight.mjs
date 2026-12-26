// The Overview, Web Analytics, the audit log, notifications, registered domains, and the search for items of all products.
import assert from 'node:assert/strict';
import { count, goTo, part, press } from './steps.mjs';

const asked = (ui, name) => ui.mock.log.filter((r) => r.body?.query?.includes(`query ${name}`));
const closed = (ui) => ui.page.waitForFunction(() => !document.querySelector('dialog[open]'));

export async function insight(open) {
  const ui = await open(), { page, mock } = ui, com = mock.db.zones[0].id, net = mock.db.zones[1].id;
  /** What the list of the audit log was last asked for. */
  const entries = () => mock.log.findLast((r) => r.path.endsWith('/logs/audit')).query;
  const search = async (text) => { await page.keyboard.press('Control+k'); await page.getByPlaceholder('Go to a domain').fill(text); };

  // The Overview asks once for the whole account, and by itself for one domain.
  await page.getByText('countries in all').waitFor();
  assert.equal(asked(ui, 'HomeTraffic').length, 0, 'the domains are not asked one by one');
  await ui.btn('Show all').click();
  await ui.dialog().getByText('Tor network').waitFor();
  await press(ui, 'Close');
  await page.getByRole('combobox', { name: 'Requests by' }).selectOption('statuses');
  await page.getByText('304 Not modified').waitFor();
  await page.getByLabel('Period').selectOption('24h');
  await page.getByText('in the 24 hours before').first().waitFor();
  await page.getByText('This hour is not over').waitFor();
  await ui.shot('insight-home');
  await page.getByLabel('Domain', { exact: true }).selectOption({ label: 'example.net' });
  await page.waitForFunction(() => !document.querySelector('.home-cards.waiting'));
  assert.deepEqual(asked(ui, 'HomeTraffic').at(-1).body.variables.zones, [net]);

  // Nothing of the other products is loaded before somebody searches, and then only a few lists at a time.
  assert.equal(count(ui, 'GET', '/challenges/widgets'), 0);
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(400);
  assert.equal(count(ui, 'GET', '/challenges/widgets'), 0, 'opening the search loads nothing');
  await page.getByPlaceholder('Go to a domain').fill('admin pan');
  await page.getByRole('option', { name: /Admin panel/ }).waitFor();
  await ui.shot('insight-search');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Admin panel' }).waitFor();
  await search('team chat');
  await page.getByRole('option', { name: 'Team chat' }).click();
  await ui.dialog().getByText('Last delivered').waitFor();
  await press(ui, 'Close');
  await search('node-1.example.com');
  await page.getByRole('group', { name: 'DNS records' }).getByRole('option').first().click();
  await ui.dialog().getByRole('textbox', { name: 'Name' }).waitFor();
  assert.equal(ui.last('GET', `/zones/${com}/dns_records`).path.includes(com), true);
  await page.keyboard.press('Escape');
  await closed(ui);

  // Web Analytics: a click on a bar filters every figure.
  await goTo(ui, 'Account', 'Web Analytics');
  await page.getByTitle('Show only: /pricing').click();
  await ui.btn('Remove the filter: Page is /pricing').waitFor();
  await page.waitForFunction(() => !document.querySelector('.stale'));
  for (const name of ['WebVisits', 'WebLists']) assert.match(asked(ui, name).at(-1).body.query, /requestPath: \$f0/);
  assert.equal(asked(ui, 'WebVisits').at(-1).body.variables.f0, '/pricing');
  assert.match(asked(ui, 'WebVisits').at(-1).body.query, /bot: 0/);
  await part(ui, 'Core Web Vitals');
  await page.getByRole('button', { name: /Layout shift score/ }).click();
  await page.getByText('Cumulative Layout Shift (CLS)').waitFor();
  await ui.shot('insight-vitals');
  await part(ui, 'Sites');
  await ui.btn('Add site').click();
  await ui.dialog().getByLabel('Another website').check();
  await ui.input('Hostname').fill('https://www.example.org');
  await press(ui, 'Add site');
  await ui.dialog().getByText('Enter only the hostname').waitFor();
  await ui.input('Hostname').fill('www.example.org');
  await press(ui, 'Add site');
  await page.getByText('Add this code to your pages').waitFor();
  assert.deepEqual(ui.last('POST', '/rum/site_info').body, { host: 'www.example.org' });
  await ui.btn('Web Analytics sites').click();
  await ui.btn('example.com', true).click();
  await ui.btn('Change', true).click();
  await press(ui, 'Save');
  await ui.dialog().getByText('Choose one of them.').waitFor();
  await ui.shot('insight-measure');
  await ui.dialog().getByLabel(/not for visitors from the EU/).check();
  await press(ui, 'Save');
  await ui.toast('Changes saved');
  assert.deepEqual(ui.last('PUT', '/rum/site_info/').body, { zone_tag: com, auto_install: true, enabled: true, lite: true });

  // The audit log filters at Cloudflare, and compares two changes of one item.
  await goTo(ui, 'Account', 'Audit log');
  await page.getByRole('img', { name: /^Changes/ }).waitFor();
  assert.equal(entries()['action_type.not'], 'view');
  await ui.btn('Add filter').click();
  await ui.dialog().getByLabel('Field').selectOption({ label: 'Type of item' });
  await ui.dialog().getByLabel('Value').fill('record');
  await press(ui, 'Add filter');
  await page.waitForFunction(() => !document.querySelector('.stale'));
  assert.equal(entries().resource_type, 'record');
  await page.getByRole('row').getByRole('button', { name: 'Update DNS record' }).first().click();
  await ui.dialog().getByRole('tab', { name: 'History of this item' }).click();
  await ui.dialog().getByRole('cell', { name: 'content' }).or(ui.dialog().getByText('is the same')).first().waitFor();
  assert.ok(ui.last('GET', '/history').query.action_time, 'Cloudflare needs the time of the entry');
  await ui.shot('insight-history');
  await press(ui, 'Close');
  await ui.btn('Dates', true).click();
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await page.getByText('Cloudflare keeps the log for 18 months.').waitFor();
  await ui.btn('30 days', true).click();
  await part(ui, 'Who and what');
  await page.getByTitle('Show only: dev@example.com').click();
  await ui.btn('Remove the filter: Person is dev@example.com').waitFor();

  // Every kind of notification has its own fields.
  await goTo(ui, 'Account', 'Notifications');
  await ui.btn('Add notification').click();
  await ui.dialog().getByLabel('Tell me about').selectOption({ label: 'Project updates' });
  await press(ui, 'Add notification');
  await ui.dialog().getByText('Pages projects: this kind of notification needs it.').waitFor();
  await ui.dialog().getByLabel('acme-docs').check();
  await ui.dialog().getByLabel('Production', { exact: true }).check();
  await ui.dialog().getByLabel('Deployment failed').check();
  await ui.dialog().getByLabel('Send email to').fill('ops@example.com');
  await ui.dialog().getByLabel('Team chat').check();
  await ui.shot('insight-notification');
  await press(ui, 'Add notification');
  await ui.toast('Notification added');
  const made = ui.last('POST', '/alerting/v3/policies').body;
  assert.deepEqual([made.name, made.alert_type, made.enabled], ['Project updates', 'pages_event_alert', true]);
  assert.deepEqual(made.filters, { project_id: [mock.db.projects[0].id], environment: ['ENVIRONMENT_PRODUCTION'], event: ['EVENT_DEPLOYMENT_FAILED'] });
  assert.equal(made.mechanisms.webhooks.length, 1);
  await closed(ui);
  await ui.btn('Project updates', true).click();
  await ui.btn('Send test').click();
  await ui.dialog().getByText('ops@example.com, Team chat').waitFor();
  assert.equal(count(ui, 'POST', '/test'), 0, 'nothing is sent before the question is answered');
  await press(ui, 'Send test');
  await page.getByText('This is only a test.').first().waitFor();
  await ui.btn('Mute', true).click();
  await ui.dialog().getByLabel('12 hours').check();
  await press(ui, 'Mute');
  await page.getByText(/^Muted until/).waitFor();
  const [silence] = ui.last('POST', '/silences').body;
  assert.equal(Math.round((Date.parse(silence.end_time) - Date.parse(silence.start_time)) / 3_600_000), 12);
  await ui.btn('End mute').click();
  await ui.toast('no longer muted');

  // Contact data: a new phone number counts at once, and a new owner needs an approval.
  await goTo(ui, 'Account', 'Registrar');
  await ui.btn('example.com', true).click();
  await ui.btn('Edit For everything').click();
  await ui.input('Phone').fill('0112345679');
  await press(ui, 'Save');
  await ui.dialog().getByText('Write the phone number with').waitFor();
  await ui.input('Phone').fill('+1.2025550179');
  await press(ui, 'Save');
  await ui.toast('Cloudflare has the new contact data');
  assert.deepEqual(ui.last('PATCH', '/contacts').body, { contacts: { phone: '+1.2025550179' } });
  await closed(ui);
  await ui.btn('Edit For everything').click();
  await ui.input('Email').fill('new-office@example.com');
  await ui.shot('insight-contact');
  await press(ui, 'Save');
  await ui.dialog().getByText('cannot be moved to another registrar for 60 days').waitFor();
  await press(ui, 'Send mails');
  await page.getByText('Cloudflare sent a mail to new-office@example.com and office@example.com').waitFor();
  await ui.shot('insight-approval');
  await ui.btn('Cancel change').click();
  await press(ui, 'Cancel change');
  await ui.toast('The change was cancelled');
  return ui;
}
