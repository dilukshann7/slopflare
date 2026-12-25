import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const renderer = join(import.meta.dirname, '../../src/renderer');
const file = (path: string) => readFileSync(join(renderer, path), 'utf8').replaceAll('\r\n', '\n');
const styles = file('src/styles.css');
const block = (selector: string) => {
  const start = styles.indexOf(`\n${selector} {\n`);
  expect(start, `${selector} is missing in styles.css`).toBeGreaterThan(-1);
  return Object.fromEntries([...styles.slice(start, styles.indexOf('\n}', start)).matchAll(/^ {2}--([\w-]+): (.+);$/gm)].map(([, name, value]) => [name, value]));
};
const light = block(":root, [data-theme='light']"), dark = block("[data-theme='dark']"), art = block(':root');

/** The contrast of two colours as WCAG 2 defines it. */
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [more, less] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (more + 0.05) / (less + 0.05);
};

const surfaces = ['bg', 'panel', 'raised', 'hover', 'row-hover'];
/** What is written on what. */
const TEXT: [string, string[]][] = [
  ['ink', [...surfaces, 'track', 'control', 'control-hover', 'selected', 'field', 'float', 'accent-soft', 'accent-soft-hover', 'bad-soft', 'warn-soft', 'info-soft', 'link-soft', 'selection', 'code-match', 'code-found', 'code-found-now']],
  ['ink-2', [...surfaces, 'track', 'control', 'field', 'float', 'accent-soft', 'bad-soft', 'warn-soft', 'link-soft', 'selection']],
  ['ink-3', ['bg', 'panel', 'raised', 'hover', 'row-hover', 'field']],
  ['placeholder', ['field']],
  ['on-primary', ['primary', 'primary-hover']],
  ['on-danger', ['danger', 'danger-hover']],
  ['accent', ['panel', 'accent-soft']],
  ['accent-ink', ['panel', 'raised', 'accent-soft', 'accent-soft-hover']],
  ['link', ['bg', 'panel', 'raised', 'link-soft', 'warn-soft', 'bad-soft', 'selection']],
  ['note-ink', ['link-soft']],
  ['bad-ink', ['bg', 'panel', 'raised', 'control', 'float', 'bad-soft', 'selection', 'code-found', 'code-found-now']],
  ['warn-ink', ['panel', 'raised', 'warn-soft']],
  ['info-ink', ['panel', 'info-soft']],
  ...['word', 'value', 'text', 'name', 'type', 'note'].map((kind): [string, string[]] => [`code-${kind}`, ['panel', 'raised', 'field', 'row-hover', 'selection', 'code-match', 'code-found', 'code-found-now']]),
];
/** Marks and edges that say something by themselves. */
const MARKS: [string, string[]][] = [
  ['field-line', ['bg', 'panel', 'raised', 'field']],
  ['switch', ['bg', 'panel', 'raised', 'knob']],
  ['accent', ['bg', 'panel', 'raised', 'hover', 'knob']],
  ['good', ['panel', 'accent-soft']],
  ['warn', ['panel', 'warn-soft']],
  ['bad', ['panel', 'bad-soft']],
  ['idle', ['panel', 'hover']],
  ['series-1', ['panel']],
  ['series-2', ['panel']],
];

describe.each([['light', light], ['dark', dark]])('the %s theme', (name, own) => {
  const low = (pairs: [string, string[]][], least: number) => pairs.flatMap(([on, under]) => under.map((u) => ({ pair: `${on} on ${u}`, is: contrast(own[on], own[u]) }))).filter((p) => !(p.is >= least)).map((p) => `${p.pair}: ${p.is.toFixed(2)}`);
  it('has readable text', () => expect(low(TEXT, 4.5)).toEqual([]));
  it('has visible controls and marks', () => expect(low(MARKS, 3)).toEqual([]));
  it('is drawn by Windows in the same way', () => expect(styles).toMatch(new RegExp(`\\[data-theme='${name}'\\] \\{\\n  color-scheme: ${name};`)));
});

