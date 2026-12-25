/** Where a dialog starts: in its first field, then at its first box, and without any of these on Cancel. */
export function startOf(dialog: ParentNode): HTMLElement | null {
  const first = (css: string) => dialog.querySelector<HTMLElement>(css);
  return first('.dialog-body :is(input, select, textarea):not(:disabled, [type="checkbox"])')
    // Enter sends the form from a box as well, so a dialog that takes something away starts on Cancel.
    ?? (first('.dialog-foot .danger[type="submit"]') ? null : first('.dialog-body [type="checkbox"]:not(:disabled)'))
    // The buttons on the left do something else than closing.
    ?? first('.dialog-foot button:not(.left)');
}
