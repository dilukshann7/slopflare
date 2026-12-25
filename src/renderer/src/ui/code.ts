import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';

/** The editor's own colours for code are made for white paper. Each one is replaced with a colour that has a value for every theme. */
export const INKS: Record<string, string> = {
  '#708': '--code-word', '#219': '--code-name', '#164': '--code-value', '#a11': '--code-text', '#e40': '--code-text', '#00f': '--code-name', '#30a': '--code-name',
  '#085': '--code-type', '#167': '--code-type', '#256': '--code-type', '#00c': '--code-name', '#940': '--code-note', '#404740': '--code-note', '#f00': '--bad-ink',
};

/** The classes of coloured words, whose names the editor makes up when it starts. */
export const coloured = () => EditorState.create({ extensions: basicSetup }).facet(EditorView.styleModule)
  .flatMap((part) => [...part.getRules().matchAll(/^(\.[^\s.:]+) \{color: (#\w+);\}$/gm)].map(([, name, color]) => [name, color]));

/** Colours of code, and of what the editor shows around it, for every editor of the app. */
export const codeColours = EditorView.theme({
  ...Object.fromEntries(coloured().filter(([, color]) => INKS[color]).map(([name, color]) => [`.cm-line ${name}`, { color: `var(${INKS[color]})` }])),
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
  '.cm-placeholder': { color: 'var(--placeholder)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--code-match)' },
  '.cm-searchMatch': { backgroundColor: 'var(--code-found)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--code-found-now)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent-soft-hover)' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'var(--bad-soft)' },
  '.cm-foldPlaceholder': { border: '1px solid var(--line-strong)', backgroundColor: 'var(--hover)', color: 'var(--ink-2)' },
  '.cm-snippetField': { backgroundColor: 'var(--hover)' },
  '.cm-tooltip': { border: '0', borderRadius: '11px', overflow: 'hidden', backgroundColor: 'var(--float)', color: 'var(--ink)', boxShadow: 'var(--shadow-float)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { background: 'var(--accent-soft)', color: 'var(--ink)' },
  '.cm-panels': { backgroundColor: 'var(--raised)', color: 'var(--ink)', fontFamily: 'var(--sans)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
  '.cm-panel.cm-search': { padding: '8px 34px 8px 10px', fontSize: '13px' },
  '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '6px', marginRight: '10px', fontSize: '12.5px' },
  '.cm-panel.cm-search [name=close]': { top: '8px', right: '8px', width: '24px', height: '24px', fontSize: '18px', color: 'var(--ink-2)', cursor: 'pointer' },
  '.cm-button': { padding: '3px 12px', border: '1px solid var(--line-strong)', borderRadius: '99px', fontSize: '12.5px', color: 'var(--ink)', backgroundImage: 'none', backgroundColor: 'var(--control)', '&:active': { backgroundImage: 'none', backgroundColor: 'var(--control-hover)' } },
  '.cm-textfield': { width: '220px', minHeight: '30px', padding: '3px 10px', border: '1px solid var(--field-line)', borderRadius: '9px', fontSize: '13px', backgroundColor: 'var(--field)' },
});
