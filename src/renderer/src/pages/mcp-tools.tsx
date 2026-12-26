import { ChevronRight, Pencil } from 'lucide-react';
import { useState } from 'react';
import { plural } from '../lib/ai-search';
import { useOpened } from '../lib/careful';
import { num } from '../lib/format';
import { aliasProblem, turned, withOwn, type Capability, type Kind, type Own } from '../lib/mcp';
import { Badge, Button, Dialog, Empty, Field, FormError, IconButton, SearchBox, Segmented, Switch } from '../ui/kit';

type Show = 'all' | 'on' | 'off' | 'changes';
const EFFECTS = { reads: ['active', 'Only reads'], changes: ['pending', 'Changes data'], deletes: ['failed', 'Can delete'] } as const;
const FIRST = 60;

/** The tools of one server, or its prompts, with a switch each. `own` is what this level sets, and `before` how everything was. */
export function Capabilities({ kind, server, list, before, own, onChange, disabled }: { kind: Kind; /** The ID, which stands in front of each name. */ server: string; list: Capability[]; before: Capability[]; own: Own[]; onChange: (own: Own[]) => void; disabled?: boolean }) {
  const [text, setText] = useState(''), [show, setShow] = useState<Show>('all'), [all, setAll] = useState(false), [open, setOpen] = useState<string>(), [edit, setEdit] = useState<string>();
  const what = kind === 'tools' ? 'tool' : 'prompt', words = text.trim().toLowerCase(), risky = list.filter((c) => c.effect === 'changes' || c.effect === 'deletes');
  const found = list.filter((c) => (show === 'on' ? c.on : show === 'off' ? !c.on : show === 'changes' ? risky.includes(c) : true) && (!words || `${c.name} ${c.shown} ${c.about}`.toLowerCase().includes(words)));
  const shown = all ? found : found.slice(0, FIRST), turn = (names: string[], on: boolean) => onChange(turned(own, before, names, on)), editing = list.find((c) => c.name === edit);
  if (!list.length) return <Empty title={`No ${what}s`}>{kind === 'tools' ? 'The server offers no tools, or Cloudflare has not read them yet.' : 'The server offers no prompts.'}</Empty>;
  const some = found.length < list.length ? `these ${num(found.length)}` : 'all';
  return (
    <div className="stack tight">
      <div className="mcp-bar">
        {list.length > 6 && <SearchBox value={text} onChange={setText} placeholder={`Search ${what}s`} />}
        <Segmented label="Show" value={show} onChange={setShow} options={([['all', 'All'], ['on', 'On'], ['off', 'Off'], ...(risky.length ? [['changes', 'Change or delete']] : [])]) as [Show, string][]} />
        {found.length > 1 && <span className="mcp-all"><Button disabled={disabled || found.every((c) => c.on)} onClick={() => turn(found.map((c) => c.name), true)}>Turn {some} on</Button><Button disabled={disabled || found.every((c) => !c.on)} onClick={() => turn(found.map((c) => c.name), false)}>Turn {some} off</Button></span>}
      </div>
      {!found.length ? <Empty title="Nothing matches" /> : (
        <ul className="mcp-tools">
          {shown.map((c) => (
            <li key={c.name} data-off={!c.on || undefined}>
              <div className="grow">
                <div className="mcp-name"><button type="button" className="mono" aria-expanded={open === c.name} onClick={() => setOpen(open === c.name ? undefined : c.name)}><ChevronRight size={13} />{c.shown}</button>{c.effect && <Badge status={EFFECTS[c.effect][0]} label={EFFECTS[c.effect][1]} />}{c.changed && <span className="tag plain">Changed</span>}</div>
                <p className={open === c.name ? '' : 'mcp-short'}>{c.about || 'The server does not say what it does.'}</p>
                {open === c.name && <dl className="ob-facts"><div><dt>AI programs call it</dt><dd className="mono">{server}_{c.shown}</dd></div>{c.shown !== c.name && <div><dt>Name at the server</dt><dd className="mono">{c.name}</dd></div>}{c.takes.length > 0 && <div><dt>Takes</dt><dd>{c.takes.join(', ')}</dd></div>}</dl>}
              </div>
              <IconButton label={`Change name and text of ${c.shown}`} disabled={disabled} onClick={() => setEdit(c.name)}><Pencil size={14} /></IconButton>
              <Switch label={`Offer ${c.shown}`} checked={c.on} disabled={disabled} onChange={(on) => turn([c.name], on)} />
            </li>
          ))}
        </ul>
      )}
      {found.length > shown.length && <div className="mcp-foot"><Button onClick={() => setAll(true)}>Show all {num(found.length)}</Button></div>}
      {editing && <EditTool what={what} of={editing} all={list} onClose={() => setEdit(undefined)} onSave={(next) => { onChange(withOwn(own, next)); setEdit(undefined); }} />}
    </div>
  );
}

function EditTool({ what, of, all, onSave, onClose }: { what: string; of: Capability; all: Capability[]; onSave: (own: Own) => void; onClose: () => void }) {
  const [name, setName] = useState(of.shown), [about, setAbout] = useState(of.about), [tried, setTried] = useState(0), first = useOpened(of);
  const alias = name.trim() === of.from.name ? '' : name.trim(), problem = JSON.stringify(first.own) !== JSON.stringify(of.own) ? `This ${what} was changed elsewhere after you opened it. Close this window and open it again.` : !name.trim() ? 'Enter a name.' : aliasProblem(alias, of.name, all);
  const submit = () => { setTried(tried + 1); if (!problem) onSave({ ...of.own, alias, description: about.trim() === of.from.about.trim() ? '' : about.trim() }); };
  return (
    <Dialog title={`Change the ${what} ${of.name}`} onClose={onClose} onSubmit={submit} footer={<><Button className="left" disabled={name === of.from.name && about === of.from.about} onClick={() => { setName(of.from.name); setAbout(of.from.about); }}>Back to the original</Button><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary">Apply</Button></>}>
      <p className="muted">AI programs choose a {what} by its name and its text. The server itself does not change.</p>
      <Field label="Name"><input className="mono" value={name} maxLength={60} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="What it does" hint="Say when to use it. Empty means the text of the server."><textarea rows={4} value={about} onChange={(e) => setAbout(e.target.value)} /></Field>
      <FormError error={tried ? problem : null} attempt={tried} />
    </Dialog>
  );
}

export const countOn = (list: Capability[]) => list.filter((c) => c.on).length;
export const toolWords = (tools: Capability[], prompts: Capability[]) => [tools.length > 0 && `${num(countOn(tools))} of ${plural(tools.length, 'tool')}`, prompts.length > 0 && `${num(countOn(prompts))} of ${plural(prompts.length, 'prompt')}`].filter(Boolean).join(', ') || 'No tools yet';
