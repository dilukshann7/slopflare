import type { ComponentProps, ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dropSecondClick } from '../../src/renderer/src/lib/dialog';

/** The real dialog without a window: the parts of React that it needs, and a way to read the question that it asks. */
interface Asked { title: string; answer: (yes: boolean) => void }
const seen = vi.hoisted(() => ({ refs: [] as { current: unknown }[], asked: [] as Asked[], guards: [] as ((e: object) => void)[], went: [] as string[] }));
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useRef: (current: unknown) => { const ref = { current }; seen.refs.push(ref); return ref; },
  useState: (start: unknown) => [typeof start === 'function' ? (start as () => unknown)() : start, (next: unknown) => { if (typeof next === 'function') seen.asked.push(next(null) as Asked); }],
  useEffect: (run: () => void) => { run(); }, useLayoutEffect: () => {}, useContext: () => false,
}));

let kit: typeof import('../../src/renderer/src/ui/kit'), steps: typeof import('../../src/renderer/src/ui/steps');
beforeAll(async () => {
  (globalThis as { window?: unknown }).window = { slopflare: {} };
  vi.stubGlobal('navigation', { addEventListener: (_: string, run: (e: object) => void) => { seen.guards.push(run); }, removeEventListener: () => {}, traverseTo: (key: string) => { seen.went.push(key); return { committed: Promise.resolve(), finished: Promise.resolve() }; } });
  kit = await import('../../src/renderer/src/ui/kit');
  steps = await import('../../src/renderer/src/ui/steps');
  kit.ConfirmHost();
});
beforeEach(() => { vi.useFakeTimers(); seen.asked = []; seen.went = []; seen.guards = []; });
afterEach(() => { vi.useRealTimers(); });

function drawn(more: Partial<ComponentProps<typeof kit.Dialog>> = {}) {
  seen.refs = [];
  const onClose = vi.fn(), box = { open: true, busy: false, showModal: vi.fn(() => { box.open = true; }), querySelector: () => (box.busy ? {} : null) };
  const { props } = kit.Dialog({ title: 'Invite member', onClose, onSubmit: () => {}, children: null, ...more }) as ReactElement<{ onCancel: (e: object) => void; onClose: (e: object) => void; children: ReactElement<{ onFocus: (e: object) => void; onInput: (e: object) => void; onClick: (e: object) => void }> }>;
  seen.refs[0].current = box;
  const form = props.children.props;
  const toggle = { closest: (css: string) => (css === 'dialog' ? box : toggle) };
  const field = (value: string, type = 'text') => ({ type, value, checked: false, closest: () => box });
  return {
    onClose, box, field, toggle,
    type: (target: ReturnType<typeof field>, value: string) => { form.onFocus({ target }); target.value = value; form.onInput({ target }); },
    tick: (target: ReturnType<typeof field>) => { form.onFocus({ target }); target.checked = !target.checked; form.onInput({ target }); },
    flip: (target: object) => form.onClick({ target }),
    escape: () => props.onCancel({ target: box, cancelable: true, preventDefault() {} }),
    /** Pressed repeatedly: the browser closes the dialog and says so afterwards. */
    force: () => { props.onCancel({ target: box, cancelable: false, preventDefault() {} }); box.open = false; props.onClose({ target: box }); },
  };
}
const answer = async (yes: boolean) => { seen.asked.at(-1)!.answer(yes); await Promise.resolve(); };

describe('Escape', () => {
  it('closes a window in which nothing was entered', () => {
    const { escape, onClose } = drawn();
    escape();
    expect([onClose.mock.calls.length, seen.asked.length]).toEqual([1, 0]);
  });
  it('asks before it drops what was entered', async () => {
    for (const enter of [(d: ReturnType<typeof drawn>) => d.type(d.field(''), 'ann@example.com'), (d: ReturnType<typeof drawn>) => d.tick(d.field('on', 'checkbox')), (d: ReturnType<typeof drawn>) => d.flip(d.toggle)]) {
      seen.asked = [];
      const dialog = drawn();
      enter(dialog);
      dialog.escape();
      expect(seen.asked.map((q) => q.title)).toEqual(['Close without saving?']);
      await answer(false);
      expect(dialog.onClose).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      dialog.escape();
      await answer(true);
      expect(dialog.onClose).toHaveBeenCalledOnce();
    }
  });
  it('does not ask about a search, about text that was taken back, or where nothing can be saved', () => {
    const search = drawn(), back = drawn(), flipped = drawn(), view = drawn({ onSubmit: undefined }), question = drawn({ loose: true });
    search.type(search.field('', 'search'), 'abc');
    const field = back.field('mail');
    back.type(field, 'mails');
    back.type(field, 'mail');
    for (let i = 0; i < 2; i++) flipped.flip(flipped.toggle);
    view.type(view.field(''), 'abc');
    question.type(question.field(''), 'abc');
    for (const dialog of [search, back, flipped, view, question]) {
      dialog.escape();
      expect(dialog.onClose).toHaveBeenCalledOnce();
    }
    expect(seen.asked).toEqual([]);
  });
  it('does not ask while the form is being sent, and closes nothing that has to stay', () => {
    const sending = drawn(), secret = drawn({ stay: true });
    sending.type(sending.field(''), 'abc');
    sending.box.busy = true;
    sending.escape();
    expect(sending.onClose).toHaveBeenCalledOnce();
    secret.type(secret.field(''), 'abc');
    secret.escape();
    secret.force();
    expect([secret.onClose.mock.calls.length, secret.box.open, seen.asked.length]).toEqual([0, true, 0]);
  });
  it('leaves the question to a window with steps, which asks itself', async () => {
    const onClose = vi.fn();
    const { props } = steps.StepDialog({ title: 'Send logs', steps: ['Where', 'What'], step: 1, onBack: () => {}, onNext: () => {}, next: 'Next', unsaved: true, onClose, children: null }) as ReactElement<ComponentProps<typeof kit.Dialog>>;
    const dialog = drawn(props);
    dialog.type(dialog.field(''), 'abc');
    dialog.escape();
    expect(seen.asked.map((q) => q.title)).toEqual(['Close without finishing?']);
    await answer(true);
    expect([onClose.mock.calls.length, seen.asked.length]).toEqual([1, 1]);
  });
  it('asks once, however often it is pressed', async () => {
    const dialog = drawn();
    dialog.type(dialog.field(''), 'abc');
    dialog.escape();
    dialog.force();
    expect([seen.asked.length, dialog.box.open]).toEqual([1, true]);
    // The same key press can close the question and reach the form.
    await answer(false);
    dialog.force();
    expect(seen.asked).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    dialog.force();
    expect(seen.asked).toHaveLength(2);
    expect(dialog.onClose).not.toHaveBeenCalled();
  });
});

