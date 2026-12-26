/** Where a dialog starts: in its first field, then at its first box, and without any of these on Cancel. */
export function startOf(dialog: ParentNode): HTMLElement | null {
  const first = (css: string) => dialog.querySelector<HTMLElement>(css);
  return first('.dialog-body :is(input, select, textarea):not(:disabled, [type="checkbox"])')
    // Enter sends the form from a box as well, so a dialog that takes something away starts on Cancel.
    ?? (first('.dialog-foot .danger[type="submit"]') ? null : first('.dialog-body [type="checkbox"]:not(:disabled)'))
    // The buttons on the left do something else than closing.
    ?? first('.dialog-foot button:not(.left)');
}

/** Where the focus was last on the page, outside of all windows, and the card around it. */
let last: { element: HTMLElement; card: Element | null } | undefined;
export function watchFocus() {
  document.addEventListener('focusin', ({ target }) => {
    const element = target as HTMLElement;
    if (!element.closest('dialog')) last = { element, card: element.closest('.card') };
  });
}

/** Longer than it takes to draw a list again. */
const DRAWN = 120;

/**
 * After a change, the button that had the focus may be gone together with its row, or it was disabled in the meantime. The browser then starts
 * from the top of the window. So the button gets the focus back, or the title of its card if the button is gone.
 */
export function keepFocus() {
  setTimeout(() => {
    if (!last || document.activeElement !== document.body) return;
    const { element, card } = last;
    if (element.isConnected) element.focus({ preventScroll: true });
    const title = card?.isConnected && document.activeElement === document.body && card.querySelector('h2');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, DRAWN);
}
