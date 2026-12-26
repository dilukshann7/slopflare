import { ExternalLink, Globe, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { hostsProblem, limitText, publicHost, type Instance, type PublicParams } from '../lib/ai-search';
import { bridge, useApi } from '../lib/api';
import { ANALYTICS, figures } from '../lib/data-metrics';
import { lines, num } from '../lib/format';
import { ask, Async, Button, Card, CopyButton, Empty, Field, Switch } from '../ui/kit';
import { useSave, type SearchTabProps } from './ai-search-data';
import { Line, SaveDialog } from './gateway-parts';

type Door = 'search_endpoint' | 'chat_completions_endpoint' | 'mcp';
const DOORS: [door: Door, path: string, title: string, about: string][] = [
  ['search_endpoint', '/search', 'Search', 'Finds the pieces of your files that fit a question.'],
  ['chat_completions_endpoint', '/chat/completions', 'Answers', 'A model writes an answer. You pay for that model.'],
  ['mcp', '/mcp', 'AI agents', 'Agents can search through the Model Context Protocol (MCP).'],
];
const DOCS = 'https://developers.cloudflare.com/ai-search/configuration/retrieval/public-endpoint/';
const Read = ({ page = '', children }: { page?: string; children: string }) => <button type="button" className="link go" onClick={() => bridge.openExternal(DOCS + page)}>{children}</button>;

/** An address that everybody can ask without a token. */
export function SearchPublic({ instance: i, space }: SearchTabProps) {
  const params = i.public_endpoint_params ?? {}, host = publicHost(i);
  const save = useSave(space, i.id), form = useSave(space, i.id, true);
  /** The window that is open, and the instance as it was then. */
  const [open, setOpen] = useState<{ form: 'on' | 'hosts' | 'limit' | 'about'; was: Instance } | null>(null), old = open?.was.public_endpoint_params ?? {};
  const change = (next: PublicParams, done: string, seen = i) => ({ change: { public_endpoint_params: next }, done, seen });
  const store = (next: PublicParams, done = 'Changes saved') => form.mutateAsync(change(next, done, open!.was)), close = () => setOpen(null);
  const off = async () => {
    if (await ask({ title: 'Turn off the public address?', body: 'Websites, apps and agents that use it get nothing any more. If you turn it on again, the address is the same.', action: 'Turn off' })) save.mutate(change({ enabled: false }, 'The public address is off'));
  };
  const door = async (id: Door, title: string, on: boolean) => {
    if (id === 'chat_completions_endpoint' && on && !(await ask({ title: 'Let everybody ask for answers?', body: `Each answer uses a model that you pay for. The limit is ${limitText(params.rate_limit)}, for everybody together.`, action: 'Allow answers' }))) return;
    save.mutate(change({ [id]: { ...params[id], disabled: !on } }, on ? `${title}: open for everybody` : `${title}: closed`));
  };
  const dialogs = (
    <>
      {open?.form === 'on' && <TurnOn instance={open.was} onSave={(next) => store(next, 'The public address is on')} onClose={close} />}
      {open?.form === 'hosts' && <Hosts hosts={old.authorized_hosts ?? []} onSave={(authorized_hosts) => store({ authorized_hosts })} onClose={close} />}
      {open?.form === 'limit' && <Limit limit={old.rate_limit} onSave={(rate_limit) => store({ rate_limit })} onClose={close} />}
      {open?.form === 'about' && <About text={old.mcp?.description ?? ''} onSave={(description) => store({ mcp: { ...old.mcp, description } })} onClose={close} />}
    </>
  );
  if (!params.enabled) return (
    <>
      <Card><Empty title="Only you can search here" action={<Button kind="primary" onClick={() => setOpen({ form: 'on', was: i })}><Globe size={14} /> Turn on a public address</Button>}>With a public address, your website or an app can ask without an API token. So can everybody else who knows it. They can read what is indexed, and their searches count for your account.</Empty></Card>
      {dialogs}
    </>
  );
  return (
    <div className="stack">
      <div className="note-box gw-note gw-alert"><TriangleAlert size={16} /><div className="grow">Everybody who knows this address can read what is indexed, and cause costs. Only Cloudflare Access on a domain of your own keeps people out. <Read page="cloudflare-access/">How that works</Read></div></div>
      <Card title="Public address" actions={<Button busy={save.isPending} onClick={off}>Turn off</Button>}>
        {DOORS.map(([id, path, title, about]) => {
          const on = !params[id]?.disabled, url = host && `https://${host}${path}`;
          return (
            <Line key={id} title={title} control={<Switch label={`${title} for everybody`} checked={on} disabled={save.isPending} onChange={(next) => door(id, title, next)} />}>
              {about}
              {on && <div className="row am-url">{url ? <><span className="mono break">{url}</span><CopyButton text={url} label={`Copy the address for ${title.toLowerCase()}`} /></> : 'Cloudflare is still making the address. Refresh in a moment.'}</div>}
            </Line>
          );
        })}
      </Card>
      <Card title="Rules">
        <Line title="Limit" control={<Button aria-label="Change the limit" onClick={() => setOpen({ form: 'limit', was: i })}>Change</Button>}>At most {limitText(params.rate_limit)}, for everybody together. More are refused.</Line>
        <Line title="Websites" control={<Button aria-label="Change the websites" onClick={() => setOpen({ form: 'hosts', was: i })}>Change</Button>}>{params.authorized_hosts?.length ? `Browsers may ask from ${params.authorized_hosts.join(', ')}.` : i.type === 'web-crawler' ? 'Browsers may ask from the website that is indexed.' : 'Browsers may ask from every website.'} This does not stop programs, which can always ask.</Line>
        {!params.mcp?.disabled && <Line title="What agents are told" control={<Button aria-label="Change what agents are told" onClick={() => setOpen({ form: 'about', was: i })}>Change</Button>}>{params.mcp?.description || 'Finds exactly what you’re looking for'}</Line>}
      </Card>
      {i.public_endpoint_id && <Questions id={i.public_endpoint_id} />}
      {dialogs}
    </div>
  );
}

function TurnOn({ instance: i, onSave, onClose }: { instance: Instance; onSave: (params: PublicParams) => Promise<unknown>; onClose: () => void }) {
  const old = i.public_endpoint_params ?? {}, known = !!i.public_endpoint_id;
  // Used before: it starts with what was open. Otherwise only the search is, which costs the least.
  const [doors, setDoors] = useState<Door[]>(known ? DOORS.map(([id]) => id).filter((id) => !old[id]?.disabled) : ['search_endpoint']);
  const [requests, setRequests] = useState(String(old.rate_limit?.requests ?? 120));
  const save = async () => {
    const count = Number(requests);
    if (!doors.length) throw new Error('Choose at least one thing that everybody may do.');
    if (!Number.isInteger(count) || count < 1) throw new Error('The limit must be a whole number from 1.');
    const set = (id: Door) => ({ ...old[id], disabled: !doors.includes(id) });
    await onSave({ enabled: true, search_endpoint: set('search_endpoint'), chat_completions_endpoint: set('chat_completions_endpoint'), mcp: set('mcp'), rate_limit: { period_ms: 60_000, technique: 'fixed', ...old.rate_limit, requests: count } });
  };
  return (
    <SaveDialog title="Turn on a public address" action="Turn on" needs="AI Search" onSave={save} onClose={onClose}>
      <p>Everybody who knows the address can then read what is indexed here, without signing in. Only index what may be public.</p>
      <fieldset className="stack tight am-doors">
        <legend>Everybody may use</legend>
        {DOORS.map(([id, , title, about]) => <label key={id} className="check"><input type="checkbox" checked={doors.includes(id)} onChange={(e) => setDoors(e.target.checked ? [...doors, id] : doors.filter((d) => d !== id))} /><span>{title}<small>{about}</small></span></label>)}
      </fieldset>
      <Field label={(old.rate_limit?.period_ms ?? 60_000) === 60_000 ? 'Requests a minute' : `Requests in ${num((old.rate_limit!.period_ms ?? 0) / 60_000)} minutes`} hint="For everybody together. It also limits what others can cost you."><input inputMode="numeric" value={requests} onChange={(e) => setRequests(e.target.value.trim())} /></Field>
    </SaveDialog>
  );
}

function Hosts({ hosts, onSave, onClose }: { hosts: string[]; onSave: (hosts: string[]) => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState(hosts.join('\n'));
  const save = async () => {
    const list = [...new Set(lines(text).map((h) => h.toLowerCase()))], wrong = hostsProblem(list);
    if (wrong) throw new Error(wrong);
    if (JSON.stringify(list) !== JSON.stringify(hosts)) await onSave(list);
  };
  return (
    <SaveDialog title="Websites that may ask" onSave={save} needs="AI Search" onClose={onClose}>
      <p className="muted">Only browsers keep to this list. Programs can ask from everywhere.</p>
      <Field label="Host names" hint="One per line. Empty: as Cloudflare sets it"><textarea rows={5} spellCheck={false} value={text} placeholder={'www.example.com\nshop.example.com'} onChange={(e) => setText(e.target.value)} /></Field>
    </SaveDialog>
  );
}

const PERIODS: [string, string][] = [['60000', 'Minute'], ['300000', '5 minutes'], ['600000', '10 minutes'], ['1800000', '30 minutes'], ['3600000', 'Hour']];
function Limit({ limit, onSave, onClose }: { limit: PublicParams['rate_limit']; onSave: (limit: NonNullable<PublicParams['rate_limit']>) => Promise<unknown>; onClose: () => void }) {
  const start = { requests: String(limit?.requests ?? 120), period: String(limit?.period_ms ?? 60_000), technique: limit?.technique ?? 'fixed' };
  const [form, setForm] = useState(start);
  const periods = PERIODS.some(([v]) => v === start.period) ? PERIODS : [...PERIODS, [start.period, `${num(Number(start.period) / 60_000)} minutes`] as [string, string]];
  const save = async () => {
    const requests = Number(form.requests);
    if (!Number.isInteger(requests) || requests < 1) throw new Error('The number of requests must be a whole number from 1.');
    if (JSON.stringify(form) !== JSON.stringify(start)) await onSave({ requests, period_ms: Number(form.period), technique: form.technique });
  };
  return (
    <SaveDialog title="Limit for everybody" onSave={save} needs="AI Search" onClose={onClose}>
      <div className="cols">
        <Field label="Requests"><input inputMode="numeric" value={form.requests} onChange={(e) => setForm({ ...form, requests: e.target.value.trim() })} /></Field>
        <Field label="In each"><select value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })}>{periods.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></Field>
      </div>
      <Field label="Counted" hint={form.technique === 'fixed' ? 'The count starts at zero with each new period' : 'The last period always counts, so there are no bursts'}><select value={form.technique} onChange={(e) => setForm({ ...form, technique: e.target.value as 'fixed' | 'sliding' })}><option value="fixed">In fixed periods</option><option value="sliding">In a sliding period</option></select></Field>
    </SaveDialog>
  );
}

