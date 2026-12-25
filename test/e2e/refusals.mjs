// What the app says when Cloudflare refuses, does not answer, or answers with something unexpected.
import assert from 'node:assert/strict';
import { startMock } from '../mock/server.mjs';
import { goTo, press, row } from './steps.mjs';

export async function refusals(open) {
  // An account that never turned on R2. No permission of the token helps there.
  const mock = await startMock();
  mock.db.r2Off = true;
  const ui = await open({ mock });
  const { page } = ui, { db } = mock;
  await page.getByRole('navigation', { name: 'Products in this account' }).getByText('Not turned on').waitFor();
  await goTo(ui, 'Storage', 'R2 buckets');
  await page.getByRole('alert').getByText('R2 is not turned on for this account').waitFor();
  await ui.btn('Open R2 in the dashboard').waitFor();
  assert.equal(await ui.btn('Edit token permissions').count(), 0, 'the token is not the problem');
  db.r2Off = false;
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
  await ui.btn('media', true).waitFor();

  // Old data stays, and says that it is old.
  await goTo(ui, 'Compute', 'Queues');
  await row(ui, 'emails').waitFor();
  db.down = true;
  await ui.btn('Refresh').click();
  const stale = page.locator('.stale-note').first();
  await stale.getByText('Could not refresh. This is from').waitFor();
  await row(ui, 'emails').waitFor();
  db.down = false;
  await stale.getByRole('button', { name: 'Try again' }).click();
  await stale.waitFor({ state: 'detached' });

  // The form names the missing permission itself, without a notice on top of it, and keeps what was typed.
  db.readOnly = true;
  await ui.btn('Edit emails').click();
  await ui.input('Keep messages for').fill('7200');
  await press(ui, 'Save');
  await ui.dialog().getByText('Add the permission Queues Edit in Cloudflare').waitFor();
  assert.equal(await page.locator('.toast.error').count(), 0, 'one message is enough');
  assert.equal(await ui.input('Keep messages for').inputValue(), '7200');
  await press(ui, 'Cancel');
  db.readOnly = false;

  // An answer of an unexpected shape must not empty the window.
  const odd = { ...db.zones[0], id: 'f'.repeat(32), name: 'odd.example', plan: null };
  db.zones.push(odd);
  await goTo(ui, 'Overview');
  await ui.btn('Refresh').click();
  await page.getByText('Slopflare could not show this page').waitFor();
  ui.problems.length = 0; // React reports the error that it caught.
  await goTo(ui, 'Compute', 'Queues');
  await row(ui, 'emails').waitFor();
  await goTo(ui, 'Overview');
  await page.getByText('Slopflare could not show this page').waitFor();
  db.zones.pop();
  await ui.btn('Try again').click();
  await page.getByRole('table').getByText('example.org').waitFor();
  ui.problems.length = 0;
  return ui;
}
