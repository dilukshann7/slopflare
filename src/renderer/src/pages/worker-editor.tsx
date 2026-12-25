import { javascript } from '@codemirror/lang-javascript';
import { EditorState, StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, keymap, type DecorationSet } from '@codemirror/view';
import { useQueryClient } from '@tanstack/react-query';
import { basicSetup, EditorView } from 'codemirror';
import { CircleAlert, Copy, FileCode, GitBranchPlus, Info, Lock, RotateCcw, Upload } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, CfError, copy, get, useAction, useApi } from '../lib/api';
import type { WorkerScript } from '../lib/types';
import { useLeaveGuard } from '../lib/leave';
import { same } from '../lib/tunnel';
import { contentUpload, errorPlace, isBundled, notLiveReason, readOnlyReason, readSource, sameSource, type Place, type Source } from '../lib/worker';
import { codeColours } from '../ui/code';
import { ask, Async, Button, Card, Empty } from '../ui/kit';
import { toast } from '../ui/toast';
import { SaveVersion } from './worker-save-version';

export const theme = [codeColours, EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--panel)', color: 'var(--ink)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6', fontVariantLigatures: 'none' },
  '.cm-content': { padding: '10px 0' },
  '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--ink-3)', border: '0', paddingLeft: '6px' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--raised) 50%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink)' },
  '.cm-wrong': { backgroundColor: 'var(--bad-soft)' },
})];

/** Marks the line that Cloudflare complained about, until the text changes there. */
export const setWrong = StateEffect.define<number | null>();
export const wrongLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const effect of tr.effects) if (effect.is(setWrong)) return effect.value === null ? Decoration.none : Decoration.set(Decoration.line({ class: 'cm-wrong' }).range(effect.value));
    return marks.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Says why a change would also put something else live, or null if it would not. */
export async function checkLive(path: string): Promise<string | null> {
  const [versions, live] = await Promise.all([
    get<{ items?: { id: string }[] }>(`${path}/versions`, { per_page: 1 }),
    get<{ deployments: { versions: { version_id: string; percentage: number }[] }[] }>(`${path}/deployments`, { per_page: 1 }),
  ]);
  return notLiveReason(versions.items?.[0]?.id, live.deployments[0]?.versions);
}

interface Draft {
  source: Source;
  edits: Record<string, string>;
}

const isScript = (type: string) => /javascript|json|typescript/.test(type);
export const toDoc = (text: string) => Text.of(text.split(/\r\n?|\n/));
/** The editor works with plain line feeds, so a file with Windows line ends gets them back. */
export const toText = (state: EditorState, original: string) => (/\r\n/.test(original) && !/[^\r]\n/.test(original) ? state.sliceDoc().replaceAll('\n', '\r\n') : state.sliceDoc());

/** Tab indents and Shift+Tab goes back. Ctrl+M gives Tab its usual meaning again. */
export const indent = (back: boolean) => ({ state, dispatch }: EditorView) => {
  if (state.readOnly) return false;
  if (!back && state.selection.ranges.every((r) => r.empty)) {
    dispatch(state.update(state.replaceSelection('  '), { scrollIntoView: true, userEvent: 'input' }));
    return true;
  }
  const lines = new Map<number, string>();
  for (const { from, to } of state.selection.ranges) {
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) lines.set(state.doc.line(n).from, state.doc.line(n).text);
  }
  dispatch({ changes: [...lines].map(([from, text]) => (back ? { from, to: from + /^(\t| {0,2})/.exec(text)![0].length } : { from, insert: '  ' })), userEvent: back ? 'delete.dedent' : 'input.indent' });
  return true;
};

export function WorkerEditor({ path, name, script }: { path: string; name: string; script?: WorkerScript & { has_modules?: boolean } }) {
  const account = useAccount();
  const client = useQueryClient();
  const load = async () => readSource(await call({ path: `${path}/content/v2`, raw: true }), script?.has_modules);
  const query = useApi(['worker-code', account.id, name], load);
  const draftKey = ['worker-draft', account.id, name];
  return (
    <Async query={query} rows={9} needs="Workers Scripts">
      {(source) => source ? <Editor key={name} path={path} name={name} loaded={source} load={load} wrangler={script?.last_deployed_from === 'wrangler'} draft={client.getQueryData<Draft>(draftKey)} keep={(draft) => {
        client.setQueryDefaults(['worker-draft'], { gcTime: Infinity });
        if (draft) client.setQueryData(draftKey, draft);
        else client.removeQueries({ queryKey: draftKey });
      }} /> : <Card><Empty title="This code cannot be shown">It is larger than 8 MB, or it is not text. Use Wrangler to download it.</Empty></Card>}
    </Async>
  );
}

