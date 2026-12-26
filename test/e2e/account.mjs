// Costs, receipts, API tokens and the settings of the account.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNT_TOKENS, APP_TOKEN, GROUPS } from '../mock/tokens.mjs';
import { goTo, part, press } from './steps.mjs';

const nameOf = ({ id }) => GROUPS.find((g) => g.id === id).name;
const closed = (ui, open = 0) => ui.page.waitForFunction((n) => document.querySelectorAll('dialog[open]').length === n, open);
/** Everything that stays when a window is closed. */
const left = (ui) => ui.page.evaluate(() => JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }, document.body.innerHTML]));

export async function account(open) {
  const ui = await open(), { page, mock } = ui, pdf = join(ui.profile, 'receipt.pdf');
  await ui.app.evaluate(({ dialog, clipboard }, filePath) => {
    dialog.showSaveDialog = async (_window, options) => { globalThis.suggested = options.defaultPath; return { canceled: false, filePath }; };
    clipboard.writeText = async (text) => { globalThis.copied = [text, false]; };
    clipboard.write = async ([item]) => { globalThis.copied = [await (await item.getType('text/plain')).text(), item.types.some((type) => type.includes('ExcludeClipboardContentFromMonitorProcessing'))]; };
  }, pdf);

  await goTo(ui, 'Account', 'Billing');
  await page.getByText('$15.00 is not paid yet.').waitFor();
  await ui.btn('Added up').click();
  await page.getByText('Budget alert at $50.00').waitFor();
  await page.getByLabel('Billing period').selectOption({ index: 1 });
  await page.getByText(/, until /).waitFor();
  const { from, to } = ui.last('GET', '/billable-usage').query;
  assert.ok(from < to, 'an earlier period needs its first and its last day');
  await part(ui, 'Bills');
  await page.getByRole('button', { name: /^Save the receipt of/ }).first().click();
  await ui.toast('Saved to');
  assert.match(await ui.app.evaluate(() => globalThis.suggested), /cloudflare-receipt-[\d-]+\.pdf$/);
  assert.ok(readFileSync(pdf, 'latin1').startsWith('%PDF'));

  // A new token gets what the form says and nothing else, and its secret is seen once.
  await goTo(ui, 'Account', 'API tokens');
  await ui.btn('Create token').click();
  await ui.dialog().getByLabel('Deploy Workers').check();
  await press(ui, 'Continue');
  await press(ui, 'Continue');
  await ui.dialog().getByText('Choose at least one domain').waitFor();
  await ui.dialog().getByLabel('example.com', { exact: true }).check();
  await ui.dialog().getByRole('button', { name: 'D1: Read' }).click();
  await press(ui, 'Continue');
  await ui.dialog().getByLabel('Works only from these IP addresses').fill('192.0.2.10');
  await ui.dialog().getByLabel('The token ends').selectOption('30');
  await press(ui, 'Continue');
  await press(ui, 'Create token');
  await ui.dialog().getByRole('button', { name: 'Copy secret' }).waitFor();
  const made = ui.last('POST', '/tokens').body;
  assert.deepEqual(made.policies.map((p) => [Object.keys(p.resources), p.permission_groups.map(nameOf).sort()]), [
    [[`com.cloudflare.api.account.zone.${mock.db.zones[0].id}`], ['Workers Routes Write']],
    [[`com.cloudflare.api.account.${mock.db.accounts[0].id}`], ['Account Settings Read', 'D1 Read', 'Workers KV Storage Write', 'Workers R2 Storage Write', 'Workers Scripts Write', 'Workers Tail Read']],
  ]);
  assert.deepEqual(made.condition, { request_ip: { in: ['192.0.2.10/32'] } });
  await page.keyboard.press('Escape');
  await press(ui, 'I have saved it');
  await ui.dialog().getByText('Close without copying the secret?').waitFor();
  await press(ui, 'Cancel');
  await closed(ui, 1);
  const secret = await ui.dialog().locator('.tk-secret .mono').textContent();
  await press(ui, 'Copy secret');
  await ui.toast('Secret copied');
  assert.deepEqual(await ui.app.evaluate(() => globalThis.copied), [secret, true], 'a secret must stay out of the clipboard history');
  await press(ui, 'I have saved it');
  await closed(ui);
  assert.ok(!(await left(ui)).includes(secret.slice(5, 30)), 'the secret must be gone with its window');

  // A change keeps everything that was not touched, and stops if somebody else was faster.
  const { id, name } = ACCOUNT_TOKENS[0], mine = () => mock.db.account.account.find((t) => t.id === id), before = structuredClone(mine());
  await page.getByRole('button', { name, exact: true }).click();
  await ui.btn('Edit', true).click();
  await ui.dialog().getByRole('button', { name: 'Billing: Read' }).click();
  await press(ui, 'Continue');
  await press(ui, 'Continue');
  await press(ui, 'Save changes');
  await ui.toast('Changes saved');
  await closed(ui);
  const saved = ui.last('PUT', `/tokens/${id}`).body, plain = (p) => ({ ...p, permission_groups: p.permission_groups.map((g) => ({ id: g.id })) });
  assert.deepEqual([saved.name, saved.expires_on, saved.condition, saved.status, saved.policies[0]], [before.name, before.expires_on, before.condition, 'active', plain(before.policies[0])]);
  assert.deepEqual(saved.policies[1].permission_groups.map(nameOf).filter((n) => !before.policies[1].permission_groups.some((g) => g.name === n)), ['Billing Read']);
  await ui.btn('Edit', true).click();
  await ui.dialog().getByRole('button', { name: 'Billing: Read' }).click();
  mine().status = 'disabled';
  await press(ui, 'Continue');
  await press(ui, 'Continue');
  await press(ui, 'Save changes');
  await ui.dialog().getByText('This token was changed elsewhere').waitFor();
  assert.equal(mine().status, 'disabled');
  await press(ui, 'Cancel');
  await ui.dialog().getByText('What you entered is lost.').waitFor();
  await press(ui, 'Close');
  await closed(ui);

  // Two-factor sign-in names who would be locked out, and other settings stay.
  await goTo(ui, 'Account', 'Account settings');
  await page.getByRole('switch', { name: 'Require two-factor sign-in' }).click();
  await ui.dialog().getByText('may be locked out until then: noor@example.com.').waitFor();
  await press(ui, 'Require it');
  await ui.toast('Two-factor sign-in is required now');
  await ui.btn('Rename').click();
  await ui.dialog().getByLabel('Name').fill('Acme Rockets');
  await press(ui, 'Rename');
  await ui.toast('Account renamed');
  assert.deepEqual(ui.last('PUT', `/accounts/${mock.db.accounts[0].id}`).body, { id: mock.db.accounts[0].id, name: 'Acme Rockets', type: 'standard', settings: { enforce_twofactor: true } });
  await closed(ui);

  // The token of the app itself: it goes on with the new secret.
  await ui.go(`/tokens/own/${APP_TOKEN}`);
  await ui.btn('New secret').click();
  await ui.dialog().getByText('Slopflare uses this token itself.').waitFor();
  assert.ok(await ui.dialog().getByRole('button', { name: 'Make new secret' }).isDisabled());
  await ui.dialog().getByLabel('Type Slopflare to confirm').fill('Slopflare');
  await press(ui, 'Make new secret');
  await ui.dialog().getByRole('button', { name: 'Use it in Slopflare' }).waitFor();
  const next = await ui.dialog().locator('.tk-secret .mono').textContent(), asked = mock.log.length;
  await press(ui, 'Use it in Slopflare');
  await closed(ui);
  await page.getByText('Used by Slopflare').waitFor();
  assert.deepEqual([...new Set(mock.log.slice(asked).map((r) => r.headers.authorization))], [`Bearer ${next}`], 'nothing may be asked with the old secret');
  assert.ok(!(await left(ui)).includes(next.slice(5, 30)));
  return ui;
}
