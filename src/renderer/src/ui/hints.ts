import { hintPlace } from '../lib/hint-place';

/** Longer than a mouse needs to pass over something, and shorter while one hint follows another. */
const WAIT = 420, NEXT = 60, STILL = 350;

/**
 * Shows the `title` of anything, and what is wrong with a field, in the look of the app instead of that of the
 * browser. A title is taken off its element while the mouse is there, because the browser would show it too.
 */
export function watchHints() {
  const box = document.createElement('div');
  box.className = 'hint-box';
  box.popover = 'manual';
  box.setAttribute('aria-hidden', 'true');

  let held: { el: HTMLElement; text: string; named: boolean } | undefined;
  let timer = 0, gone = 0, mouse: { x: number; y: number } | undefined, wrong: HTMLElement | undefined;

  const hide = () => {
    clearTimeout(timer);
    if (box.matches(':popover-open')) { box.hidePopover(); gone = performance.now(); }
    wrong = undefined;
  };
  const show = (el: HTMLElement, text: string, bad = false) => {
    // Inside of the page body even for a window: it takes no clicks, and what opens last lies on top.
    if (!box.isConnected) document.body.append(box);
    box.textContent = text;
    box.classList.toggle('bad', bad);
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
    const { left, top } = hintPlace(el.getBoundingClientRect(), { width: box.offsetWidth, height: box.offsetHeight }, { width: innerWidth, height: innerHeight }, bad ? undefined : mouse);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  };

  /** The title can change while the mouse is there, for example after a click on a button that turns something on. */
  const changes = new MutationObserver(() => {
    if (!held?.el.title) return;
    held.text = held.el.title;
    held.el.removeAttribute('title');
    if (box.matches(':popover-open') && !wrong) show(held.el, held.text);
  });
  const release = () => {
    if (!held) return;
    changes.disconnect();
    if (!held.el.hasAttribute('title')) held.el.title = held.text;
    if (held.named) held.el.removeAttribute('aria-label');
    held = undefined;
  };
  const wait = (time: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => { if (held?.el.isConnected && !wrong) show(held.el, held.text); }, time);
  };
  const hold = (el: HTMLElement) => {
    if (held?.el === el) return;
    release();
    if (!wrong) hide();
    const text = el.title;
    // The title can be the only name that a screen reader knows.
    const named = !el.hasAttribute('aria-label') && !el.textContent?.trim();
    if (named) el.setAttribute('aria-label', text);
    held = { el, text, named };
    el.removeAttribute('title');
    changes.observe(el, { attributeFilter: ['title'] });
    wait(performance.now() - gone < STILL ? NEXT : WAIT);
  };
  const leave = () => { release(); if (!wrong) hide(); };

  const titled = (target: EventTarget | null) => {
    for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
      if (el === held?.el) return held.el;
      // An empty title says that there is nothing to show, as in the browser.
      if (el instanceof HTMLElement && el.hasAttribute('title')) return el.title.trim() && !(el instanceof HTMLIFrameElement) ? el : undefined;
    }
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    mouse = { x: e.clientX, y: e.clientY };
    const el = titled(e.target);
    if (el) hold(el); else leave();
  });
  document.addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY }; }, { passive: true });
  document.documentElement.addEventListener('pointerleave', leave);
  // Somebody who goes through the page with the keyboard gets the hint of a button too.
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement;
    if (el.matches?.(':is(button, a, [tabindex]):focus-visible') && el.title) { mouse = undefined; hold(el); } else if (held && !held.el.matches(':hover')) leave();
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  // The mouse may still be over the same thing, or get there because of this.
  document.addEventListener('scroll', () => { hide(); if (held) wait(WAIT); }, true);
  window.addEventListener('blur', () => { if (box.matches(':popover-open')) hide(); });

  /** The browser says this to every field that it refuses, one after the other. */
  document.addEventListener('invalid', (e) => {
    e.preventDefault();
    const field = e.target as HTMLInputElement;
    if (wrong) return;
    leave();
    wrong = field;
    // Once the browser is done with all of them.
    setTimeout(() => {
      if (wrong !== field || !field.isConnected) return;
      field.scrollIntoView({ block: 'nearest' });
      field.focus();
      show(field, field.validationMessage, true);
      wrong = field;
    });
  }, true);
  document.addEventListener('input', () => { if (wrong) hide(); }, true);
  document.addEventListener('focusout', (e) => { if (wrong && e.target === wrong) hide(); });
}