function About({ text, onSave, onClose }: { text: string; onSave: (text: string) => Promise<unknown>; onClose: () => void }) {
  const [value, setValue] = useState(text);
  return (
    <SaveDialog title="What agents are told" needs="AI Search" onClose={onClose} onSave={async () => {
      if (!value.trim()) throw new Error('Write what can be found here.');
      if (value.trim() !== text) await onSave(value.trim());
    }}>
      <Field label="Description" hint="Say what is indexed, and which questions it answers. Agents decide with it when to search here."><textarea className="ai-text" rows={4} value={value} placeholder="Search the help pages of our shop for orders, returns and payments." onChange={(e) => setValue(e.target.value)} /></Field>
    </SaveDialog>
  );
}

interface Asked { sum: { searchCount: number; clickCount: number }; avg: { totalResult: number }; dimensions: { inputQuery: string } }
/** What visitors typed is private, so it is loaded only when somebody asks for it. */
function Questions({ id }: { id: string }) {
  const account = useAccount(), [show, setShow] = useState(false);
  const query = useApi(['ai-search-questions', account.id, id], () => figures<{ rows: Asked[] }>(account.id, `query AiSearchQuestions($account: string!, $id: string!, $since: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      rows: aiSearchPublicEventsAdaptiveGroups(limit: 50, filter: { publicEndpointId: $id, inputQuery_neq: "", datetime_geq: $since }, orderBy: [sum_searchCount_DESC]) { sum { searchCount clickCount } avg { totalResult } dimensions { inputQuery } }
    } }
  }`, { id, since: new Date(Date.now() - 30 * 86_400_000).toISOString().replace(/\.\d+Z/, 'Z') }), { enabled: show });
  return (
    <Card title="What people ask most" actions={<Button onClick={() => bridge.openExternal(`${DOCS}embed-search-snippets/`)}><ExternalLink size={14} /> Search box for a website</Button>}>
      {!show ? <Empty title="Questions of your visitors" action={<Button onClick={() => setShow(true)}>Show questions</Button>}>What people typed can be private. Only searches in Cloudflare’s ready-made search box are counted.</Empty> : (
        <Async query={query} needs={ANALYTICS}>
          {(data) => !data?.rows.length ? <Empty title="No questions in the last 30 days">Only searches in Cloudflare’s ready-made search box are counted here.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Question</th><th className="num">Searches</th><th className="num">Results opened</th><th className="num">Results found</th></tr></thead>
                <tbody>{data.rows.map((r) => <tr key={r.dimensions.inputQuery}><td><div className="cell" title={r.dimensions.inputQuery}>{r.dimensions.inputQuery}</div></td><td className="num">{num(r.sum.searchCount)}</td><td className="num">{num(r.sum.clickCount)}</td><td className={`num ${r.avg.totalResult === 0 ? 'am-bad' : ''}`}>{r.avg.totalResult < 0 ? '\u2013' : num(Math.round(r.avg.totalResult))}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Async>
      )}
    </Card>
  );
}
