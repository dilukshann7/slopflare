import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { useQueryClient } from '@tanstack/react-query';
import { basicSetup, EditorView } from 'codemirror';
import { ChevronLeft, CircleAlert, Copy, ExternalLink, Info, Lock, Pencil, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { bridge, call, CfError, copy, enc, get, getAll, useAction, useApi } from '../lib/api';
import { changeRules, readSnippet, sameRule, SNIPPET_LIMIT, SNIPPET_STARTERS, snippetNameProblem, snippetUpload, type Snippet, type SnippetCode, type SnippetRule } from '../lib/domain';
import { ago, bytes, dateTime, num } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { go, useRoute } from '../lib/route';
import { inWords } from '../lib/rules';
import type { Zone } from '../lib/types';
import { errorPlace, type Place } from '../lib/worker';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { useWhen } from '../ui/rule-when';
import { toast } from '../ui/toast';
import { indent, setWrong, theme, toDoc, toText, wrongLine } from './worker-editor';
import './domain.css';
import './rules.css';
import './workers.css';

const NEEDS = 'Snippets';
/** A phase without fields of its own, so the conditions offer what every request has. */
const PHASE = 'http_request_snippets';
const keyOf = (zone: Zone) => ['snippets', zone.id];
const pathOf = (zone: Zone, name?: string) => `/zones/${zone.id}/snippets${name ? `/${enc(name)}` : ''}`;
const open = (zone: Zone, ...name: string[]) => go('zones', zone.id, 'rules', 'snippets', ...name);
const dashboard = (zone: Zone) => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/rules/snippets`);

const FREE = 'Snippets need the Pro plan or higher, and this domain is on the Free plan.';
const isFree = (zone: Zone) => zone.plan.name.startsWith('Free');

const listSnippets = (zone: Zone) => getAll<Snippet>(pathOf(zone), {}, 25);
const listRules = async (zone: Zone) => (await get<SnippetRule[] | null>(pathOf(zone, 'snippet_rules')).catch((error) => {
  if (error instanceof CfError && error.status === 404) return null;
  throw error;
})) ?? [];

/** Changes one rule. The request replaces the whole list, so it starts from the list as it is at Cloudflare now. */
async function saveRule(zone: Zone, old: SnippetRule | null, next: SnippetRule | null) {
  await call({ method: 'PUT', path: pathOf(zone, 'snippet_rules'), body: { rules: changeRules(await listRules(zone), old, next) } });
}

type Editing = { kind: 'new' } | { kind: 'rule'; name: string; rule?: SnippetRule };

export function Snippets({ zone }: { zone: Zone }) {
  const name = useRoute()[4];
  const key = keyOf(zone);
  const query = useApi(key, async () => {
    const [snippets, rules] = await Promise.all([listSnippets(zone), listRules(zone)]);
    return { snippets, rules };
  });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [gone, setGone] = useState('');
  const rulesOf = (snippet: string) => (query.data?.rules ?? []).filter((r) => r.snippet_name === snippet);

  const toggle = useAction(({ rule, on }: { rule: SnippetRule; on: boolean }) => saveRule(zone, rule, { ...rule, enabled: on }), { success: ({ rule, on }) => `${rule.snippet_name} is ${on ? 'on' : 'off'}`, refresh: [key], needs: NEEDS });
  const remove = useAction(async (snippet: string) => {
    const now = await listRules(zone);
    const mine = now.filter((r) => r.snippet_name === snippet);
    // A rule must not point to a snippet that is gone.
    if (mine.length) await call({ method: 'PUT', path: pathOf(zone, 'snippet_rules'), body: { rules: mine.reduce<SnippetRule[]>((rules, r) => changeRules(rules, r, null), now) } });
    await call({ method: 'DELETE', path: pathOf(zone, snippet) }).catch((error) => {
      throw mine.length && error instanceof CfError ? new CfError([{ code: error.errors[0]?.code, message: `The snippet no longer runs, but it could not be deleted. ${error.message}` }], error.status) : error;
    });
  }, { success: 'Snippet deleted', refresh: [key], needs: NEEDS, onDone: (snippet) => {
    // Its editor goes first, because it would ask about unsaved changes.
    flushSync(() => setGone(snippet));
    leave(['zones', zone.id, 'rules', 'snippets', snippet], 'zones', zone.id, 'rules', 'snippets');
  } });
  const busy = toggle.isPending || remove.isPending;

  const askToggle = async (rule: SnippetRule, on: boolean) => {
    const words = inWords(rule.expression);
    const yes = await ask(on
      ? { title: `Run ${rule.snippet_name} on live traffic?`, body: `It runs within seconds${words ? ` for: ${words}` : ' for every request that its rule matches'}. A mistake in the code can break these pages.`, action: 'Turn on', safe: true }
      : { title: `Stop running ${rule.snippet_name}?`, body: 'Requests that it handled go to your site unchanged. The code and the rule stay here.', action: 'Turn off' });
    if (yes) toggle.mutate({ rule, on });
  };
  const askRemove = async (snippet: string) => {
    const live = rulesOf(snippet).some((r) => r.enabled);
    if (await ask({ title: `Delete the snippet ${snippet}?`, body: `${live ? 'It runs on live traffic now. ' : ''}The code and the rule that runs it are deleted, and cannot be brought back.`, action: 'Delete snippet', typeToConfirm: live ? (snippet.length <= 40 ? snippet : 'delete') : undefined })) remove.mutate(snippet);
  };

  const add = <Button kind="primary" onClick={() => setEditing({ kind: 'new' })}><Plus size={15} /> Add snippet</Button>;
  const free = isFree(zone), toDashboard = <Button onClick={() => dashboard(zone)}><ExternalLink size={14} /> Open the dashboard</Button>;
  const dialogs = (
    <>
      {editing?.kind === 'new' && <NewDialog zone={zone} onClose={() => setEditing(null)} />}
      {editing?.kind === 'rule' && <RuleDialog zone={zone} name={editing.name} rule={editing.rule} onClose={() => setEditing(null)} />}
    </>
  );

  if (name !== undefined && query.data) {
    const one = name === gone ? undefined : query.data.snippets.find((s) => s.snippet_name === name);
    const rules = rulesOf(name);
    return (
      <>
        <button type="button" className="link go snippet-back" onClick={() => open(zone)}><ChevronLeft size={14} /> All snippets</button>
        {one ? (
          <>
            <Card title={<><h2 className="break">{name}</h2><span className="count">Changed {ago(one.modified_on)}</span></>} actions={<Button kind="danger" disabled={busy} onClick={() => askRemove(name)}><Trash2 size={14} /> Delete snippet</Button>}>
              {(rules.length ? rules : [undefined]).map((rule, i) => (
                <div className="setting" key={i}>
                  <div className="grow">
                    <h3>{rule ? 'Runs when' : 'Does not run yet'}</h3>
                    {rule ? <When rule={rule} /> : <p>Choose the requests that it runs for. Until then, visitors do not notice it.</p>}
                  </div>
                  <Button disabled={busy} onClick={() => setEditing({ kind: 'rule', name, rule })}>{rule ? <><Pencil size={14} /> Edit rule</> : 'Choose when it runs'}</Button>
                  {rule && <Switch label={`Run ${name}`} checked={!!rule.enabled} disabled={busy} onChange={(on) => askToggle(rule, on)} />}
                </div>
              ))}
            </Card>
            <CodeCard key={name} zone={zone} name={name} live={rules.some((r) => r.enabled)} />
          </>
        ) : <Card>{query.isFetching ? <div className="loading" role="status" aria-label="Loading"><i /></div> : <Empty title="This snippet does not exist">It may have been deleted.</Empty>}</Card>}
        {dialogs}
      </>
    );
  }
  return (
    <Card title={<><h2>Snippets</h2>{!!query.data?.snippets.length && <span className="count">{num(query.data.snippets.length)}</span>}</>} actions={!!query.data?.snippets.length && add}>
      {free && query.error && !query.error.rejected && !query.data ? <Empty title="No snippets on this plan" action={toDashboard}>{FREE} Cloudflare answered: {query.error.message}</Empty> : <Async query={query} needs={NEEDS}>
        {({ snippets }) => !snippets.length ? (
          <Empty title="No snippets yet" action={<div className="row wrap" style={{ justifyContent: 'center' }}>{add}{free && toDashboard}</div>}>
            A snippet is a little JavaScript that changes requests or answers of your site, without a Worker.{free && ` ${FREE}`}
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="rule-table snippets">
                <thead><tr><th>Name</th><th>Runs when</th><th>Changed</th><th>On</th><th><span className="sr">Change</span></th></tr></thead>
                <tbody>
                  {snippets.flatMap(({ snippet_name, modified_on }) => {
                    const rules = rulesOf(snippet_name);
                    return (rules.length ? rules : [undefined]).map((rule, i) => (
                      <tr key={`${snippet_name} ${i}`} data-off={(rule && !rule.enabled) || undefined}>
                        <td><button className="link break" onClick={() => open(zone, snippet_name)}>{snippet_name}</button></td>
                        <td>{rule ? <When rule={rule} /> : <span className="muted">Does not run yet</span>}</td>
                        <td><span title={dateTime(modified_on)}>{ago(modified_on)}</span></td>
                        <td>{rule && <Switch label={`Run ${snippet_name}`} checked={!!rule.enabled} disabled={busy} onChange={(on) => askToggle(rule, on)} />}</td>
                        <td className="end">
                          <IconButton label={rule ? `Edit the rule of ${snippet_name}` : `Choose when ${snippet_name} runs`} onClick={() => setEditing({ kind: 'rule', name: snippet_name, rule })}><Pencil size={15} /></IconButton>
                          <IconButton label={`Delete ${snippet_name}`} danger disabled={busy} onClick={() => askRemove(snippet_name)}><Trash2 size={15} /></IconButton>
                        </td>
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </div>
            <div className="table-foot"><span>Snippets run on live traffic, for proxied DNS records only. Cloudflare stops one that computes for more than 5 ms.</span></div>
          </>
        )}
      </Async>}
      {dialogs}
    </Card>
  );
}

function When({ rule }: { rule: SnippetRule }) {
  const words = inWords(rule.expression);
  return (
    <>
      <div className={`rule-when ${words ? '' : 'mono'}`} title={rule.expression}>{words ?? rule.expression}</div>
      {rule.description && <div className="small muted break">{rule.description}</div>}
    </>
  );
}

/* ---------- Forms ---------- */

function NewDialog({ zone, onClose }: { zone: Zone; onClose: () => void }) {
  const [name, setName] = useState('');
  const [starter, setStarter] = useState<keyof typeof SNIPPET_STARTERS>('headers');
  const create = useAction(async () => {
    const wanted = name.trim();
    // The same request replaces the code of a snippet that has this name, so the newest list counts.
    const problem = snippetNameProblem(wanted, wanted ? (await listSnippets(zone)).map((s) => s.snippet_name) : []);
    if (problem) throw new Error(problem);
    await call({ method: 'PUT', path: pathOf(zone, wanted), ...snippetUpload({ file: 'main.js', text: SNIPPET_STARTERS[starter].code }) }).catch((error) => {
      throw isFree(zone) && error instanceof CfError && !error.rejected && error.status >= 400 && error.status < 500 ? new Error(`${FREE} Cloudflare answered: ${error.message}`) : error;
    });
  }, { success: 'Snippet added. It does not run yet.', refresh: [keyOf(zone)], onDone: () => { onClose(); open(zone, name.trim()); }, needs: NEEDS, inline: true });
  return (
    <Dialog title="Add snippet" stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }} onSubmit={() => create.mutate()} footer={<><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending}>Add snippet</Button></>}>
      <Field label="Name" hint="Lowercase letters, numbers and underscores. It cannot be changed later."><input className="mono" value={name} placeholder="add_security_headers" spellCheck={false} autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Start with" hint="You change the code in the next step.">
        <select value={starter} onChange={(e) => setStarter(e.target.value as typeof starter)}>
          {Object.entries(SNIPPET_STARTERS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Field>
      <p className="muted">Nothing changes for visitors until you choose when the snippet runs.</p>
      <FormError error={create.error} attempt={create.submittedAt} />
    </Dialog>
  );
}

function RuleDialog({ zone, name, rule, onClose }: { zone: Zone; name: string; rule?: SnippetRule; onClose: () => void }) {
  const when = useWhen({ start: rule?.expression, phase: PHASE, all: 'The snippet runs for every request to this domain, also for pictures and other files.' });
  const [description, setDescription] = useState(rule?.description ?? '');
  const [enabled, setEnabled] = useState(rule ? !!rule.enabled : true);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const options = { refresh: [keyOf(zone)], onDone: onClose, needs: NEEDS, inline: true };
  const save = useAction((next: SnippetRule) => saveRule(zone, rule ?? null, next), { ...options, success: (next) => (next.enabled ? `${name} runs now` : 'Rule saved') });
  const drop = useAction(() => saveRule(zone, rule!, null), { ...options, success: `${name} no longer runs` });
  const busy = save.isPending || drop.isPending;
  const submit = async () => {
    const problem = when.problem();
    setError(problem ?? '');
    setTries((n) => n + 1);
    if (problem) return;
    const next: SnippetRule = { snippet_name: name, expression: when.expression, description: description.trim(), enabled };
    if (rule && sameRule(rule, next)) {
      toast.ok('Nothing was changed');
      return onClose();
    }
    if (!enabled || (await ask({ title: `Run ${name} on live traffic?`, body: `It runs within seconds for: ${inWords(next.expression) ?? next.expression}. A mistake in the code can break these pages.`, action: 'Save and run', safe: true }))) save.mutate(next);
  };
  const askDrop = async () => {
    if (await ask({ title: 'Remove this rule?', body: `${name} no longer runs. Its code stays here.`, action: 'Remove rule' })) drop.mutate();
  };
  return (
    <Dialog
      wide title={rule ? `Edit when ${name} runs` : `Choose when ${name} runs`} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit}
      footer={
        <>
          {rule && <Button kind="danger" className="left" busy={drop.isPending} disabled={busy} onClick={askDrop}>Remove rule</Button>}
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" busy={save.isPending} disabled={busy}>Save rule</Button>
        </>
      }
    >
      <Field label="Note (optional)"><input value={description} placeholder="What this is for" onChange={(e) => setDescription(e.target.value)} /></Field>
      {when.part}
      <div className="row between"><div><div>Run the snippet</div><div className="small muted">On live traffic, as soon as you save.</div></div><Switch label="Run the snippet" checked={enabled} onChange={setEnabled} /></div>
      <FormError error={error || save.error || drop.error} attempt={tries + save.submittedAt + drop.submittedAt} />
    </Dialog>
  );
}

/* ---------- Code ---------- */

function CodeCard({ zone, name, live }: { zone: Zone; name: string; live: boolean }) {
  const load = async () => readSnippet(await call({ path: `${pathOf(zone, name)}/content`, raw: true }));
  const query = useApi(['snippet-code', zone.id, name], load);
  if (!query.data) return <Card title="Code">{query.data === null ? <Empty title="This code cannot be shown" action={<Button onClick={() => dashboard(zone)}><ExternalLink size={14} /> Open the dashboard</Button>}>It is not text.</Empty> : <Async query={query} rows={8} needs={NEEDS}>{() => null}</Async>}</Card>;
  return <Code zone={zone} name={name} live={live} loaded={query.data} load={load} />;
}

const size = (text: string) => new TextEncoder().encode(text).length;

function Code({ zone, name, live, loaded, load }: { zone: Zone; name: string; live: boolean; loaded: SnippetCode; load: () => Promise<SnippetCode | null> }) {
  const client = useQueryClient();
  // Edits belong to the code that they started from, even if the page loads a newer one in the background.
  const [source, setSource] = useState(loaded);
  const [dirty, setDirty] = useState(false);
  const [length, setLength] = useState(() => size(loaded.text));
  const [wrong, setWrongAt] = useState<{ message: string; place: Place | null } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const base = useRef(toDoc(loaded.text));
  const text = () => (editor.current ? toText(editor.current.state, source.text) : source.text);
  const tooLong = length > SNIPPET_LIMIT;

  /** Goes on with other code, and drops what was typed. */
  const start = (next: SnippetCode) => {
    base.current = toDoc(next.text);
    setSource(next);
    setWrongAt(null);
    const v = editor.current;
    v?.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: base.current }, effects: setWrong.of(null) });
  };
  useEffect(() => {
    if (!dirty && (source.text !== loaded.text || source.file !== loaded.file)) start(loaded);
  }, [loaded, dirty]);

  const mark = (place: Place) => {
    const v = editor.current;
    if (!v) return;
    const line = v.state.doc.line(Math.min(place.line, v.state.doc.lines));
    v.dispatch({ selection: { anchor: Math.min(line.from + Math.max(0, (place.column ?? 1) - 1), line.to) }, effects: [setWrong.of(line.from), EditorView.scrollIntoView(line.from, { y: 'center' })] });
    v.focus();
  };
  const deploy = useAction(async (edited: string) => {
    const now = await load();
    if (!now || now.locked) throw new Error('The code at Cloudflare can no longer be changed here, so nothing was deployed. Open the snippet again.');
    if ((now.text !== source.text || now.file !== source.file) && !(await ask({ title: 'This code was changed elsewhere', body: 'The code on Cloudflare is not the one you started from. Deploying replaces it with yours.', action: 'Replace it' }))) return;
    const next = { file: source.file, text: edited };
    setWrongAt(null);
    try {
      await call({ method: 'PUT', path: pathOf(zone, name), ...snippetUpload(next) });
    } catch (e) {
      // Anything else, such as a missing permission or a lost connection, says nothing about the code.
      if (!(e instanceof CfError) || e.denied || e.rejected || e.status < 400 || e.status >= 500) throw e;
      const place = errorPlace(e.message, [source.file]);
      setWrongAt({ message: e.message.trim(), place });
      if (place) mark(place);
      throw new Error('Cloudflare did not accept the code. Nothing was changed.');
    }
    toast.ok(live ? `${name} deployed` : `${name} saved`);
    client.setQueryData(['snippet-code', zone.id, name], next);
    // Whatever was typed in the meantime is not part of this.
    base.current = toDoc(edited);
    setSource(next);
    setDirty(!editor.current?.state.doc.eq(base.current));
  }, { refresh: [keyOf(zone)], needs: NEEDS });
  const save = async () => {
    if (!dirty || source.locked || deploy.isPending) return;
    if (tooLong) return toast.error('The code is too long. Cloudflare accepts 32 KB for one snippet.');
    if (!live || (await ask({ title: `Deploy ${name}?`, body: 'Your changes run on live traffic within seconds. A mistake can break the pages that the snippet runs for.', action: 'Deploy', safe: true }))) deploy.mutate(text());
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useLayoutEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: base.current,
        extensions: [
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (void saveRef.current(), true) }, { key: 'Tab', run: indent(false), shift: indent(true) }]),
          basicSetup, javascript(), theme, wrongLine, EditorState.readOnly.of(!!loaded.locked),
          EditorView.contentAttributes.of({ 'aria-label': `Code of ${name}` }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            setDirty(!u.state.doc.eq(base.current));
            setLength(size(u.state.sliceDoc()));
          }),
        ],
      }),
    });
    editor.current = v;
    return () => {
      editor.current = null;
      v.destroy();
    };
  }, []);

  const question = { title: 'Leave without saving?', body: `Your changes to ${name} are not at Cloudflare yet. Leaving discards them.`, action: 'Discard changes' };
  const latest = useRef(dirty);
  latest.current = dirty;
  useLeaveGuard(() => latest.current, question, { ...question, title: 'Close without saving?' });

  return (
    <Card
      title={<div className="row"><h2>Code</h2><span className="count">{dirty ? (live ? 'Not deployed yet' : 'Not saved yet') : bytes(length)}</span></div>}
      actions={
        <>
          {dirty && <Button disabled={deploy.isPending} onClick={async () => {
            if (await ask({ title: 'Undo all changes?', body: 'The code goes back to what is at Cloudflare now.', action: 'Undo changes' })) start(loaded);
          }}><RotateCcw size={13} /> Undo all</Button>}
          <Button onClick={() => copy(text(), 'Code copied')}><Copy size={13} /> Copy</Button>
          {source.locked ? <Button onClick={() => dashboard(zone)}><ExternalLink size={14} /> Open the dashboard</Button> : <Button kind="primary" busy={deploy.isPending} disabled={!dirty || tooLong} title="Ctrl+S" onClick={save}><Upload size={14} /> {live ? 'Deploy' : 'Save code'}</Button>}
        </>
      }
    >
      <div className="wk-messages">
        {source.locked && <div className="note-box"><Lock size={15} /><div>{source.locked}</div></div>}
        {tooLong && <div className="note-box"><Info size={15} /><div>The code has {bytes(length)}. Cloudflare accepts 32 KB for one snippet. A Worker can be larger.</div></div>}
        {wrong && (
          <div className="error-box wk-error" role="alert">
            <CircleAlert size={17} />
            <div className="grow"><strong>Cloudflare did not accept the code</strong><pre>{wrong.message}</pre></div>
            {wrong.place && <Button onClick={() => mark(wrong.place!)}>Go to line {wrong.place.line}</Button>}
          </div>
        )}
      </div>
      <div className="wk-editor"><div className="wk-cm" ref={host} /></div>
    </Card>
  );
}
