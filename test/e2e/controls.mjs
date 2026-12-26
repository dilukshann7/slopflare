// What a browser would draw in its own way: lists, calendars, suggestions, files and hints.
import assert from 'node:assert/strict';

const calendars = (page) => page.locator('.calendar').count();
const hint = (page) => page.evaluate(() => { const box = document.querySelector('.hint-box'); return box?.matches(':popover-open') ? box.textContent : null; });
/** Until this says so, because what opens and closes takes a moment. */
async function until(what, wanted, say) {
  let is;
  for (const end = Date.now() + 4000; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if ((is = await what()) === wanted) return;
  assert.equal(is, wanted, say);
}
/** Nothing that opens may reach over the edge of the window. */
const inside = async (page, css) => assert.ok(await page.locator(css).evaluate(async (e) => { await Promise.all(e.getAnimations().map((a) => a.finished)); const r = e.getBoundingClientRect(); return r.width > 100 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }), `${css} is not inside of the window`);

export async function controls(open) {
  const ui = await open(), { page } = ui, dialogs = () => page.locator('dialog[open]').count();
  await page.setViewportSize({ width: 1100, height: 720 });
  await ui.go(`/zones/${ui.mock.db.zones[0].id}/dns`);
  await page.getByText('203.0.113.10').first().waitFor();

  // A hint takes the title for as long as it shows it, so that the browser does not show it as well.
  const remove = page.getByRole('row').filter({ hasText: 'docs' }).getByRole('button', { name: /^Delete record/ });
  const title = await remove.getAttribute('title');
  await remove.hover();
  await until(() => hint(page), title, 'the hint shows the title');
  assert.equal(await remove.getAttribute('title'), null);
  await page.mouse.move(5, 500);
  await until(() => hint(page), null, 'the hint goes away');
  assert.equal(await remove.getAttribute('title'), title);

  // A list works with the keyboard. Escape closes only the list, and not the window around it.
  await ui.btn('Add record').click();
  const type = ui.dialog().getByLabel('Type');
  await type.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await type.inputValue(), 'AAAA');
  await type.click();
  await until(() => type.evaluate((e) => e.matches(':open')), true, 'the list opens');
  await ui.shot('47-list');
  await page.keyboard.press('Escape');
  await until(() => type.evaluate((e) => e.matches(':open')), false, 'Escape closes the list');
  assert.equal(await dialogs(), 1);
  await ui.dialog().getByRole('button', { name: 'Close' }).click();

  // A name that is too long is shortened. No second line shows, and the arrow stays.
  const heights = await page.evaluate(() => {
    const list = document.createElement('select');
    list.style.maxWidth = '150px';
    list.innerHTML = '<option>A very long name of a load balancer that does not fit</option>';
    document.querySelector('.main').append(list);
    const { offsetWidth, offsetHeight, clientHeight } = list, line = parseFloat(getComputedStyle(list).lineHeight);
    list.remove();
    return { offsetWidth, offsetHeight, second: clientHeight - line };
  });
  assert.deepEqual(heights, { offsetWidth: 150, offsetHeight: 36, second: 0 });

  await ui.btn('Import').click();
  await ui.dialog().locator('input[type="file"]').setInputFiles({ name: 'acme.zone', mimeType: 'text/plain', buffer: Buffer.from('app 300 IN A 203.0.113.9\n') });
  await ui.dialog().getByText('acme.zone').waitFor();
  assert.match(await ui.dialog().locator('textarea').inputValue(), /203\.0\.113\.9/);
  await ui.dialog().getByRole('button', { name: 'Close' }).click();

  // Suggestions.
  await ui.go('/workers/api-gateway/settings');
  await page.getByRole('button', { name: /Compatibility/ }).or(page.locator('.setting', { hasText: 'Compatibility' }).getByRole('button')).first().click();
  const flag = ui.dialog().getByLabel('Add a compatibility flag');
  await flag.pressSequentially('nodejs_z');
  await page.getByRole('option', { name: 'nodejs_zlib', exact: true }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await flag.inputValue(), 'nodejs_zlib');
  await until(() => page.getByRole('listbox').count(), 0, 'a choice closes the suggestions');
  await flag.fill('');
  await flag.press('ArrowDown');
  await inside(page, '.choices');
  await page.keyboard.press('Escape');
  await until(() => page.getByRole('listbox').count(), 0, 'Escape closes the suggestions');
  assert.equal(await dialogs(), 1);

  // What the browser says to a field that it refuses.
  await ui.dialog().getByLabel('Compatibility date').fill('2099-01-01');
  await ui.dialog().locator('form').evaluate((form) => form.requestSubmit());
  await until(async () => !!(await hint(page)), true, 'the field says what is wrong');
  await ui.dialog().getByLabel('Compatibility date').fill('2026-01-15');
  await until(() => hint(page), null, 'the message goes away when the field changes');

  // A day, with the mouse and with the keyboard.
  await ui.dialog().locator('.date-input > button').click();
  await inside(page, '.calendar');
  await page.getByRole('gridcell', { name: /January 14, 2026/ }).click();
  assert.equal(await ui.dialog().getByLabel('Compatibility date').inputValue(), '2026-01-14');
  await until(() => calendars(page), 0, 'a day closes the calendar');
  await ui.dialog().getByLabel('Compatibility date').press('Alt+ArrowDown');
  await page.getByRole('gridcell', { name: /January 14, 2026/ }).and(page.locator(':focus')).waitFor();
  await page.keyboard.press('PageUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(await ui.dialog().getByLabel('Compatibility date').inputValue(), '2025-12-15');
  await ui.dialog().locator('.date-input > button').click();
  await until(() => calendars(page), 1, 'the button opens the calendar');
  await ui.dialog().locator('.date-input > button').click();
  await until(() => calendars(page), 0, 'the button closes it again');
  await ui.dialog().getByRole('button', { name: 'Close' }).click();

  // A day and a time, in a window of the smallest size.
  await page.setViewportSize({ width: 940, height: 600 });
  await ui.go('/observability');
  await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: 'Own range' }).click();
  await ui.dialog().locator('.date-input > button').first().click();
  await inside(page, '.calendar');
  await ui.shot('48-calendar');
  assert.ok((await page.getByRole('gridcell', { disabled: true }).count()) > 7, 'days without logs cannot be chosen');
  await page.locator('.calendar-day:enabled').nth(1).click();
  await page.getByLabel('Time', { exact: true }).fill('09:30');
  assert.match(await ui.dialog().getByLabel('From').inputValue(), /T09:30$/);
  assert.equal(await calendars(page), 1, 'the time is still to be chosen');
  await page.keyboard.press('Escape');
  await until(() => calendars(page), 0, 'Escape closes the calendar');
  assert.equal(await dialogs(), 1);
  return ui;
}
