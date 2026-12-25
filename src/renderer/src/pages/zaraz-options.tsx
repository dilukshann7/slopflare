import { ArrowUpRight, Download, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { bridge, saveAs } from '../lib/api';
import { go } from '../lib/route';
import { dropPurpose, GENERAL, isOn, languageOf, languagesOf, leftOut, listed, newId, PRIVACY, purposesOf, purposeUsers, same, setPurpose, setTexts, textsOf, turn, vendorProblem, type Config, type Consent, type ConsentTexts, type Purpose, type SettingSwitch } from '../lib/zaraz';
import { ask, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { toast } from '../ui/toast';
import type { PartProps } from './zaraz';
import { baseOf, dashboard, READS, saveLabel, useBusy, useSave, type Setup } from './zaraz-use';

/* ---------- Consent ---------- */

const languages = new Intl.DisplayNames('en', { type: 'language' });
function languageName(code: string): string {
  try {
    return languages.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The consent settings of a document that is being edited. A new domain has none. */
const consentOf = (config: Config): Consent => (config.consent ??= { enabled: false });

export function ConsentPart({ zone, setup }: PartProps) {
  const { config } = setup.doc, { consent } = config;
  const [open, setOpen] = useState<{ kind: 'texts' | 'purpose'; purpose?: Purpose; seen: Setup } | null>(null);
  const save = useSave(zone), busy = useBusy(zone);
  const purposes = purposesOf(consent), tools = Object.entries(config.tools ?? {});
  const free = tools.filter(([, t]) => t.enabled && !t.defaultPurpose).map(([, t]) => t.name);
  const on = !!consent?.enabled, others = languagesOf(consent).slice(1);
  const texts = textsOf(consent);

  const toggle = async (next: boolean) => {
    const yes = !setup.live || (await ask(next
      ? { title: `Ask visitors of ${zone.name} for consent?`, body: `A window asks every visitor for consent. Tools with a purpose wait for it. ${free.length ? `These run without asking, because they have no purpose: ${listed(free, 6)}.` : 'All tools that are on have a purpose.'}`, action: 'Turn on consent', safe: true }
      : { title: 'Stop asking for consent?', body: 'The window goes away, and all tools run for every visitor without asking. In many countries, the law requires consent for such tools.', action: 'Turn off consent' }));
    if (yes) save.mutate({ seen: setup, change: (c) => { consentOf(c).enabled = next; }, done: next ? 'Consent is on' : 'Consent is off' });
  };
  const remove = async (purpose: Purpose) => {
    const users = purposeUsers(config, purpose.id);
    if (await ask(users.length
      ? { title: `Delete the purpose ${purpose.name}?`, body: `${listed(users, 6)} would then run without asking for consent. If you do not want that, give ${users.length === 1 ? 'it' : 'them'} another purpose first.`, action: 'Delete purpose', typeToConfirm: 'delete' }
      : { title: `Delete the purpose ${purpose.name}?`, body: 'No tool has it.', action: 'Delete purpose' })) {
      save.mutate({ seen: setup, done: 'Purpose deleted', change: (c) => {
        dropPurpose(consentOf(c), purpose.id);
        for (const tool of Object.values(c.tools)) if (tool.defaultPurpose === purpose.id) delete tool.defaultPurpose;
        const monitoring = c.analytics as { defaultPurpose?: string } | undefined;
        if (monitoring?.defaultPurpose === purpose.id) delete monitoring.defaultPurpose;
      } });
    }
  };
  const assign = async (id: string, purpose: string) => {
    const tool = config.tools[id];
    const missing = vendorProblem({ ...tool, defaultPurpose: purpose }, consent);
    if (missing) {
      if (await ask({ title: `${tool.name} needs more details`, body: `${missing} You can enter them in the tool, together with the purpose.`, action: 'Show the tools', safe: true })) go('zones', zone.id, 'zaraz', 'tools');
      return;
    }
    if (!purpose && on && setup.live && !(await ask({ title: `Run ${tool.name} without asking?`, body: 'It then runs for every visitor at once, also for those who refused.', action: 'Run without asking' }))) return;
    save.mutate({ seen: setup, done: `${tool.name} ${purpose ? 'waits for consent' : 'runs without asking'}`, change: (c) => { if (purpose) c.tools[id].defaultPurpose = purpose; else delete c.tools[id].defaultPurpose; } });
  };
  const addPurpose = <Button disabled={busy} onClick={() => setOpen({ kind: 'purpose', seen: setup })}><Plus size={14} /> Add purpose</Button>;

  return (
    <>
      <Card title="Consent" actions={<Button onClick={() => dashboard(zone, 'consent')}><ArrowUpRight size={14} /> More in the dashboard</Button>}>
        <div className="setting">
          <div className="grow"><h3>Ask visitors for consent</h3><p>Shows a window with your purposes. A tool with a purpose runs only after the visitor has agreed to it.</p></div>
          <Switch label="Ask visitors for consent" checked={on} disabled={busy} onChange={toggle} />
        </div>
        <div className="setting">
          <div className="grow"><h3>Texts of the window</h3><p className="zaraz-intro">{texts.intro.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || 'No text yet. Say here what the tools are for, and link to your privacy policy.'}</p></div>
          <Button disabled={busy} onClick={() => setOpen({ kind: 'texts', seen: setup })}><Pencil size={14} /> Edit texts</Button>
        </div>
        {on && consent?.hideModal && <div className="note-box zaraz-note"><Info size={16} /><div>The window does not open by itself. Your site has to open it with its own code. You can change this in the dashboard.</div></div>}
        {on && free.length > 0 && <div className="note-box zaraz-note"><Info size={16} /><div>{listed(free, 6)} {free.length === 1 ? 'runs' : 'run'} without asking. Choose a purpose below if {free.length === 1 ? 'it needs' : 'they need'} consent.</div></div>}
      </Card>
      <div className="zone-columns">
        <Card title={<><h2>Purposes</h2>{purposes.length > 0 && <span className="count">{purposes.length}</span>}</>} actions={purposes.length > 0 && addPurpose}>
          {!purposes.length ? <Empty title="No purposes yet" action={addPurpose}>A purpose is the reason for a tool, such as statistics or advertising. Visitors agree to each one separately.</Empty> : purposes.map((p) => (
            <div className="setting" key={p.id}>
              <div className="grow break"><h3>{p.name}</h3><p>{p.description}</p>{!purposeUsers(config, p.id).length && <p className="small">Visitors do not see it, because no tool has it.</p>}</div>
              <div style={{ whiteSpace: 'nowrap' }}>
                <IconButton label={`Edit ${p.name}`} disabled={busy} onClick={() => setOpen({ kind: 'purpose', purpose: p, seen: setup })}><Pencil size={15} /></IconButton>
                <IconButton label={`Delete ${p.name}`} danger disabled={busy} onClick={() => remove(p)}><Trash2 size={15} /></IconButton>
              </div>
            </div>
          ))}
        </Card>
        <Card title="What tools wait for">
          {!tools.length ? <Empty title="No tools yet">Add a tool first. Then choose here what it needs consent for.</Empty> : tools.map(([id, tool]) => (
            <div className="setting" key={id}>
              <div className="grow break"><h3>{tool.name}</h3>{!tool.enabled && <p>It is off now.</p>}</div>
              <select aria-label={`Purpose of ${tool.name}`} value={tool.defaultPurpose ?? ''} disabled={busy || (!purposes.length && !tool.defaultPurpose)} onChange={(e) => assign(id, e.target.value)}>
                <option value="">Runs without asking</option>
                {tool.defaultPurpose && !purposes.some((p) => p.id === tool.defaultPurpose) && <option value={tool.defaultPurpose}>A deleted purpose</option>}
                {purposes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          ))}
        </Card>
      </div>
      {others.length > 0 && <p className="muted small zaraz-foot">You see the texts in the main language, {languageName(languageOf(consent))}. Those in {listed(others.map(languageName))} stay as they are. You can change them in the dashboard.</p>}
      {open?.kind === 'texts' && <TextsDialog zone={zone} setup={open.seen} onClose={() => setOpen(null)} />}
      {open?.kind === 'purpose' && <PurposeDialog zone={zone} setup={open.seen} purpose={open.purpose} onClose={() => setOpen(null)} />}
    </>
  );
}

function PurposeDialog({ zone, setup, purpose, onClose }: PartProps & { purpose?: Purpose; onClose: () => void }) {
  const [name, setName] = useState(purpose?.name ?? '');
  const [description, setDescription] = useState(purpose?.description ?? '');
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const save = useSave(zone, onClose);
  const submit = () => {
    setAttempt((n) => n + 1);
    const wrong = !name.trim() ? 'Enter a name.' : !description.trim() ? 'Enter a description. Visitors need it to decide.' : undefined;
    setProblem(wrong);
    if (wrong) return;
    if (purpose && same([name, description], [purpose.name, purpose.description])) {
      toast.ok('Nothing was changed');
      return onClose();
    }
    save.mutate({ seen: setup, dialog: true, done: purpose ? 'Purpose saved' : 'Purpose added', change: (c) => setPurpose(consentOf(c), { id: purpose?.id ?? newId(c), name: name.trim(), description: description.trim() }) });
  };
  return (
    <Dialog title={purpose ? `Edit ${purpose.name}` : 'Add purpose'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{purpose ? saveLabel(setup) : 'Add purpose'}</Button></>}>
      <Field label="Name"><input value={name} placeholder="Statistics" onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Description" hint="Visitors read this before they decide."><textarea rows={4} value={description} placeholder="Helps us to see which pages are useful." onChange={(e) => setDescription(e.target.value)} /></Field>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function TextsDialog({ zone, setup, onClose }: PartProps & { onClose: () => void }) {
  const { consent } = setup.doc.config;
  const [start] = useState(() => textsOf(consent));
  const [texts, setTextsState] = useState(start);
  const save = useSave(zone, onClose);
  const input = (key: keyof ConsentTexts) => ({ value: texts[key], onChange: (e: { target: { value: string } }) => setTextsState((t) => ({ ...t, [key]: e.target.value })) });
  const submit = () => {
    if (same(texts, start)) {
      toast.ok('Nothing was changed');
      return onClose();
    }
    save.mutate({ seen: setup, dialog: true, done: 'Texts saved', change: (c) => setTexts(consentOf(c), texts) });
  };
  return (
    <Dialog title="Texts of the consent window" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{saveLabel(setup)}</Button></>}>
      <Field label="Introduction" hint="Visitors see it above the purposes. You can write HTML, for example a link to your privacy policy."><textarea rows={5} {...input('intro')} /></Field>
      <div className="cols">
        <Field label="Button to accept all"><input {...input('accept_all')} /></Field>
        <Field label="Button to reject all"><input {...input('reject_all')} /></Field>
        <Field label="Button for a choice"><input {...input('confirm_my_choices')} /></Field>
      </div>
      <p className="small muted">An empty button keeps the text of Cloudflare.</p>
      <div className="cols">
        <Field label="Company (optional)"><input {...input('companyName')} /></Field>
        <Field label="Its email address (optional)"><input type="email" {...input('companyEmail')} /></Field>
      </div>
      <Field label="Its address (optional)"><input {...input('companyStreetAddress')} /></Field>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Settings ---------- */

export function SettingsPart({ zone, setup }: PartProps) {
  const { config } = setup.doc;
  const [saving, setSaving] = useState<Setup | null>(null);
  const save = useSave(zone), busy = useBusy(zone);
  const toggle = async (def: SettingSwitch, on: boolean) => {
    const text = on ? def.on : def.off;
    if (text && setup.live && !(await ask({ title: `Turn ${on ? 'on' : 'off'} “${def.label}”?`, body: text, action: on ? 'Turn on' : 'Turn off', safe: on }))) return;
    save.mutate({ seen: setup, change: (c) => turn(c, def, on), done: `${def.label} is ${on ? 'on' : 'off'}` });
  };
  const list = (title: string, defs: SettingSwitch[], note?: string) => (
    <Card title={title}>
      {defs.map((def) => (
        <div className="setting" key={def.key}>
          <div className="grow"><h3>{def.label}</h3><p>{def.about}</p></div>
          <Switch label={def.label} checked={isOn(config, def)} disabled={busy} onChange={(on) => toggle(def, on)} />
        </div>
      ))}
      {note && <p className="small muted zaraz-foot in-card">{note}</p>}
    </Card>
  );
  return (
    <>
      <div className="zone-columns">
        {list('How Zaraz works', GENERAL)}
        {list('Privacy', PRIVACY, 'This counts for tools that run on Cloudflare. HTML and scripts that you add run in the browser, where it may not limit them.')}
      </div>
      <Card title="More">
        <div className="setting">
          <div className="grow"><h3>Save a copy</h3><p>The whole setup of this domain as a file, for example as a backup or for another domain.</p></div>
          <Button onClick={() => setSaving(setup)}><Download size={14} /> Save a copy</Button>
        </div>
        <div className="setting">
          <div className="grow"><h3>Import, own addresses, bots and cookies</h3><p>Rarely needed. An import replaces the whole setup.</p></div>
          <Button onClick={() => dashboard(zone, 'settings')}><ArrowUpRight size={14} /> Open the dashboard</Button>
        </div>
      </Card>
      {saving && <CopyDialog zone={zone} setup={saving} onClose={() => setSaving(null)} />}
    </>
  );
}

function CopyDialog({ zone, setup, onClose }: PartProps & { onClose: () => void }) {
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const { variables, tools } = leftOut(setup.doc);
  const secrets = [...(variables.length ? [`the values of private variables (${listed(variables)})`] : []), ...(tools.length ? [`the access keys of tools (${listed(tools)})`] : [])].join(' and ');
  const name = `zaraz-${zone.name}.json`;
  const submit = async () => {
    if (full && !(await ask({ title: 'Save a file with secrets?', body: 'The file has the values of private variables and the access keys of tools as plain text. Whoever has it can use them. Keep it in a safe place, and do not send it to anybody.', action: 'Save with secrets' }))) return;
    setBusy(true);
    try {
      if (full) await saveAs({ path: `${baseOf(zone)}/export` }, name, READS);
      else {
        const res = await bridge.saveText(JSON.stringify(setup.doc.config, null, 2), name);
        if (res?.ok) toast.ok(`Saved to ${res.path}`);
        else if (res) toast.error(res.error ?? 'Could not save the file');
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Save a copy" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Save file</Button></>}>
      <div className="stack tight" role="radiogroup" aria-label="What to save">
        <label className="choice zaraz-choice"><input type="radio" name="copy" checked={!full} onChange={() => setFull(false)} /><span><b>Without secrets</b><span className="small muted">{setup.live ? 'What is live now' : 'Your draft'}{secrets ? `, without ${secrets}. After an import, enter them again.` : '. Slopflare found no access keys in it.'} The debug key and your own HTML are in the file as they are, so look at it before you share it.</span></span></label>
        <label className="choice zaraz-choice"><input type="radio" name="copy" checked={full} onChange={() => setFull(true)} /><span><b>Complete, with secrets</b><span className="small muted">What is published now, with the values of private variables and access keys as plain text.</span></span></label>
      </div>
    </Dialog>
  );
}