describe('colours', () => {
  it('have a value for each theme', () => {
    const shared = ['mono', 'sans', 'radius', 'ease', 'glide', 'spring'];
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).filter((name) => !shared.includes(name)).sort());
    expect(Object.keys(art).filter((name) => name in light)).toEqual([]);
  });
  it('are readable on the artwork', () => {
    for (const pill of ['pill-1', 'pill-2', 'pill-rest']) for (const color of art[pill].match(/#\w{6}/g)!) expect(contrast(art['on-night'], color), `${pill} ${color}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(art['paper-ink'], art['paper-hover'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(art['on-night'], art.night)).toBeGreaterThanOrEqual(4.5);
  });

  const sources = readdirSync(join(renderer, 'src'), { recursive: true, encoding: 'utf8' }).map((path) => path.replaceAll('\\', '/')).filter((path) => /\.(css|tsx?)$/.test(path)).sort();
  it('are written only where they are defined', () => {
    // The header and the page before the login have the same artwork in both themes, so what lies on it may have colours of its own.
    const onArtwork = /^\.(hero|brand|page-head|crumb|stat-pill|connect-|net-copy)/;
    const words = 'white|black|gr[ae]y|red|green|blue|orange|yellow|purple', written = String.raw`#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b(?!-)|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(`;
    const fixed = new RegExp(String.raw`${written}|(?:color|background|fill|stroke)[\w-]*: ?(?:${words})\b`, 'i');
    const css = sources.filter((path) => path.endsWith('.css')).flatMap((path) => {
      const text = path === 'styles.css' ? styles.slice(styles.indexOf('\n* {')) : file(`src/${path}`);
      return text.split('\n').filter((line) => fixed.test(line) && !onArtwork.test(line.trim())).map((line) => `${path}: ${line.trim()}`);
    });
    expect(css).toEqual([]);
    // In code, only what is drawn: customers choose colours for their own pages. code.ts translates the colours of the editor.
    const drawn = new RegExp(String.raw`(?<![\w-])(?:fill|stroke|[a-z]*color|background[a-z]*|border[a-z]*|[a-z]*shadow)['"]?(?:=|: ?)[{'"\x60]+[^'"\x60]*(?:${written}|\b(?:${words})\b)`, 'i');
    for (const line of ['<path fill="#fff" />', "<i style={{ background: 'linear-gradient(red, blue)' }} />", "{ borderColor: 'rgb(1 2 3)' }", "stopColor={'#123456'}"]) expect(line).toMatch(drawn);
    for (const line of ["{ background_color: '#1f3a5f' }", '<path fill="var(--series-1)" />', "href={'#/zones'}"]) expect(line).not.toMatch(drawn);
    const code = sources.filter((path) => /\.tsx?$/.test(path) && path !== 'ui/code.ts').flatMap((path) => file(`src/${path}`).split('\n').filter((line) => drawn.test(line)).map((line) => `${path}: ${line.trim()}`));
    expect(code).toEqual([]);
  });
  it('are not the only sign of what is chosen, because a contrast theme of Windows draws no backgrounds', () => {
    const forced = styles.slice(styles.indexOf('@media (forced-colors: active)')), listed = /:root :is\((.+?)\):is\(\[aria-selected/.exec(forced)![1].split(', ');
    // The first says it in words, and the second with a number and a heavier font.
    const others = ['.tools-row', '.mv-steps'];
    const css = sources.filter((path) => path.endsWith('.css')).map((path) => file(`src/${path}`)).join('\n').replace(forced, '');
    const chosen = [...new Set([...css.matchAll(/([.\w][\w. -]*?) ?(?::is\()?\[aria-(?:current|selected|pressed)/g)].map(([, name]) => name.trim()))];
    expect(chosen.length).toBeGreaterThan(8);
    expect(chosen.filter((name) => !others.includes(name) && !listed.some((item) => name.endsWith(item) || item.startsWith(`${name} `)))).toEqual([]);
    // Where the button of a choice cannot be seen, its frame shows it.
    for (const [, name] of css.matchAll(/^(\.[\w-]+) input \{[^}]*opacity: 0;/gm)) expect(forced).toContain(`${name} label:has(:checked) { outline: `);
    // What the code editor marks, which code.ts colours.
    for (const name of ['.cm-searchMatch', '.cm-searchMatch-selected', '.cm-tooltip-autocomplete li[aria-selected]']) expect(forced).toMatch(new RegExp(`${name.replace(/[.[\]]/g, '\\$&')}[^{}]* \\{ outline: `));
  });
  it('exist when a file uses them', () => {
    const known = new Set([...Object.keys(light), ...Object.keys(art)]);
    const lost = sources.flatMap((path) => {
      const text = file(`src/${path}`);
      const own = new Set([...text.matchAll(/--([\w-]+)['"]?\]?:/g)].map(([, name]) => name));
      return [...text.matchAll(/var\(--([\w-]+)\)/g)].map(([, name]) => name).filter((name) => !known.has(name) && !own.has(name)).map((name) => `${path}: --${name}`);
    });
    expect([...new Set(lost)]).toEqual([]);
  });
});

it('stands still when Windows shows no animations, also what turns until an answer comes', () => {
  expect(/@media \(prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{([^}]+)\}/.exec(styles)![1]).toContain('animation-iteration-count: 1 !important;');
});

it('covers every colour that the code editor brings along', async () => {
  const { coloured, INKS } = await import('../../src/renderer/src/ui/code');
  // Its class names are made up at the start, so an update of the editor could change how they are found.
  expect(coloured().length).toBeGreaterThan(10);
  expect(coloured().map(([, color]) => color).filter((color) => !INKS[color])).toEqual([]);
  expect(Object.values(INKS).filter((name) => !light[name.slice(2)])).toEqual([]);
});

describe('the choice', () => {
  const store = new Map<string, string>();
  let windows = false, tell: () => void;
  const root = { dataset: {} as Record<string, string> };
  const setDark = vi.fn();
  const screen = {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    matchMedia: () => ({ get matches() { return windows; }, addEventListener: (_: string, listener: () => void) => { tell = listener; } }),
    document: { documentElement: root },
  };
  beforeEach(() => {
    store.clear();
    windows = false;
    root.dataset = {};
    for (const [name, value] of Object.entries({ ...screen, window: { slopflare: { setDark } } })) vi.stubGlobal(name, value);
  });

  it.each([[null, false, 'light'], [null, true, 'light'], ['light', true, 'light'], ['dark', false, 'dark'], ['system', false, 'light'], ['system', true, 'dark'], ['something else', true, 'light']])('%s, with Windows dark: %s, is %s before and after the start', async (saved, isDark, wanted) => {
    if (saved) store.set('theme', saved);
    windows = isDark;
    runInNewContext(file('public/theme.js'), screen);
    expect(root.dataset.theme).toBe(wanted);
    root.dataset = {};
    (await import('../../src/renderer/src/lib/theme')).watchTheme();
    expect(root.dataset.theme).toBe(wanted);
    // The window behind the page has the same colour.
    expect(setDark).toHaveBeenLastCalledWith(wanted === 'dark');
  });
  it('follows Windows only when it was asked to', async () => {
    const { setTheme, watchTheme, theme } = await import('../../src/renderer/src/lib/theme');
    watchTheme();
    setTheme('system');
    windows = true;
    tell();
    expect([theme(), root.dataset.theme]).toEqual(['system', 'dark']);
    setTheme('light');
    tell();
    expect([theme(), root.dataset.theme, store.get('theme')]).toEqual(['light', 'light', 'light']);
  });
  it('is made by a file before the app itself, because the content policy forbids inline scripts', () => {
    const scripts = [...file('index.html').matchAll(/<script([^>]*)>([^<]*)/g)];
    expect(scripts.map(([, attributes, text]) => [/src="([^"]+)"/.exec(attributes)?.[1], /module|defer|async/.test(attributes), text.trim()])).toEqual([['/theme.js', false, ''], ['./src/main.tsx', true, '']]);
  });
});
