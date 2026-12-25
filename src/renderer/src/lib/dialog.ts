/** What a field holds. Boxes always have the same value. */
const contentOf = (field: EventTarget) => {
  const { type, checked, value } = field as HTMLInputElement;
  return type === 'checkbox' || type === 'radio' ? checked : value;
};

/** Knows whether a person has changed a field of a form. What was typed and taken back does not count, and neither does a search. */
export class Entered {
  private readonly before = new Map<EventTarget, unknown>();
  private readonly changed = new Set<EventTarget>();

  /** For a field that gets the focus, because it has changed already when it tells so. */
  look(field: EventTarget | null) {
    if (field && !this.changed.has(field)) this.before.set(field, contentOf(field));
  }

  note(field: EventTarget) {
    if ((field as HTMLInputElement).type === 'search') return;
    if (this.before.has(field) && this.before.get(field) === contentOf(field)) this.changed.delete(field);
    else this.changed.add(field);
  }

  /** For a click. A switch is a button, so only that tells of its change. */
  press(target: Element) {
    const field = target.closest('[role="switch"]');
    if (field && !this.changed.delete(field)) this.changed.add(field);
  }

  get any() { return this.changed.size > 0; }
}

/** A window closes with the first click of a double click. The second one would press whatever is below it. */
export function dropSecondClick(target: EventTarget = window, time = 500) {
  const drop = (e: Event) => {
    if ((e as MouseEvent).detail < 2) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const names = ['mousedown', 'click', 'dblclick'];
  for (const name of names) target.addEventListener(name, drop, { capture: true });
  setTimeout(() => { for (const name of names) target.removeEventListener(name, drop, { capture: true }); }, time);
}
