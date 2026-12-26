// Gateway and devices of Zero Trust: what can cut off a whole company asks first, and nothing overwrites the changes of somebody else.
import assert from 'node:assert/strict';
import { goTo, item, part, press } from './steps.mjs';

const typed = async (ui, word, action) => { await ui.page.getByLabel(`Type ${word} to confirm`).fill(word); await press(ui, action); };
const writes = (ui) => ui.mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql').length;

export async function gateway(open) {
  const ui = await open(), { page, mock } = ui, dialog = ui.dialog;
  await goTo(ui, 'Zero Trust', 'Gateway');

  // A bar of the overview leads to the single entries, and from there to a policy.
  await page.getByRole('button', { name: 'cdn.malware.example.org' }).click();
  await page.getByRole('button', { name: 'Remove the filter: Domain is cdn.malware.example.org' }).waitFor();
  assert.ok(!(await page.evaluate(() => location.href + JSON.stringify({ ...localStorage, ...sessionStorage }))).includes('malware'), 'what people opened never stands in the address or on the disk');
  await page.locator('tbody .link').first().click();
  await dialog().getByText('The domain belongs to a kind that a policy blocks.').waitFor();
  await ui.shot('56-gateway-log');
  await press(ui, 'Allow this');
  assert.equal(await ui.input('Name').inputValue(), 'Allow cdn.malware.example.org');
  await press(ui, 'Cancel');

  // A policy without a condition blocks everything, so it needs a word.
  await part(ui, 'Policies');
  await ui.btn('New policy').click();
  await ui.input('Name').fill('Everything');
  await dialog().getByRole('button', { name: /^Network/ }).click();
  await press(ui, 'Add policy');
  await dialog().getByText('This blocks all network connections of every device').waitFor();
  assert.ok(await dialog().getByRole('button', { name: 'Add policy' }).isDisabled());
  await press(ui, 'Cancel');
  assert.equal(ui.last('POST', '/gateway/rules'), undefined, 'cancelling the question must not add the policy');
  await dialog().getByRole('button', { name: /^DNS/ }).click();
  await press(ui, 'Add a condition');
  await dialog().getByLabel('What is looked at').selectOption('content');
  await dialog().getByRole('combobox', { name: 'Kind of website' }).selectOption({ label: 'Gambling' });
  await press(ui, 'Choose people or devices');
  await dialog().getByRole('textbox', { name: 'Email address' }).fill('sam@example.net kit@example.net');
  await dialog().getByRole('textbox', { name: 'Email address' }).press('Enter');
  await ui.input('Name').fill('No gambling');
  await ui.shot('57-gateway-policy');
  await press(ui, 'Add policy');
  await ui.toast('Policy added. It counts now');
  assert.deepEqual(ui.last('POST', '/gateway/rules').body, { name: 'No gambling', description: '', action: 'block', enabled: true, filters: ['dns'], traffic: 'any(content_categories[*] == 99)', identity: 'identity.email in {"sam@example.net" "kit@example.net"}', device_posture: '', precedence: 8000, rule_settings: { block_page_enabled: false, block_reason: '' } });

  // The order is saved at once, and only the numbers that change are sent.
  const first = item(ui, 'gateway/rules', 'name', 'Block malware and phishing');
  await page.getByLabel('Place of No gambling').selectOption({ label: '1' });
  await ui.btn('Save order').click();
  await ui.toast('Order saved');
  assert.deepEqual(ui.last('PATCH', '/gateway/rules').body.slice(0, 2).map((r) => r.precedence), [1000, 5000]);
  await page.getByLabel('Place of No gambling').selectOption({ label: '3' });
  mock.db.products.get('gateway/rules').find((r) => r.id === first.id).precedence = 77_000;
  let before = writes(ui);
  await ui.btn('Save order').click();
  await page.getByText('Somebody else changed the policies meanwhile').waitFor();
  assert.equal(writes(ui), before, 'the order of somebody else must not be overwritten');
  await ui.btn('Close', true).click();
  await page.getByRole('switch', { name: 'Block malware and phishing is on' }).click();
  await dialog().getByText('What it blocked is open again').waitFor();
  await press(ui, 'Turn off');
  await ui.toast('Block malware and phishing is off');
  assert.deepEqual(ui.last('PATCH', first.id).body, { enabled: false });

  // The whole group is sent, because Cloudflare replaces it.
  await part(ui, 'Settings');
  await ui.btn('Change: page for blocked websites').click();
  await ui.input('Headline').fill('Not today');
  await press(ui, 'Save');
  await ui.toast('Changes saved');
  const { block_page: sent } = ui.last('PATCH', '/gateway/configuration').body.settings;
  assert.deepEqual([sent.header_text, sent.name, sent.mailto_address, sent.suppress_footer, 'version' in sent], ['Not today', 'Acme', 'support@example.com', false, false]);
  await page.getByRole('switch', { name: 'Inspect HTTPS' }).click();
  await press(ui, 'Turn off');
  await page.getByText('Gateway sees only the name of an encrypted website').waitFor();
  await page.getByRole('switch', { name: 'Inspect HTTPS' }).click();
  await dialog().getByText('show a warning on almost every website').waitFor();
  await press(ui, 'Cancel');
  assert.deepEqual(ui.last('PATCH', '/gateway/configuration').body, { settings: { tls_decrypt: { enabled: false } } });

  // Split tunnels are replaced as a whole.
  await goTo(ui, 'Zero Trust', 'Devices');
  await part(ui, 'Device profiles');
  await ui.btn('Default profile', true).click();
  await page.getByRole('tab', { name: 'Split tunnels' }).click();
  await page.getByText('3 private networks cannot be reached').waitFor();
  await ui.btn('Make a way').click();
  await ui.btn('Save list').click();
  await dialog().getByText('this traffic then goes through Cloudflare').waitFor();
  await ui.shot('58-split-tunnels');
  await press(ui, 'Save list');
  await ui.toast('List saved');
  const list = ui.last('PUT', '/devices/policy/exclude').body.map((e) => e.address);
  assert.ok(list.includes('172.16.0.0/12') && list.includes('10.1.0.0/16') && !list.includes('10.0.0.0/8') && !list.includes('10.0.0.0/16'));
  await page.getByRole('button', { name: 'Take out 169.254.0.0/16' }).click();
  mock.db.ztGateway.lists.default.exclude.push({ address: '198.51.100.0/24' });
  before = writes(ui);
  await ui.btn('Save list').click();
  await dialog().getByText('devices need these addresses').waitFor();
  await typed(ui, 'save', 'Save list');
  await page.getByText('Somebody else changed this list meanwhile').waitFor();
  assert.equal(writes(ui), before, 'the list of somebody else must not be overwritten');
  await ui.btn('Close', true).click();
  await ui.btn('Switch', true).click();
  assert.match(await ui.input('Goes through Cloudflare').inputValue(), /10\.0\.0\.0\/16[^]*cloudflareaccess\.com/);
  await press(ui, 'Switch');
  await typed(ui, 'switch', 'Switch');
  await page.getByText('Only the list below').waitFor();
  await page.getByRole('tab', { name: 'Local domains' }).click();
  await ui.btn('Add domain').click();
  await ui.input('Domain').fill('lab.example.com');
  await ui.input('DNS servers').fill('10.8.0.53');
  await press(ui, 'Add domain');
  await page.getByRole('tab', { name: 'Settings' }).click();
  await dialog().getByText('Your changes are lost').waitFor();
  await press(ui, 'Cancel');
  await ui.btn('Save list').click();
  await press(ui, 'Save list');
  await ui.toast('List saved');
  assert.deepEqual(ui.last('PUT', '/fallback_domains').body.at(-1), { suffix: 'lab.example.com', dns_server: ['10.8.0.53'] });

  // The emergency switch needs a reason and a word.
  await goTo(ui, 'Zero Trust', 'Devices');
  await part(ui, 'Settings');
  await ui.btn('Disconnect all').click();
  await press(ui, 'Disconnect all');
  await dialog().getByText('Write why').waitFor();
  await ui.input('Reason').fill('A policy blocks the login');
  await press(ui, 'Disconnect all');
  await typed(ui, 'disconnect all', 'Disconnect all');
  await page.getByText('All devices are disconnected').waitFor();
  assert.deepEqual(ui.last('POST', '/resilience/disconnect').body, { disconnect: true, justification: 'A policy blocks the login' });

  // Codes are shown on request, and gone with the window.
  await part(ui, 'Devices');
  await ui.btn('ANA-LAPTOP', true).click();
  await ui.btn('Codes').click();
  await press(ui, 'Show the code');
  await dialog().getByText('4821903').waitFor();
  await press(ui, 'Close');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.ok(!(await page.evaluate(() => document.documentElement.outerHTML + location.href + JSON.stringify({ ...localStorage, ...sessionStorage }))).includes('4821903'));
  return ui;
}
