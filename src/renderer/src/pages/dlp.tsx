import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, CircleAlert, Info, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { ChosenFile } from '../../../shared/types';
import { SECTIONS } from '../data/resources';
import { CONFIDENCE, DATASET_STATUS, datasets, dlpProfiles, profileSettings } from '../data/zerotrust';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { bytes, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { changedSince, editBody, type Form, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { canUpload, ENTRY_KINDS, entriesOf, entryKind, isWorking, matchesQuestion, patternProblem, predefinedBody, profileBody, profileCondition, type Entry } from '../lib/zerotrust';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, ErrorBox, Field, FormError, IconButton, Page, SearchBox, Segmented, Switch } from '../ui/kit';
import { Figures, Tile } from '../ui/figures';
import { FormDialog, ResourceCard, useResource } from '../ui/resource';
import { usePolling } from './compute-parts';
import './zerotrust.css';

const PAGE = 'dlp';
const NEEDS = 'Zero Trust';
const gatewayRules = SECTIONS.gateway[0];
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** The dashboard has no address for these pages that Cloudflare documents, so it opens at the start of Zero Trust. */
export const OpenZeroTrust = () => <Button onClick={() => bridge.openExternal('https://one.dash.cloudflare.com/')}><ArrowUpRight size={14} /> Open Zero Trust</Button>;

export function DataLossPrevention({ tab, id }: { tab?: string; id?: string }) {
  if (id && tab === dlpProfiles.id) return <Profile key={id} id={id} />;
  if (id && tab === datasets.id) return <Dataset key={id} id={id} />;
  const shown = tab === datasets.id || tab === 'settings' ? tab : dlpProfiles.id;
  return (
    <Page title="Data loss prevention" part={shown === dlpProfiles.id ? undefined : shown === datasets.id ? datasets.title : 'Settings'} actions={<OpenZeroTrust />}>
      <Segmented label="Show" value={shown} onChange={(t) => go(PAGE, t)} options={[[dlpProfiles.id, dlpProfiles.title], [datasets.id, datasets.title], ['settings', 'Settings']]} />
      {shown === dlpProfiles.id && (
        <div className="note-box">
          <Info size={16} />
          <div>A profile only finds data. A Gateway policy for web requests decides what happens then: it blocks the request, or allows and logs it. <button className="link go" onClick={() => go('gateway', gatewayRules.id)}>Open Gateway policies</button></div>
        </div>
      )}
      {shown === 'settings' ? <Settings /> : <ResourceCard key={shown} def={shown === datasets.id ? datasets : dlpProfiles} place={[PAGE, shown]} />}
    </Page>
  );
}

/* ---------- One profile ---------- */

const CHANGED = 'This profile was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.';
/** `old` is the item as it was when its form opened. The list is loaded again meanwhile, and the form does not follow. */
type Opened = { kind: 'settings'; old: Row } | { kind: 'existing' } | { kind: 'pattern'; old?: Entry };
type Change = { done: string; run: (now: Row) => Promise<unknown> };

function Profile({ id }: { id: string }) {
  const account = useAccount();
  const base = `/accounts/${account.id}/dlp`;
  const { query, key, reload } = useResource(dlpProfiles);
  const row = query.data?.rows.find((r) => r.id === id);
  const own = row?.type === 'custom';
  const rules = useResource(gatewayRules).query.data?.rows;
  const policies = policiesOf(rules ?? [], id);
  const [dialog, setDialog] = useState<Opened | null>(null);
  const showing = useRef(dialog);
  showing.current = dialog;
  const close = () => setDialog(null);
  const refresh = [key, ['dlp-entries', account.id], ['dlp-limits', account.id]];

  /** Changes are based on what Cloudflare has now, not on what this page loaded earlier. */
  const fresh = async () => {
    const now = (await reload()).rows.find((r) => r.id === id);
    if (!now) throw new Error('This profile no longer exists. It may have been deleted elsewhere.');
    return now;
  };
  const change = useAction(async ({ run }: Change) => run(await fresh()), { success: (c) => c.done, refresh, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path: `${base}/profiles/custom/${enc(id)}` }), { success: 'Profile deleted', refresh, needs: NEEDS, onDone: () => leave([PAGE, dlpProfiles.id, id], PAGE, dlpProfiles.id) });

  /** Sends the whole profile back, with other borrowed entries. */
  const putShared = (now: Row, shared: Row[]) => call({ method: 'PUT', path: `${base}/profiles/custom/${enc(id)}`, body: profileBody({ ...editBody([], {}, now, dlpProfiles.edit!), shared_entries: shared }, { row: now }) });
  const find = (now: Row, entry: Entry) => {
    const found = entriesOf(now).find((e) => e.id === entry.id);
    if (!found) throw new Error(`“${entry.name}” is no longer part of this profile.`);
    return found;
  };
  const turn = async (entry: Entry & { shared: boolean }, on: boolean) => {
    if (!on && !(await ask({ title: `Stop looking for “${entry.name}”?`, body: 'Policies with this profile no longer notice it, so it can leave your network.', action: 'Turn off' }))) return;
    change.mutate({ done: `${entry.name} is ${on ? 'on' : 'off'}`, run: async (now) => {
      const current = find(now, entry);
      if (own && current.shared) return putShared(now, (now.shared_entries as Row[]).map((e) => (e.id === entry.id ? { ...e, enabled: on } : e)));
      if (!own || current.type === 'predefined') return call({ method: 'PUT', path: `${base}/entries/predefined/${enc(entry.id)}`, body: { enabled: on } });
      return call({ method: 'PUT', path: `${base}/entries/custom/${enc(entry.id)}`, body: { name: current.name, description: current.description ?? undefined, pattern: current.pattern, enabled: on } });
    } });
  };
  const drop = async (entry: Entry & { shared: boolean }) => {
    const text = entry.shared ? 'It stays available for other profiles. Policies with this profile no longer notice it.' : 'It is deleted. Policies with this profile no longer notice it, so it can leave your network.';
    if (!(await ask({ title: `${entry.shared ? 'Take out' : 'Delete'} “${entry.name}”?`, body: text, action: entry.shared ? 'Take out' : 'Delete' }))) return;
    change.mutate({ done: `${entry.name} ${entry.shared ? 'taken out' : 'deleted'}`, run: async (now) => (find(now, entry).shared ? putShared(now, (now.shared_entries as Row[]).filter((e) => e.id !== entry.id)) : call({ method: 'DELETE', path: `${base}/entries/${enc(entry.id)}` })) });
  };
  const saveSettings = useAction(async ({ old, body }: { old: Row; body: Row }) => {
    const now = await fresh();
    if (changedSince(old, now, body, own ? dlpProfiles.edit! : {})) throw new Error(CHANGED);
    await call(own ? { method: 'PUT', path: `${base}/profiles/custom/${enc(id)}`, body } : { method: 'PUT', path: `${base}/profiles/predefined/${enc(id)}/config`, body: predefinedBody(now, body) });
  }, { success: 'Changes saved', refresh, needs: NEEDS, inline: () => showing.current?.kind === 'settings', onDone: () => setDialog((now) => (now?.kind === 'settings' ? null : now)) });
  const fields = own ? dlpProfiles.fields! : profileSettings;
  const settingsBody = (form: Form, old: Row) => {
    const body = editBody(fields, form, old, own ? dlpProfiles.edit! : { keep: profileSettings.map((f) => f.path) });
    if (own) return profileBody(body, { row: old });
    predefinedBody(old, body);
    return body;
  };

  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: dlpProfiles.title, onClick: () => go(PAGE) }} sub={row?.description && <span className="break">{row.description}</span>} actions={row && row.type !== 'integration' ? <Button onClick={() => setDialog({ kind: 'settings', old: row })}><Pencil size={14} /> Edit</Button> : row && <OpenZeroTrust />}>
      <Async query={query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This profile no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            <Entries
              row={row} busy={change.isPending} onTurn={turn} onDrop={own ? drop : undefined} onEdit={(old) => setDialog({ kind: 'pattern', old })}
              actions={own && <><Button onClick={() => setDialog({ kind: 'existing' })}>Add existing</Button><Button kind="primary" onClick={() => setDialog({ kind: 'pattern' })}><Plus size={15} /> Add pattern</Button></>}
            />
            <Policies id={id} />
            <Card title="Settings">
              <div className="setting"><div className="grow"><h3>Matches that are allowed</h3><p>How many matches one file or request may have before a policy acts</p></div><b>{num(row.allowed_match_count ?? 0)}</b></div>
              <div className="setting"><div className="grow"><h3>Confidence</h3><p>How sure Cloudflare has to be that a match is real</p></div><b>{CONFIDENCE.find(([value]) => value === (row.confidence_threshold ?? 'low'))?.[1].split(':')[0] ?? String(row.confidence_threshold).replace('_', ' ')}</b></div>
              <div className="setting"><div className="grow"><h3>Try it out</h3><p>The dashboard has a test scan for a text or a file. The API does not offer it</p></div><OpenZeroTrust /></div>
              {own && <div className="setting"><div className="grow"><h3>Delete this profile</h3><p>Its own patterns and words are deleted with it. Word lists stay</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => {
                if (await ask({ title: `Delete the profile ${row.name}?`, body: policies.length ? `${policies.length === 1 ? 'The Gateway policy' : 'The Gateway policies'} ${policies.map((r) => `“${r.name}”`).join(', ')} no longer ${policies.length === 1 ? 'finds' : 'find'} its data, so it can leave your network.` : dlpProfiles.remove!.warning as string, action: 'Delete profile', typeToConfirm: row.name })) remove.mutate();
              }}><Trash2 size={14} /> Delete profile</Button></div>}
            </Card>
          </div>
        )}
      </Async>
      {row && dialog?.kind === 'settings' && (
        <FormDialog title={`Edit ${dialog.old.name}`} action="Save" mode="edit" json={own} fields={fields} row={dialog.old} body={(form) => settingsBody(form, dialog.old)} send={(body) => saveSettings.mutateAsync({ old: dialog.old, body: body as Row })} onClose={close} confirm={matchesQuestion} />
      )}
      {row && dialog?.kind === 'pattern' && <PatternDialog base={base} profile={id} old={dialog.old} taken={entriesOf(row).map((e) => e.name)} load={async (old) => find(await fresh(), old)} refresh={refresh} onClose={close} />}
      {row && dialog?.kind === 'existing' && <ExistingDialog base={base} row={row} save={async (added) => { const now = await fresh(); const has = new Set(entriesOf(now).map((e) => e.id)); await putShared(now, [...(now.shared_entries ?? []), ...added.filter((e) => !has.has(e.id)).map((e) => ({ id: e.id, enabled: true }))]); }} refresh={refresh} onClose={close} />}
    </Page>
  );
}

