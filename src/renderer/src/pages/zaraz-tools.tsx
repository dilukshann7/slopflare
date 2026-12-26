import { ArrowUpRight, ChartNoAxesColumn, ChevronLeft, CodeXml, Image, Info, Megaphone, Pencil, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { usePins } from '../lib/pins';
import type { Row } from '../lib/resource';
import { useWantedRow } from '../lib/wanted';
import { ACTION_NAME, actionName, actionsOf, hiddenPath, isOld, kindOf, KINDS, nameAction, needsVendor, newId, newTool, pageviewOf, pictureCode, productOf, purposesOf, same, toolProblem, triggersOf, type Action, type Config, type Consent, type Kind, type Setting, type Tool } from '../lib/zaraz';
import { ask, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import type { PartProps } from './zaraz';
import { dashboard, saveLabel, useBusy, useSave, type Setup } from './zaraz-use';

export function Tools({ zone, setup }: PartProps) {
  const { config } = setup.doc;
  const [open, setOpen] = useState<{ id?: string; seen: Setup } | null>(null);
  const save = useSave(zone), busy = useBusy(zone);
  const tools = Object.entries(config.tools ?? {}), pins = usePins(useAccount().id);
  useWantedRow('zaraz-tools', { rows: tools, loading: false, idOf: ([id]) => id, noun: 'tool' }, ([id]) => setOpen({ id, seen: setup }));
  const purposes = Object.fromEntries(purposesOf(config.consent).map((p) => [p.id, p.name]));
  const consent = !!config.consent?.enabled;

  const toggle = async (id: string, tool: Tool, on: boolean) => {
    const who = kindOf(tool)?.to ?? 'the service behind it';
    // A draft reaches nobody yet.
    const yes = !setup.live || (await ask(on
      ? { title: `Turn on ${tool.name}?`, body: `It runs for your visitors at once${tool.component === 'html' ? '.' : `, and sends data about them to ${who}.`}`, action: 'Turn on', safe: true }
      : { title: `Turn off ${tool.name}?`, body: 'It stops for all visitors at once. What it would have measured in the meantime cannot be added later.', action: 'Turn off' }));
    if (yes) save.mutate({ seen: setup, change: (c) => { c.tools[id].enabled = on; }, done: `${tool.name} is ${on ? 'on' : 'off'}` });
  };
  const remove = async (id: string, tool: Tool) => {
    if (await ask({ title: `Delete the tool ${tool.name}?`, body: `Its settings and actions are deleted${setup.live ? ', and it stops for all visitors at once' : ' from the draft'}. To only stop it for a while, turn it off instead.`, action: 'Delete tool' })) save.mutate({ seen: setup, change: (c) => { delete c.tools[id]; }, done: 'Tool deleted' });
  };
  const add = <Button kind="primary" disabled={busy} onClick={() => setOpen({ seen: setup })}><Plus size={15} /> Add tool</Button>;

  return (
    <Card title={<><h2>Tools</h2>{tools.length > 0 && <span className="count">{tools.length}</span>}</>} actions={tools.length > 0 && add}>
      {!tools.length ? (
        <Empty title="No tools yet" action={add}>A tool is a service such as Google Analytics or Facebook Pixel. Zaraz runs it for your site, so you do not have to change your pages.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Runs on</th>{consent && <th>Needs consent for</th>}<th>On</th><th><span className="sr">Change</span></th></tr></thead>
            <tbody>
              {tools.map(([id, tool]) => {
                const names = triggersOf(config, tool);
                return (
                  <tr key={id} data-off={!tool.enabled || undefined}>
                    <td>
                      <div className="cell"><button className="link" disabled={busy} onClick={() => setOpen({ id, seen: setup })}>{tool.name}</button></div>
                      {productOf(tool) !== tool.name && <div className="small faint cell">{productOf(tool)}</div>}
                    </td>
                    <td><div className="cell" title={names.join('\n')}>{names.length ? names.join(', ') : <span className="muted">Nothing yet</span>}</div></td>
                    {consent && <td><div className="cell">{tool.defaultPurpose ? purposes[tool.defaultPurpose] ?? 'A deleted purpose' : <span className="muted">Runs without asking</span>}</div></td>}
                    <td><Switch label={`Run ${tool.name}`} checked={!!tool.enabled} disabled={busy} onChange={(on) => toggle(id, tool, on)} /></td>
                    <td className="end">
                      <RowPin pin={{ name: tool.name, to: ['zones', zone.id, 'zaraz', 'tools'], note: 'Zaraz tool', row: { list: 'zaraz-tools', id } }} pins={pins} />
                      <IconButton label={`Edit ${tool.name}`} disabled={busy} onClick={() => setOpen({ id, seen: setup })}><Pencil size={15} /></IconButton>
                      <IconButton label={`Delete ${tool.name}`} danger disabled={busy} onClick={() => remove(id, tool)}><Trash2 size={15} /></IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && (open.id === undefined ? <AddDialog zone={zone} setup={open.seen} onClose={() => setOpen(null)} /> : <ToolDialog key={open.id} id={open.id} zone={zone} setup={open.seen} onClose={() => setOpen(null)} />)}
    </Card>
  );
}

/* ---------- Adding ---------- */

interface Pick {
  kind: Kind;
  name: string;
  icon: LucideIcon;
  about: string;
  picture?: boolean;
}

const HTML = KINDS.find((k) => k.component === 'html')!;
const ICONS: Record<string, LucideIcon> = { 'google-analytics_v4': ChartNoAxesColumn, 'facebook-pixel': Megaphone, html: CodeXml };
const PICKS: Pick[] = [
  ...KINDS.map((kind) => ({ kind, name: kind.name, icon: ICONS[kind.component], about: kind.about })),
  { kind: HTML, name: 'Tracking picture', icon: Image, about: 'Loads the address of a picture on every page view, as many ad networks ask for.', picture: true },
];

function AddDialog({ zone, setup, onClose }: PartProps & { onClose: () => void }) {
  const { config } = setup.doc;
  const [pick, setPick] = useState<Pick | null>(null);
  const [name, setName] = useState('');
  const [values, setValues] = useState<Row>({});
  const [content, setContent] = useState('');
  const [agreed, setAgreed] = useState<ToolConsent>({});
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const save = useSave(zone, onClose);
  const trigger = pageviewOf(config);

  if (!pick) {
    return (
      <Dialog wide title="Add tool" onClose={onClose} footer={<><Button className="left" onClick={() => dashboard(zone)}><ArrowUpRight size={14} /> More tools in the dashboard</Button><Button onClick={onClose}>Cancel</Button></>}>
        <div className="zaraz-picks">
          {PICKS.map((p) => (
            <button type="button" key={p.name} onClick={() => { setPick(p); setName(p.name); }}>
              <span className="chip-icon"><p.icon size={16} /></span>
              <strong>{p.name}</strong>
              <span>{p.about}</span>
            </button>
          ))}
        </div>
        <p className="muted">Google Ads, TikTok, LinkedIn, Pinterest and many others are added in the Cloudflare dashboard. You can change them here afterwards.</p>
      </Dialog>
    );
  }

  const { kind, picture } = pick;
  const submit = () => {
    setAttempt((n) => n + 1);
    const settings = Object.fromEntries(kind.settings.map((s): [string, unknown] => [s.key, s.type === 'switch' ? values[s.key] === true : String(values[s.key] ?? '').trim()]));
    if (!trigger) return setProblem('This domain has no trigger for page views. Add one under Triggers first.');
    if (picture && !/^https:\/\/[^\s/]+\.[^\s"<>]+$/.test(content.trim())) return setProblem('Enter the address of the picture. It starts with https://.');
    const missing = kind.settings.find((s) => s.type !== 'switch' && !settings[s.key]);
    if (missing) return setProblem(`${missing.label} is required.`);
    const tool: Tool = { ...newTool(kind, name.trim(), settings, trigger, newId(config), picture ? pictureCode(content) : kind.component === 'html' ? content : undefined), ...agreed };
    const wrong = toolProblem(tool, undefined, config.consent);
    setProblem(wrong);
    if (!wrong) save.mutate({ seen: setup, dialog: true, done: `${tool.name} added`, change: (c) => { c.tools[newId(c)] = tool; } });
  };
  const consentTo = (key: keyof ToolConsent, value?: string) => setAgreed(({ [key]: _old, ...rest }) => (value ? { ...rest, [key]: value } : rest));
  const reach = kind.to ? `sends data about your visitors to ${kind.to}` : 'runs in the browser of every visitor';
  return (
    <Dialog
      key={pick.name} title={`Add ${pick.name}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit}
      footer={<><Button className="left" disabled={save.isPending} onClick={() => { setPick(null); setValues({}); setContent(''); setAgreed({}); setProblem(undefined); save.reset(); }}><ChevronLeft size={14} /> Other tools</Button><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Add tool</Button></>}
    >
      <p className="muted">{setup.live ? `As soon as you add it, it ${reach} on every page view.` : `It is added to your draft. After you publish, it ${reach} on every page view.`}</p>
      <Field label="Name" hint="Only you see it."><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {kind.settings.map((s) => <SettingInput key={s.key} setting={s} value={values[s.key]} onChange={(v) => setValues((old) => ({ ...old, [s.key]: v }))} />)}
      {picture && <Field label="Address of the picture" hint="The service gives it to you, often as <img src=…>. Zaraz keeps it as a little HTML."><input className="mono" value={content} placeholder="https://ads.example.com/pixel?id=123" spellCheck={false} onChange={(e) => setContent(e.target.value)} /></Field>}
      {kind.component === 'html' && !picture && <Field label={kind.content.label} hint="Only add code that you trust: it can read and change everything on your pages. The privacy settings of Zaraz may not limit it."><textarea rows={7} value={content} placeholder={'<script>…</script>'} spellCheck={false} onChange={(e) => setContent(e.target.value)} /></Field>}
      {purposesOf(config.consent).length > 0 && <PurposeField consent={config.consent} value={agreed} onChange={consentTo} />}
      {kind.component === 'html' && <VendorFields value={agreed} onChange={consentTo} />}
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Editing ---------- */

/** What the consent window has to know about a tool. */
type ToolConsent = { [K in 'defaultPurpose' | 'vendorName' | 'vendorPolicyUrl']?: string };
interface ConsentProps {
  value: ToolConsent;
  onChange: (key: keyof ToolConsent, value?: string) => void;
}

function PurposeField({ consent, value: { defaultPurpose: chosen }, onChange }: ConsentProps & { consent?: Consent }) {
  const purposes = purposesOf(consent);
  return (
    <Field label="Consent" hint={!consent?.enabled ? 'Counts as soon as consent is turned on.' : chosen ? 'It waits until the visitor agrees to this purpose.' : 'If visitors have to agree first, choose a purpose.'}>
      <select value={chosen ?? ''} onChange={(e) => onChange('defaultPurpose', e.target.value || undefined)}>
        <option value="">Runs without asking</option>
        {chosen && !purposes.some((p) => p.id === chosen) && <option value={chosen}>A deleted purpose</option>}
        {purposes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </Field>
  );
}

/** Cloudflare does not know who is behind code that somebody added. */
function VendorFields({ value, onChange }: ConsentProps) {
  return value.defaultPurpose ? (
    <div className="cols">
      <Field label="Name of the vendor" hint="Shown in a consent window that follows the IAB rules."><input value={value.vendorName ?? ''} onChange={(e) => onChange('vendorName', e.target.value || undefined)} /></Field>
      <Field label="Its privacy policy"><input value={value.vendorPolicyUrl ?? ''} placeholder="https://" onChange={(e) => onChange('vendorPolicyUrl', e.target.value || undefined)} /></Field>
    </div>
  ) : null;
}

/** One value of a tool. A hidden one can only be replaced. */
function SettingInput({ setting, value, known, onChange }: { setting: Setting; value: unknown; known?: boolean; onChange: (value: unknown) => void }) {
  const { label, hint, type } = setting;
  if (type === 'switch') {
    return (
      <div className="row between">
        <div><div>{label}</div>{hint && <div className="small muted">{hint}</div>}</div>
        <Switch label={label} checked={value === true} onChange={onChange} />
      </div>
    );
  }
  return (
    <Field label={label} hint={known ? 'It is set. Leave this empty to keep it.' : hint}>
      <input type={type === 'secret' ? 'password' : 'text'} className={type === 'secret' ? undefined : 'mono'} autoComplete="off" spellCheck={false} value={String(value ?? '')} placeholder={setting.placeholder} onChange={(e) => onChange(type === 'secret' && !e.target.value ? undefined : e.target.value)} />
    </Field>
  );
}

/** Fields for all values of an object: the known ones with a label, others with their name. */
function settingsOf(kind: Kind | undefined, values: Row, hidden: string[]): Setting[] {
  const known = kind?.settings ?? [];
  return [
    ...known,
    ...Object.entries(values).filter(([key, v]) => !known.some((s) => s.key === key) && !hidden.includes(key) && ['string', 'boolean'].includes(typeof v)).map(([key, v]): Setting => ({ key, label: key, type: typeof v === 'boolean' ? 'switch' : 'text' })),
    ...hidden.filter((key) => !known.some((s) => s.key === key)).map((key): Setting => ({ key, label: key, type: 'secret' })),
  ];
}

function ToolDialog({ id, zone, setup, onClose }: PartProps & { id: string; onClose: () => void }) {
  const { config, hidden } = setup.doc;
  const start = config.tools[id];
  const [tool, setTool] = useState(() => structuredClone(start));
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const save = useSave(zone, onClose);
  const kind = kindOf(start), old = isOld(start), actions = actionsOf(tool);
  const hiddenIn = (part: string) => { const at = `${hiddenPath('tools', id, part)}/`; return Object.keys(hidden).filter((p) => p.startsWith(at)).map((p) => p.slice(at.length)).filter((key) => !key.includes('/')); };
  const inSettings = hiddenIn('settings'), inDefaults = hiddenIn('defaultFields');
  // The list is fixed when the window opens, so that a field does not go away while somebody types in it.
  const [fields] = useState(() => settingsOf(kind, start.settings ?? {}, inSettings));

  const edit = (change: (t: Tool) => void) => setTool((t) => { const next = structuredClone(t); change(next); return next; });
  const editAction = (key: string, change: (a: Action) => void) => edit((t) => { const found = actionsOf(t).find(([k]) => k === key); if (found) change(found[1]); });
  const write = (target: Row, key: string, value: unknown) => { if (value === undefined) delete target[key]; else target[key] = value; };
  const setConsent = (key: keyof ToolConsent, value?: string) => edit((t) => write(t, key, value));
  const addAction = () => edit((t) => {
    // Both the document and the actions added in this window count.
    const key = newId({ ...config, tools: { ...config.tools, [id]: t } });
    t.actions = { ...t.actions, [key]: { actionType: 'event', blockingTriggers: [], firingTriggers: [], data: {} } };
    nameAction(t.actions[key], 'New action');
  });

  const submit = () => {
    setAttempt((n) => n + 1);
    if (same(tool, start)) {
      toast.ok('Nothing was changed');
      return onClose();
    }
    const next = { ...tool, name: tool.name.trim() };
    for (const s of kind?.settings ?? []) if (typeof next.settings?.[s.key] === 'string' && next.settings[s.key] !== start.settings?.[s.key]) next.settings = { ...next.settings, [s.key]: next.settings[s.key].trim() };
    if (!next.defaultPurpose) delete next.defaultPurpose;
    const wrong = Object.keys(next.defaultFields ?? {}).some((key) => !key.trim()) ? 'Every default field needs a name.' : toolProblem(next, start, config.consent);
    setProblem(wrong);
    if (!wrong) save.mutate({ seen: setup, dialog: true, done: 'Tool saved', change: (c) => { c.tools[id] = next; } });
  };

  return (
    <Dialog wide title={`Edit ${start.name}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button className="left" onClick={() => dashboard(zone)}><ArrowUpRight size={14} /> More in the dashboard</Button><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{saveLabel(setup)}</Button></>}>
      <div className="cols">
        <Field label="Name"><input value={tool.name} onChange={(e) => edit((t) => { t.name = e.target.value; })} /></Field>
        <PurposeField consent={config.consent} value={tool} onChange={setConsent} />
      </div>
      {needsVendor(tool) && <VendorFields value={tool} onChange={setConsent} />}

      {fields.length > 0 && (
        <>
          <h3>Settings</h3>
          {fields.map((s) => <SettingInput key={s.key} setting={s} value={tool.settings?.[s.key]} known={s.type === 'secret' && inSettings.includes(s.key)} onChange={(v) => edit((t) => { t.settings ??= {}; write(t.settings, s.key, v); })} />)}
        </>
      )}

      <div className="row between"><div><h3>Actions</h3><p className="small muted">What the tool does, and when.</p></div>{kind && !old && <Button onClick={addAction}><Plus size={14} /> Add action</Button>}</div>
      {old && <div className="note-box"><Info size={16} /><div>This tool still has Cloudflare’s older format. You can change its actions here, but add and delete them in the dashboard.</div></div>}
      {actions.map(([key, action]) => (
        <ActionBox
          key={key} action={action} kind={kind} config={config} open={actions.length === 1 || !(key in (Object.fromEntries(actionsOf(start)) as Row))}
          onChange={(change) => editAction(key, change)} onRemove={old ? undefined : () => edit((t) => { delete t.actions![key]; })}
        />
      ))}
      {!actions.length && <p className="muted">Without an action, this tool does nothing.</p>}

      <DefaultFields values={tool.defaultFields ?? {}} hidden={inDefaults} onChange={(values) => edit((t) => { t.defaultFields = values; })} />
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function ActionBox({ action, kind, config, open, onChange, onRemove }: { action: Action; kind?: Kind; config: Config; open: boolean; onChange: (change: (a: Action) => void) => void; onRemove?: () => void }) {
  const [start] = useState(open);
  const name = actionName(action), content = kind?.content;
  const names = (ids: string[] = []) => ids.map((t) => config.triggers?.[t]?.name ?? t).join(', ');
  // Page views of Google Analytics have no event name.
  const shows = content && (content.key in (action.data ?? {}) || action.actionType === 'event');
  return (
    <details className="inset zaraz-action" open={start}>
      <summary>
        <span className="grow break"><strong>{name}</strong> <span className="small muted">{action.firingTriggers?.length ? `Runs on ${names(action.firingTriggers)}` : 'Never runs yet'}{action.blockingTriggers?.length ? `, not on ${names(action.blockingTriggers)}` : ''}</span></span>
        {onRemove && <IconButton label={`Delete the action ${name}`} danger onClick={(e) => { e.preventDefault(); onRemove(); }}><Trash2 size={15} /></IconButton>}
      </summary>
      <div className="stack tight">
        <Field label="Name of the action"><input value={String(action.data?.[ACTION_NAME] ?? '')} placeholder={name} onChange={(e) => onChange((a) => nameAction(a, e.target.value))} /></Field>
        {shows && (
          <Field label={content.label} hint={content.hint}>
            {content.code
              ? <textarea rows={7} value={String(action.data?.[content.key] ?? '')} spellCheck={false} onChange={(e) => onChange((a) => { a.data = { ...a.data, [content.key]: e.target.value }; })} />
              : <input value={String(action.data?.[content.key] ?? '')} spellCheck={false} onChange={(e) => onChange((a) => { a.data = { ...a.data, [content.key]: e.target.value }; })} />}
          </Field>
        )}
        <div className="cols">
          <TriggerChecks label="Runs on" config={config} chosen={action.firingTriggers ?? []} onChange={(ids) => onChange((a) => { a.firingTriggers = ids; })} />
          <TriggerChecks label="Does not run on" config={config} chosen={action.blockingTriggers ?? []} onChange={(ids) => onChange((a) => { a.blockingTriggers = ids; })} />
        </div>
      </div>
    </details>
  );
}

function TriggerChecks({ label, config, chosen, onChange }: { label: string; config: Config; chosen: string[]; onChange: (ids: string[]) => void }) {
  const all = Object.entries(config.triggers ?? {}).map(([id, t]): [string, string] => [id, t.name]);
  const lost = chosen.filter((id) => !config.triggers?.[id]).map((id): [string, string] => [id, `Deleted trigger ${id}`]);
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="checks">
        {[...all, ...lost].map(([id, name]) => <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={() => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])} /> <span className="break">{name}</span></label>)}
        {!all.length && !lost.length && <span className="hint" style={{ padding: 6 }}>There are no triggers yet.</span>}
      </div>
    </div>
  );
}

/** Values that go with every action of a tool. */
function DefaultFields({ values, hidden, onChange }: { values: Row; hidden: string[]; onChange: (values: Row) => void }) {
  const label = useId();
  // Kept as a list, so that a name can be typed without the row jumping.
  const [rows, setRows] = useState<[string, unknown][]>(() => Object.entries(values));
  const [secrets, setSecrets] = useState<Row>({});
  const update = (next: [string, unknown][], typed = secrets) => {
    setRows(next);
    setSecrets(typed);
    onChange({ ...Object.fromEntries(next), ...Object.fromEntries(Object.entries(typed).filter(([, v]) => v)) });
  };
  const change = (at: number, row: [string, unknown]) => update(rows.map((r, i) => (i === at ? row : r)));
  const twice = rows.map(([key]) => key).find((key, i, all) => key && (all.indexOf(key) !== i || hidden.includes(key)));
  return (
    <div className="stack tight" role="group" aria-labelledby={label}>
      <div className="row between"><div><h3 id={label}>Default fields</h3><p className="small muted">Values that go with every action, for example a currency or a page group. The service says which names it knows.</p></div><Button onClick={() => update([...rows, ['', '']])}><Plus size={14} /> Add field</Button></div>
      {rows.map(([key, value], i) => (
        <div className="zaraz-pair" key={i}>
          <input aria-label={`Name of field ${i + 1}`} className="mono" value={key} placeholder="Name" spellCheck={false} onChange={(e) => change(i, [e.target.value, value])} />
          <ValueInput label={`Value of ${key || `field ${i + 1}`}`} value={value} onChange={(v) => change(i, [key, v])} />
          <IconButton label={`Remove the field ${key || i + 1}`} danger onClick={() => update(rows.filter((_, n) => n !== i))}><Trash2 size={15} /></IconButton>
        </div>
      ))}
      {twice && <p className="form-error" role="alert">The name {twice} is there twice. Only the last value would be kept.</p>}
      {hidden.map((key) => (
        <div className="zaraz-pair" key={key}>
          <span className="mono break">{key}</span>
          <input type="password" autoComplete="off" aria-label={`New value of ${key}`} value={String(secrets[key] ?? '')} placeholder="Set. Leave empty to keep it." onChange={(e) => update(rows, { ...secrets, [key]: e.target.value })} />
          <span />
        </div>
      ))}
    </div>
  );
}

function ValueInput({ label, value, onChange }: { label: string; value: unknown; onChange: (value: unknown) => void }): ReactNode {
  if (typeof value === 'boolean') return <Switch label={label} checked={value} onChange={onChange} />;
  if (typeof value !== 'string') return <span className="muted small">Stays as it is</span>;
  return <input aria-label={label} className="mono" value={value} placeholder="Value" spellCheck={false} onChange={(e) => onChange(e.target.value)} />;
}