function Editor({ path, name, loaded, load, wrangler, draft, keep }: { path: string; name: string; loaded: Source; load: () => Promise<Source | null>; wrangler: boolean; draft?: Draft; keep: (draft: Draft | null) => void }) {
  const account = useAccount();
  const client = useQueryClient();
  // Edits belong to the code they started from, even if the page loads a newer version in the background.
  const [source, setSource] = useState(draft?.source ?? loaded);
  const [changed, setChanged] = useState<string[]>(Object.keys(draft?.edits ?? {}));
  const [file, setFile] = useState(source.entry ?? source.modules[0].name);
  const [round, setRound] = useState(0);
  const [wrong, setWrongFile] = useState<{ message: string; place: Place | null } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const shown = useRef<{ file: string; view: EditorView }>(null);
  const states = useRef(new Map<string, EditorState>());
  const restored = useRef(draft?.edits ?? {});
  const base = useRef(new Map<string, Text>());
  const jump = useRef<Place | null>(null);
  const noDeploy = readOnlyReason(source);
  // A version keeps the files that are not text, so such a Worker can still be changed that way.
  const versionOnly = !!noDeploy && source.esm && source.modules.some((m) => m.name === source.entry && m.text !== undefined);
  const locked = versionOnly ? null : noDeploy;
  const [saving, setSaving] = useState(false);
  /** The version that has exactly what is in the editor now. */
  const [saved, setSaved] = useState<string | null>(null);
  const module = source.modules.find((m) => m.name === file) ?? source.modules[0];
  const dirty = changed.length > 0;

  const read = (name: string) => {
    const original = source.modules.find((m) => m.name === name)?.text ?? '';
    const state = shown.current?.file === name ? shown.current.view.state : states.current.get(name);
    return state ? toText(state, original) : restored.current[name] ?? original;
  };
  const edits = () => Object.fromEntries(changed.map((name) => [name, read(name)]));
  /** Throws away what was typed, and starts again from other code. */
  const reset = (next: Source) => {
    states.current = new Map();
    base.current = new Map();
    restored.current = {};
    setChanged([]);
    setSaved(null);
    setWrongFile(null);
    setSource(next);
    setRound((n) => n + 1);
  };

  useEffect(() => {
    if (dirty || source === loaded) return;
    if (sameSource(source, loaded)) setSource(loaded);
    else reset(loaded);
  }, [loaded, dirty]);

  const deploy = useAction(async (edited: Record<string, string>) => {
    const [now, unsafe] = await Promise.all([load(), checkLive(path)]);
    if (!now) throw new Error('The current code could not be loaded, so nothing was deployed. Try again.');
    if (!sameSource(now, source) && !(await ask({ title: 'This code was changed elsewhere', body: 'The code on Cloudflare is not the one you started from. Deploying replaces it with yours.', action: 'Replace it' }))) return;
    if (unsafe && !(await ask({ title: 'Put the newest settings live too?', body: `${unsafe} Deploying sends all traffic to your code, together with the variables and bindings of the newest version.`, action: 'Deploy anyway' }))) return;
    const next: Source = { ...source, modules: source.modules.map((m) => ({ ...m, text: edited[m.name] ?? m.text })) };
    setWrongFile(null);
    try {
      await call({ method: 'PUT', path: `${path}/content`, ...contentUpload(source, edited) });
    } catch (e) {
      // Anything else, such as a missing permission or a lost connection, says nothing about the code.
      if (!(e instanceof CfError) || e.denied || e.rejected || e.status < 400 || e.status >= 500) throw e;
      const place = errorPlace(e.message, source.modules.map((m) => m.name));
      setWrongFile({ message: e.message.trim(), place });
      if (place) show(place);
      throw new Error('Cloudflare did not accept the code. Nothing was changed.');
    }
    toast.ok(`${name} deployed`);
    client.setQueryData(['worker-code', account.id, name], next);
    // Whatever was typed in the meantime is not part of this deployment.
    for (const [file, text] of Object.entries(edited)) base.current.set(file, toDoc(text));
    setSource(next);
    setChanged((list) => list.filter((file) => read(file) !== (edited[file] ?? '')));
  }, { refresh: [['worker-deployments', account.id, name], ['worker-versions', account.id, name], ['worker-live', account.id, name], ['workers', account.id]], needs: 'Workers Scripts' });
  const save = async () => {
    if (!dirty || locked || deploy.isPending) return;
    if (versionOnly) return setSaving(true);
    const files = changed.length === 1 ? changed[0] : `${changed.length} files`;
    if (await ask({ title: `Deploy ${name}?`, body: `Your changes to ${files} go live everywhere within seconds.${wrangler ? ' The next deploy from the Wrangler project replaces them.' : ''}`, action: 'Deploy', safe: true })) deploy.mutate(edits());
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  const mark = (place: Place) => {
    const v = shown.current?.view;
    if (!v) return;
    const line = v.state.doc.line(Math.min(place.line, v.state.doc.lines));
    v.dispatch({ selection: { anchor: Math.min(line.from + Math.max(0, (place.column ?? 1) - 1), line.to) }, effects: [setWrong.of(line.from), EditorView.scrollIntoView(line.from, { y: 'center' })] });
    v.focus();
  };
  function show(place: Place) {
    if (place.file === shown.current?.file) return mark(place);
    jump.current = place;
    setFile(place.file);
  }

  useLayoutEffect(() => {
    if (!host.current || module.text === undefined) return;
    const file = module.name;
    const mine = states.current;
    if (!base.current.has(file)) base.current.set(file, toDoc(module.text));
    const state = mine.get(file) ?? EditorState.create({
      doc: toDoc(restored.current[file] ?? module.text),
      extensions: [
        keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (void saveRef.current(), true) }, { key: 'Tab', run: indent(false), shift: indent(true) }]),
        basicSetup, isScript(module.type) ? javascript() : [], theme, wrongLine, EditorState.readOnly.of(!!locked),
        EditorView.contentAttributes.of({ 'aria-label': `Code of ${file}` }),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          setSaved(null);
          const same = u.state.doc.eq(base.current.get(file)!);
          setChanged((list) => (same ? list.filter((n) => n !== file) : list.includes(file) ? list : [...list, file]));
        }),
      ],
    });
    const v = new EditorView({ state, parent: host.current });
    shown.current = { file, view: v };
    if (jump.current) mark(jump.current);
    jump.current = null;
    return () => {
      mine.set(file, v.state);
      shown.current = null;
      v.destroy();
    };
  }, [round, module.name]);

  const unsaved = dirty && !saved;
  const latest = useRef({ unsaved, edits, source });
  latest.current = { unsaved, edits, source };
  const question = { title: 'Leave without deploying?', body: `Your changes to ${name} are not deployed. Leaving discards them.`, action: 'Discard changes' };
  const left = useLeaveGuard(() => latest.current.unsaved, question, { ...question, title: 'Close without deploying?' });
  // Closed without an answer, for example by choosing another account: the changes are there again when this Worker is opened.
  useEffect(() => () => {
    if (latest.current.unsaved && !left.current) keep({ source: latest.current.source, edits: latest.current.edits() });
    else keep(null);
  }, [name]);

  return (
    <Card
      title={<div className="row"><h2>Code</h2><span className="count">{dirty ? (saved ? `Saved as ${saved}, not deployed` : 'Not deployed yet') : source.esm ? '' : 'Service worker format'}</span></div>}
      actions={
        <>
          {!locked && dirty && <Button disabled={deploy.isPending} onClick={async () => {
            if (await ask({ title: 'Undo all changes?', body: 'The code goes back to what is deployed now.', action: 'Undo changes' })) reset(loaded);
          }}><RotateCcw size={13} /> Undo all</Button>}
          <Button disabled={module.text === undefined} onClick={() => copy(read(module.name), `${module.name} copied`)}><Copy size={13} /> Copy</Button>
          {!locked && source.esm && <Button kind={versionOnly ? 'primary' : undefined} disabled={!unsaved || deploy.isPending} title="Keeps your code on Cloudflare without deploying it" onClick={() => setSaving(true)}><GitBranchPlus size={14} /> Save as a version</Button>}
          {!locked && !versionOnly && <Button kind="primary" busy={deploy.isPending} disabled={!dirty} title="Ctrl+S" onClick={save}><Upload size={14} /> Deploy</Button>}
        </>
      }
    >
      <div className="wk-messages">
        {locked && <div className="note-box"><Lock size={15} /><div>{locked}</div></div>}
        {versionOnly && <div className="note-box"><Info size={15} /><div>This Worker contains files that are not text ({source.modules.filter((m) => m.text === undefined).map((m) => m.name).join(', ')}). They would get lost if you deployed from here. Save your changes as a version instead, which keeps them, and send traffic to it under Deployments.</div></div>}
        {!locked && (wrangler || source.modules.some((m) => m.text !== undefined && isBundled(m.text))) && <div className="note-box"><Info size={15} /><div>This code was built from a project, so it can look different from the original files. The next deploy from that project replaces what you change here.</div></div>}
        {wrong && (
          <div className="error-box wk-error" role="alert">
            <CircleAlert size={17} />
            <div className="grow"><strong>Cloudflare did not accept the code</strong><pre>{wrong.message}</pre></div>
            {wrong.place && <Button onClick={() => show(wrong.place!)}>Go to line {wrong.place.line}</Button>}
          </div>
        )}
      </div>
      <div className={`wk-editor ${source.modules.length > 1 ? 'files' : ''}`}>
        {source.modules.length > 1 && (
          <nav className="wk-files" aria-label="Files">
            {source.modules.map((m) => (
              <button key={m.name} aria-current={m.name === module.name ? 'true' : undefined} title={m.name} onClick={() => setFile(m.name)}><FileCode size={14} /><span className="cell">{m.name}</span>{changed.includes(m.name) && <i title="Changed" />}</button>
            ))}
          </nav>
        )}
        {module.text === undefined ? <div className="wk-cm"><Empty title="Not a text file">Use Wrangler to download it.</Empty></div> : <div className="wk-cm" ref={host} />}
      </div>
      {saving && <SaveVersion name={name} source={source} edits={edits()} onSaved={(version, sent) => { if (same(latest.current.edits(), sent)) setSaved(version); }} onClose={() => setSaving(false)} />}
    </Card>
  );
}