const SHOWN = 100;

/** What a profile looks for. */
function Entries({ row, busy, actions, onTurn, onDrop, onEdit }: { row: Row; busy: boolean; actions: ReactNode; onTurn: (e: Entry & { shared: boolean }, on: boolean) => void; onDrop?: (e: Entry & { shared: boolean }) => void; onEdit: (e: Entry) => void }) {
  const [text, setText] = useState('');
  const all = entriesOf(row), words = text.trim().toLowerCase();
  const shown = all.filter((e) => [e.name, e.pattern?.regex, ...(e.word_list ?? [])].some((v) => v?.toLowerCase().includes(words)));
  const on = all.filter((e) => e.enabled).length;
  return (
    <Card title={<><h2>What it looks for</h2>{all.length > 0 && <span className="count">{on === all.length ? num(on) : `${num(on)} of ${num(all.length)} on`}</span>}</>} actions={<>{all.length > 8 && <SearchBox value={text} onChange={setText} placeholder="Find an entry" />}{actions}</>}>
      {!all.length ? <Empty title="This profile finds nothing yet">Add a pattern, such as the form of your customer numbers, or something that exists already: a word list, or one of Cloudflare’s own entries.</Empty>
        : !shown.length ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => setText('')}>Clear filter</Button>} /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Kind</th><th>Finds</th><th>On</th>{onDrop && <th><span className="sr">Actions</span></th>}</tr></thead>
              <tbody>
                {shown.slice(0, SHOWN).map((e) => (
                  <tr key={e.id}>
                    <td><div className="cell" title={e.name}>{e.name}</div>{(e.description || e.variant?.description) && <div className="small faint cell" title={e.description || e.variant?.description}>{e.description || e.variant?.description}</div>}</td>
                    <td className="muted">{entryKind(e)}</td>
                    <td><Finds entry={e} /></td>
                    <td>{(e.type === 'word_list' && !e.shared) || row.type === 'integration' ? (e.enabled ? 'Yes' : 'No') : <Switch label={`Look for ${e.name}`} checked={e.enabled} disabled={busy} onChange={(next) => onTurn(e, next)} />}</td>
                    {onDrop && (
                      <td className="end">
                        {!e.shared && e.pattern && <IconButton label={`Edit ${e.name}`} onClick={() => onEdit(e)}><Pencil size={15} /></IconButton>}
                        <IconButton label={`${e.shared ? 'Take out' : 'Delete'} ${e.name}`} danger disabled={busy} onClick={() => onDrop(e)}><Trash2 size={15} /></IconButton>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {shown.length > SHOWN && <div className="table-foot"><span>Showing {SHOWN} of {num(shown.length)}. Filter the list to find the others.</span></div>}
    </Card>
  );
}

function Finds({ entry: e }: { entry: Entry }) {
  if (e.pattern) return <div className="cell mono" title={e.pattern.regex}>{e.pattern.regex}</div>;
  if (e.word_list) return <div className="cell" title={e.word_list.slice(0, 50).join('\n')}>{e.word_list.slice(0, 3).join(', ')}{e.word_list.length > 3 && ` and ${num(e.word_list.length - 3)} more`}</div>;
  if (e.type === 'exact_data') return <button className="link" onClick={() => go(PAGE, datasets.id)}>The words of this list</button>;
  return <span className="faint">Set by Cloudflare</span>;
}

/** Which Gateway policies use a profile. Without one, nothing happens. */
/** The Gateway policies that name this profile. */
const policiesOf = (rules: Row[], id: string) => rules.filter((r) => String(r.traffic ?? '').includes(id));

function Policies({ id }: { id: string }) {
  const { query } = useResource(gatewayRules);
  const condition = profileCondition(id);
  return (
    <Card title="Gateway policies with this profile" actions={<Button onClick={() => go('gateway', gatewayRules.id)}>Open Gateway policies</Button>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {({ rows }) => {
          const using = policiesOf(rows, id);
          return (
            <>
              {!using.length ? <div className="zt-pad"><b>No policy uses this profile yet, so nothing is blocked or logged</b></div> : using.map((r) => (
                <div className="setting" key={r.id}><div className="grow"><h3>{r.name}</h3>{r.description && <p>{r.description}</p>}</div>{r.enabled ? <Badge status={r.action} /> : <Badge status="off" />}</div>
              ))}
              {!using.some((r) => r.enabled) && (
                <div className="zt-pad stack tight">
                  <p className="muted">Add a policy for web requests with this condition. The action Block stops the request, and Allow only logs it. Gateway has to be able to look into encrypted traffic, which is called TLS decryption and is turned on in the dashboard.</p>
                  <div className="row inset"><code className="mono break grow">{condition}</code><CopyButton label="Copy condition" text={condition} /></div>
                </div>
              )}
            </>
          );
        }}
      </Async>
    </Card>
  );
}

function PatternDialog({ base, profile, old, taken, load, refresh, onClose }: { base: string; profile: string; old?: Entry; taken: string[]; load: (old: Entry) => Promise<Entry>; refresh: unknown[][]; onClose: () => void }) {
  const [name, setName] = useState(old?.name ?? ''), [note, setNote] = useState(old?.description ?? ''), [regex, setRegex] = useState(old?.pattern?.regex ?? '');
  const [tried, setTried] = useState({ text: '', attempt: 0 });
  const [good, setGood] = useState<string>();
  const problem = (whole: boolean) => (whole && !name.trim() ? 'Name is required.' : whole && name.trim() !== old?.name && taken.includes(name.trim()) ? 'This profile already has an entry with this name.' : patternProblem(regex));
  /** Cloudflare may answer that a pattern is not valid, or refuse the request. */
  const validate = async () => {
    const { valid } = await call<{ valid: boolean }>({ method: 'POST', path: `${base}/patterns/validate`, body: { regex } }).then((r) => r.result!);
    if (!valid) throw new Error('Cloudflare does not accept this pattern. It may have a mistake, or match a text without an end.');
  };
  const check = useAction(validate, { needs: NEEDS, inline: true, onDone: () => setGood(regex) });
  const save = useAction(async () => {
    await validate();
    const body = { name: name.trim(), description: note.trim() || (old?.description ? '' : undefined), enabled: old?.enabled ?? true, pattern: { regex } };
    if (!old) return call({ method: 'POST', path: `${base}/entries`, body: { ...body, profile_id: profile } });
    const now = await load(old);
    if ((['name', 'description', 'enabled'] as const).some((k) => (now[k] ?? '') !== (old[k] ?? '')) || now.pattern?.regex !== old.pattern?.regex) throw new Error('This pattern was changed elsewhere after you opened it. Close this window and open it again.');
    return call({ method: 'PUT', path: `${base}/entries/custom/${enc(old.id)}`, body: { ...body, pattern: { ...now.pattern, regex } } });
  }, { success: old ? 'Changes saved' : 'Pattern added', refresh, needs: NEEDS, inline: true, onDone: onClose });
  /** Not while it is being saved: only this window shows a refusal. */
  const close = () => { if (!save.isPending) onClose(); };
  const act = (whole: boolean) => {
    const text = problem(whole) ?? '';
    setTried((t) => ({ text, attempt: t.attempt + 1 }));
    setGood(undefined);
    check.reset();
    save.reset();
    if (text) return;
    if (!whole) return check.mutate();
    if (old && old.name === name.trim() && (old.description ?? '') === note.trim() && old.pattern?.regex === regex) return onClose();
    save.mutate();
  };
  return (
    <Dialog title={old ? `Edit ${old.name}` : 'Add pattern'} onClose={close} onSubmit={() => act(true)} footer={<><Button className="left" busy={check.isPending} onClick={() => act(false)}>Check pattern</Button><Button disabled={save.isPending} onClick={close}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{old ? 'Save' : 'Add pattern'}</Button></>}>
      <Field label="Name"><input value={name} placeholder="Customer number" onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Pattern" hint="A regular expression as in Rust. Instead of * and +, say how often: [0-9]{8,10}. A match can have up to 1,024 bytes."><textarea className="mono" rows={3} spellCheck={false} value={regex} placeholder="KD-[0-9]{6}" onChange={(e) => { setRegex(e.target.value); setGood(undefined); }} /></Field>
      <Field label="Description (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {good === regex && good && <p role="status" className="zt-good">Cloudflare accepts this pattern.</p>}
      <p className="small muted">This checks the pattern itself. To try it on a text, use the test scan in the <button type="button" className="link" onClick={() => bridge.openExternal('https://one.dash.cloudflare.com/')}>dashboard</button>.</p>
      <FormError error={tried.text || save.error || check.error} attempt={tried.attempt} />
    </Dialog>
  );
}

/** Word lists, and entries that Cloudflare has made. */
function ExistingDialog({ base, row, save, refresh, onClose }: { base: string; row: Row; save: (entries: Entry[]) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }) {
  const account = useAccount();
  const [text, setText] = useState(''), [chosen, setChosen] = useState<string[]>([]), [kind, setKind] = useState(''), [attempt, setAttempt] = useState(0);
  const query = useApi(['dlp-entries', account.id], () => get<(Entry & { deprecated?: boolean })[]>(`${base}/entries`));
  const has = new Set(entriesOf(row).map((e) => e.id));
  // Patterns and words that belong to another profile are not for sharing.
  const all = (query.data ?? []).filter((e) => !has.has(e.id) && !e.deprecated && !(['custom', 'word_list'].includes(e.type ?? 'custom') && e.profile_id));
  const kinds = [...new Set(all.map((e) => e.type ?? 'custom'))];
  const words = text.trim().toLowerCase();
  const shown = all.filter((e) => (!kind || e.type === kind) && e.name.toLowerCase().includes(words));
  const add = useAction(() => save(all.filter((e) => chosen.includes(e.id))), { success: `${plural(chosen.length, 'entry', 'entries')} added`, refresh, needs: NEEDS, inline: true, onDone: onClose });
  const close = () => { if (!add.isPending) onClose(); };
  return (
    <Dialog title="Add existing entries" onClose={close} onSubmit={() => { setAttempt(attempt + 1); if (chosen.length) add.mutate(); }} footer={<><Button disabled={add.isPending} onClick={close}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending}>{chosen.length ? `Add ${num(chosen.length)}` : 'Add'}</Button></>}>
      <p className="muted">Word lists, and entries that Cloudflare has made. Some of them need a larger Zero Trust plan.</p>
      <div className="zt-find">
        <SearchBox value={text} onChange={setText} placeholder="Find an entry" />
        {kinds.length > 1 && <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{kinds.map((k) => <option key={k} value={k}>{ENTRY_KINDS[k] ?? k}</option>)}</select>}
      </div>
      <Async query={query} bare needs={NEEDS}>
        {() => (
          <div className="checks zt-entries" role="group" aria-label="Entries">
            {!shown.length ? <span className="hint">{all.length ? 'Nothing matches.' : 'There is nothing to add.'}</span> : shown.slice(0, SHOWN).map((e) => (
              <label key={e.id}><input type="checkbox" checked={chosen.includes(e.id)} onChange={() => setChosen((c) => (c.includes(e.id) ? c.filter((x) => x !== e.id) : [...c, e.id]))} /> <span className="grow break">{e.name}</span><span className="small faint">{entryKind(e)}</span></label>
            ))}
            {shown.length > SHOWN && <span className="hint">{num(shown.length - SHOWN)} more. Search for them by name.</span>}
          </div>
        )}
      </Async>
      <FormError error={add.error ?? (attempt && !chosen.length ? 'Choose at least one entry.' : null)} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- One word list ---------- */

const STATUS_NOTE: Record<string, string> = { empty: 'Upload a file, so that profiles can find something', uploading: 'The file is on its way', pending: 'Cloudflare will start soon', processing: 'Cloudflare is reading the file', failed: 'Cloudflare could not use the file', complete: 'Profiles find these words' };

function Dataset({ id }: { id: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/dlp/datasets/${enc(id)}`;
  const { query, key } = useResource(datasets);
  const row = query.data?.rows.find((r) => r.id === id);
  const refresh = [key, ['dlp-entries', account.id], ['dlp-limits', account.id]];
  const [problem, setProblem] = useState<Error | null>(null);

  const upload = useAction(async (file: ChosenFile) => {
    // Every file is a new version. The number for it comes from Cloudflare.
    const { version } = (await call<{ version: number }>({ method: 'POST', path: `${path}/upload` })).result!;
    const res = await bridge.uploadFile(file.id, `${path}/upload/${version}`);
    if (!res.ok) throw new CfError(res.errors, res.status);
  }, { success: 'File sent. Cloudflare is reading it', refresh, needs: NEEDS, inline: true });
  // Right after an upload the list can still count as empty.
  usePolling(`dataset/${id}`, isWorking(row?.status) || (upload.isSuccess && row?.status === 'empty'), 4000, query.refetch);
  const choose = async () => {
    setProblem(null);
    upload.reset();
    try {
      const file = await bridge.chooseFile(['txt', 'csv']);
      if (!file || !row) return;
      if (!file.size) throw new Error(`The file ${file.name} is empty.`);
      const replaces = row.num_cells > 0 ? `The ${plural(row.num_cells, 'word')} in this list are replaced by the ones in the file.` : 'Its words become the content of this list.';
      if (await ask({ title: `Upload ${file.name}?`, body: <>{replaces} The file has to have one word or phrase per line and no title line. It has {bytes(file.size)}, and Cloudflare stores it as readable text.</>, action: 'Upload file', safe: !row.num_cells })) upload.mutate(file);
    } catch (e) {
      setProblem(e as Error);
    }
  };
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Word list deleted', refresh, needs: NEEDS, onDone: () => leave([PAGE, datasets.id, id], PAGE, datasets.id) });
  const versions = [...((row?.uploads ?? []) as Row[])].sort((a, b) => b.version - a.version);

  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: datasets.title, onClick: () => go(PAGE, datasets.id) }} sub={row?.description && <span className="break">{row.description}</span>} actions={row && canUpload(row) ? <Button busy={upload.isPending} disabled={isWorking(row.status)} onClick={choose}><Upload size={14} /> Upload file</Button> : row && <OpenZeroTrust />}>
      <Async query={query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This word list no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            {problem && <div className="error-box bare" role="alert"><CircleAlert size={17} /><div className="grow"><strong>Choose another file</strong><div className="muted small">{problem.message}</div></div></div>}
            {upload.error && <ErrorBox error={upload.error} bare needs={NEEDS} />}
            {!canUpload(row) && <div className="note-box"><Info size={16} /><div>This is an exact match list. Its data is encrypted on your computer before the upload, which only the dashboard and Cloudflare’s own tool can do.</div></div>}
            <div className="tiles">
              <Tile label="Words" value={num(row.num_cells)} note={row.columns?.length > 1 ? `In ${plural(row.columns.length, 'column')}` : undefined} />
              <Tile label="Status" value={DATASET_STATUS[row.status] ?? row.status} note={STATUS_NOTE[row.status]} />
              <Tile label="Capital letters" value={row.case_sensitive ? 'Count' : 'Ignored'} note={row.case_sensitive ? 'Only the same spelling is found' : 'Both spellings are found'} />
            </div>
            <Card title={<><h2>Versions</h2>{versions.length > 0 && <span className="count">{num(versions.length)}</span>}</>}>
              {!versions.length ? <Empty title="No file yet" action={canUpload(row) && <Button kind="primary" busy={upload.isPending} onClick={choose}><Upload size={14} /> Upload file</Button>}>A text file with one word or phrase per line and no title line. Every upload replaces the words before it.</Empty> : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Version</th><th className="num">Words</th><th>Status</th></tr></thead>
                    <tbody>{versions.map((v) => <tr key={v.version}><td>{v.version}{v === versions[0] && <span className="muted"> (newest)</span>}</td><td className="num">{num(v.num_cells)}</td><td><Badge status={v.status} label={DATASET_STATUS[v.status]} /></td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card title="Settings">
              <div className="setting"><div className="grow"><h3>Use it in a profile</h3><p>Open a profile of your own and choose “Add existing” there</p></div><Button onClick={() => go(PAGE)}>Open profiles</Button></div>
              <div className="setting"><div className="grow"><h3>Created</h3></div><span>{dateTime(row.created_at)}</span></div>
              <div className="setting"><div className="grow"><h3>Delete this list</h3><p>All of its versions are deleted</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => {
                if (await ask({ title: `Delete the word list ${row.name}?`, body: datasets.remove!.warning as string, action: 'Delete word list', typeToConfirm: row.name })) remove.mutate();
              }}><Trash2 size={14} /> Delete list</Button></div>
            </Card>
          </div>
        )}
      </Async>
    </Page>
  );
}

/* ---------- Settings of the account ---------- */

interface Limits { max_custom_regex_entries: number; used_custom_regex_entries: number; max_dataset_cells: number; used_dataset_cells: number }

function Settings() {
  const account = useAccount();
  const client = useQueryClient();
  const path = `/accounts/${account.id}/dlp/settings`, key = ['dlp-settings', account.id];
  const query = useApi(key, () => get<Row>(path));
  const limits = useApi(['dlp-limits', account.id], () => get<Limits>(`/accounts/${account.id}/dlp/limits`));
  const save = useAction(async (body: Row) => { client.setQueryData(key, (await call<Row>({ method: 'PATCH', path, body })).result); }, { success: 'Saved', refresh: [key], needs: NEEDS });
  const turn = async (name: 'ocr' | 'ai_context_analysis', on: boolean) => {
    const question = name === 'ocr'
      ? !on && { title: 'Stop reading text in pictures?', body: 'Policies no longer notice data in pictures, so it can leave your network that way.', action: 'Turn off' }
      : on ? { title: 'Let AI look at the text around a match?', body: 'Cloudflare removes the match itself, turns the text around it into numbers and gives them to Workers AI. It keeps these numbers for up to six months.', action: 'Turn on', safe: true }
        : { title: 'Stop using AI for this?', body: 'Matches are then rated without the text around them, so there can be more false alarms.', action: 'Turn off' };
    if (!question || (await ask(question))) save.mutate({ [name]: on });
  };
  return (
    <div className="stack">
      <Figures query={limits} what="how much is used">
        {(l) => (
          <div className="tiles">
            <Tile label="Patterns" value={num(l.used_custom_regex_entries)} note={`of ${num(l.max_custom_regex_entries)} in your account`} />
            <Tile label="Words in lists" value={num(l.used_dataset_cells)} note={`of ${num(l.max_dataset_cells)} in your account`} />
          </div>
        )}
      </Figures>
      <Card title="For all profiles">
        <Async query={query} rows={2} needs={NEEDS}>
          {(s) => (
            <>
              <div className="setting"><div className="grow"><h3>Read text in pictures</h3><p>JPEG and PNG files from 4 KB to 1 MB</p></div><Switch label="Read text in pictures" checked={s.ocr === true} disabled={save.isPending} onChange={(on) => turn('ocr', on)} /></div>
              <div className="setting"><div className="grow"><h3>Rate matches with AI</h3><p>Looks at the text around a match, so that there are fewer false alarms. Only for web traffic through Gateway</p></div><Switch label="Rate matches with AI" checked={s.ai_context_analysis === true} disabled={save.isPending} onChange={(on) => turn('ai_context_analysis', on)} /></div>
              <div className="setting"><div className="grow"><h3>Keep the found text in the logs</h3><p>{s.payload_logging?.public_key ? 'On, encrypted with your key. The key and what is shown of a match are changed in the dashboard' : 'Off. It needs a key pair, which is made for the dashboard'}</p></div><OpenZeroTrust /></div>
            </>
          )}
        </Async>
      </Card>
    </div>
  );
}
