/** Puts a value into a field as if a person had typed it, so that the page and the window around it notice. */
export function enter(field: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Everything outside of an open window is inert, so what a field opens has to stand inside of the same window. */
export const placeFor = (field: Element | null) => field?.closest('dialog') ?? document.body;
