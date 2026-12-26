import { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepFocus, startOf, watchFocus } from '../../src/renderer/src/lib/focus';

/** Draws the real dialog without a window, and understands as much of selectors as the code uses. */
interface Element { tag: string; attributes: Record<string, string>; parents: Element[]; text: string }
function read(html: string): Element[] {
  const all: Element[] = [], open: Element[] = [];
  for (const [, end, tag, attributes, text] of html.matchAll(/<(\/?)(\w+)([^>]*)>([^<]*)/g)) {
    if (end) { open.pop(); if (open.length) open.at(-1)!.text += text; continue; }
    const element = { tag, attributes: Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])), parents: [...open], text };
    all.push(element);
    if (tag !== 'input') open.push(element);
  }
  return all;
}
const list = (css: string) => css.split(/,\s*/);
const fits = (element: Element, css: string): boolean => [...css.matchAll(/:(is|not)\(([^)]*)\)|:(disabled)|\.([\w-]+)|\[([\w-]+)="([^"]*)"\]|(\w+)/g)].every(([, group, inner, disabled, name, attribute, value, tag]) =>
  group ? list(inner).some((one) => fits(element, one)) === (group === 'is')
    : disabled ? 'disabled' in element.attributes
      : name ? (element.attributes.class ?? '').split(' ').includes(name)
        : attribute ? element.attributes[attribute] === value : element.tag === tag);
const page = (html: string) => {
  const all = read(html);
  return { querySelector: (css: string) => { const [, inside, own] = /^(\S+) (.*)$/.exec(css)!; return all.find((e) => fits(e, own) && e.parents.some((p) => fits(p, inside))) ?? null; } } as unknown as ParentNode;
};

let kit: typeof import('../../src/renderer/src/ui/kit');
beforeAll(async () => {
  (globalThis as { window?: unknown }).window = { slopflare: {} };
  kit = await import('../../src/renderer/src/ui/kit');
});

describe('a dialog starts', () => {
  const button = (text: string, props: Partial<ComponentProps<typeof kit.Button>> = {}) => h(kit.Button, { key: text, ...props }, text);
  const start = (body: ReactNode, ...buttons: ReactNode[]) => {
    const html = renderToStaticMarkup(h(kit.Dialog, { title: 'Test', onClose: () => {}, footer: buttons, children: body }));
    const { tag, attributes, text } = startOf(page(html)) as unknown as Element;
    return tag === 'button' ? text : attributes.name;
  };
  const left = (text: string) => button(text, { className: 'left', kind: 'danger' });
  const cancel = () => button('Cancel'), save = () => button('Save', { type: 'submit', kind: 'primary' }), remove = () => button('Remove', { type: 'submit', kind: 'danger', className: 'solid' });
  const box = h('input', { key: 'box', type: 'checkbox', name: 'box' }), text = h('input', { key: 'text', type: 'text', name: 'text' }), off = h('input', { key: 'off', type: 'text', name: 'off', disabled: true });

  it('in its first field, wherever that is', () => {
    expect(start([box, off, text], left('Remove all'), cancel(), save())).toBe('text');
    expect(start([h('input', { key: 'a', type: 'radio', name: 'choice' })], cancel(), save())).toBe('choice');
  });
  it('at a box if there is no other field', () => expect(start([off, box], left('Remove all'), cancel(), save())).toBe('box'));
  it('on Cancel or Close, never on a button that does something else', () => {
    expect(start(null, left('Delete message'), button('Close', { kind: 'primary' }))).toBe('Close');
    expect(start(null, left('More tools in the dashboard'), cancel())).toBe('Cancel');
    expect(start(null, cancel(), remove())).toBe('Cancel');
  });
  it('on Cancel if Enter would take something away', () => {
    expect(start([box], cancel(), remove())).toBe('Cancel');
    expect(start([box, text], cancel(), remove())).toBe('text');
  });
});

describe('after a change', () => {
  const page = { body: {}, activeElement: {} as unknown, addEventListener: (_: string, run: (e: object) => void) => { tell = run; } };
  let tell: (e: object) => void = () => {};
  const element = (more: object = {}) => { const e = { isConnected: true, disabled: false, focus: () => { if (!e.disabled) page.activeElement = e; }, closest: () => null as unknown, ...more }; return e; };
  const title = element(), card = { isConnected: true, querySelector: () => title };
  const button = (dialog = false) => element({ closest: (css: string) => (css === 'dialog' ? dialog : css === '.card' ? card : null) });
  beforeAll(() => { vi.stubGlobal('document', page); watchFocus(); });
  beforeEach(() => { vi.useFakeTimers(); });
  afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const after = (used: ReturnType<typeof button>, now: unknown = page.body) => { tell({ target: used }); page.activeElement = now; keepFocus(); vi.runAllTimers(); return page.activeElement; };
  it('gives the focus back to a button that was disabled meanwhile', () => { const used = button(); expect(after(used)).toBe(used); });
  it('goes to the title of the card if the button is gone with its row, or stays disabled', () => {
    const used = button();
    used.isConnected = false;
    expect(after(used)).toBe(title);
    expect(after(Object.assign(button(), { disabled: true }))).toBe(title);
  });
  it('takes the focus from nobody, and never goes into a window that is closed', () => {
    const other = button(), used = button();
    expect(after(used, other)).toBe(other);
    tell({ target: button(true) });
    page.activeElement = page.body;
    keepFocus();
    vi.runAllTimers();
    expect(page.activeElement).toBe(used);
  });
});
