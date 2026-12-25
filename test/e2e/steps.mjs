// Steps that several scenarios share.

/** Opens a product the way a person does: its area in the header, then its pill. */
export async function goTo(ui, area, product) {
  await ui.page.getByRole('navigation', { name: 'Areas' }).getByRole('button', { name: area, exact: true }).click();
  if (!product) return;
  const row = ui.page.getByRole('navigation', { name: area, exact: true }), place = row.getByRole('button', { name: product, exact: true });
  await row.waitFor();
  if (await place.isVisible()) return void (await place.click());
  await row.getByRole('button', { name: `More in ${area}` }).click();
  await ui.page.getByRole('group', { name: `More in ${area}` }).getByRole('button', { name: product, exact: true }).click();
}
/** Chooses one of the lists of a product, or a part of a domain tab. */
export const part = (ui, name) => ui.page.getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name, exact: true }).click();
export const row = (ui, text) => ui.page.getByRole('row').filter({ hasText: text });
export const inRow = (ui, text, button) => row(ui, text).getByRole('button', { name: button });
/** Presses a button of the open dialog. */
export const press = (ui, name) => ui.dialog().getByRole('button', { name, exact: true }).last().click();
export const count = (ui, method, end) => ui.mock.log.filter((r) => r.method === method && r.path.endsWith(end)).length;
/** The made-up item with this value, as the mock has it now. */
export const item = (ui, path, key, value) => structuredClone(ui.mock.db.products.get(path).find((r) => r[key] === value));
/** These properties of an object, as far as they are set. */
export const only = (object, ...names) => Object.fromEntries(names.filter((n) => object[n] !== undefined && object[n] !== null).map((n) => [n, object[n]]));
