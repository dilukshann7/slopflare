import { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { startOf } from '../../src/renderer/src/lib/focus';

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