describe('the way back in the history', () => {
  /** Tells all open windows, as the browser does, and says whether one of them has stopped it. */
  const travel = (more: object = {}) => {
    const e = { navigationType: 'traverse', cancelable: true, defaultPrevented: false, destination: { key: 'before' }, preventDefault() { e.defaultPrevented = true; }, ...more };
    for (const guard of seen.guards) guard(e);
    return e.defaultPrevented;
  };
  it('asks before it drops what was entered, once, and then goes on', async () => {
    const dialog = drawn();
    dialog.type(dialog.field(''), 'abc');
    expect([travel(), travel()]).toEqual([true, true]);
    expect(seen.asked.map((q) => q.title)).toEqual(['Close without saving?']);
    await answer(false);
    expect([dialog.onClose.mock.calls.length, seen.went]).toEqual([0, []]);
    vi.advanceTimersByTime(1000);
    travel();
    await answer(true);
    expect([dialog.onClose.mock.calls.length, seen.went]).toEqual([1, ['before']]);
  });
  it('never stops a page that is opened after saving, and nothing where nothing is lost', () => {
    const dialog = drawn();
    dialog.type(dialog.field(''), 'abc');
    expect([travel({ navigationType: 'push' }), travel({ navigationType: 'replace' }), travel({ cancelable: false })]).toEqual([false, false, false]);
    dialog.box.busy = true;
    expect(travel()).toBe(false);
    seen.guards = [];
    drawn();
    const view = drawn({ onSubmit: undefined });
    view.type(view.field(''), 'abc');
    expect([travel(), seen.asked.length]).toEqual([false, 0]);
  });
  it('is asked about by a window with steps too', async () => {
    const onClose = vi.fn(), open = (more: object) => steps.StepDialog({ title: 'Send logs', steps: ['Where'], step: 0, onBack: () => {}, onNext: () => {}, next: 'Next', unsaved: true, onClose, children: null, ...more });
    open({ unsaved: false });
    open({ busy: true });
    expect(travel()).toBe(false);
    open({});
    expect([travel(), seen.asked.map((q) => q.title)]).toEqual([true, ['Close without finishing?']]);
    await answer(true);
    expect([onClose.mock.calls.length, seen.went]).toEqual([1, ['before']]);
  });
});

describe('the second click of a double click', () => {
  it('does not reach what is below a window that has just closed', () => {
    const page = new EventTarget(), heard: string[] = [];
    dropSecondClick(page);
    for (const name of ['mousedown', 'click']) page.addEventListener(name, (e) => heard.push(`${name} ${(e as MouseEvent).detail}`));
    const click = (detail: number) => ['mousedown', 'click'].map((name) => page.dispatchEvent(Object.assign(new Event(name, { cancelable: true }), { detail })));
    expect(click(2)).toEqual([false, false]);
    click(1);
    expect(heard).toEqual(['mousedown 1', 'click 1']);
    vi.advanceTimersByTime(1000);
    click(2);
    expect(heard.slice(2)).toEqual(['mousedown 2', 'click 2']);
  });
});

/** These forms only read, so leaving them early changes nothing. */
const READS = ['preview.isPending', '!counted && !query.error'];
describe('Cancel', () => {
  it('is off in every form while its change is on its way, because it could not stop it', () => {
    const root = join(import.meta.dirname, '../../src/renderer/src'), open: string[] = [];
    for (const folder of ['pages', 'ui']) {
      for (const name of readdirSync(join(root, folder)).filter((f) => f.endsWith('.tsx'))) {
        const text = readFileSync(join(root, folder, name), 'utf8');
        for (const { index } of text.matchAll(/<Button onClick=\{[^{}]+\}>(Cancel|Not now)<\/Button>/g)) {
          const [foot] = text.slice(index).split('</>');
          if (/type="submit"[^>]* busy=/.test(foot) && !READS.some((busy) => foot.includes(`busy={${busy}}`))) open.push(`${folder}/${name}:${text.slice(0, index).split('\n').length}`);
        }
      }
    }
    expect(open).toEqual([]);
  });
});
