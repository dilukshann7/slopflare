import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Copy, Download, Search, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiResponse, Method } from '../../../shared/types';
import rows from '../data/endpoints.json';
import { useAccount, useZones } from '../lib/account';
import { bridge, copy, refreshAll } from '../lib/api';
import { fill, params, parseEndpoints, search, type Endpoint } from '../lib/endpoints';
import { bytes } from '../lib/format';
import { ask, Badge, Button, Card, Empty, Field, IconButton, Page, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import './network.css';

const ALL = parseEndpoints(rows as string[][]);
const STEP = 150;
const METHODS: ['' | Method, string][] = [['', 'All'], ['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['PATCH', 'PATCH'], ['DELETE', 'DELETE']];
const isZone = (name: string) => /^zone_?(id|identifier|tag)$/i.test(name);

/** Lines break between the parts of a path, and what has to be filled in stands out. */
const Path = ({ path }: { path: string }) => <span className="api-path">{path.split(/(\{[^}]+\}|\/)/).map((part, i) => (part === '/' ? <span key={i}><wbr />/</span> : part.startsWith('{') ? <i key={i}>{part}</i> : part))}</span>;

export function Explorer() {
  const [text, setText] = useState('');
  const [method, setMethod] = useState<'' | Method>('');
  const [max, setMax] = useState(STEP);
  const [selected, setSelected] = useState<Endpoint | null>(null);
  const [zone, setZone] = useState('');
  /** A narrow window has room for one of the two. */
  const [show, setShow] = useState<'list' | 'request'>('list');
  const list = useRef<HTMLDivElement>(null);
  const { items, total } = useMemo(() => search(ALL, text, max, method || undefined), [text, method, max]);
  useEffect(() => {
    if (show === 'list') list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
  }, [show]);
  const find = (change: () => void) => {
    change();
    setMax(STEP);
    if (list.current) list.current.scrollTop = 0;
  };
  return (
    <Page title="API explorer" sub="The documented Cloudflare API, including products without their own page here.">
      <div className="api" data-show={show}>
        <section className="card api-side">
          <div className="api-find">
            <div className="search"><Search size={14} /><input type="search" autoFocus value={text} placeholder="Search, for example: waf rules" aria-label="Search endpoints" onChange={(e) => find(() => setText(e.target.value))} /></div>
            <Segmented label="Method" options={METHODS} value={method} onChange={(m) => find(() => setMethod(m))} />
          </div>
          <div className="api-list" ref={list}>
            {items.map((e) => (
              <button key={`${e.method} ${e.path}`} className="endpoint" aria-current={e === selected} onClick={() => { setSelected(e); setShow('request'); }}>
                <span className={`api-method ${e.method}`}>{e.method}</span>
                <span className="grow"><div>{e.summary || e.tag}</div><Path path={e.path} /></span>
              </button>
            ))}
            {!items.length && <Empty title="No endpoint matches">Try fewer words, or a part of the path.</Empty>}
            {total > items.length && <Button onClick={() => setMax(max + STEP)}>Show more</Button>}
          </div>
          <div className="table-foot">{total > items.length ? `First ${items.length} of ${total.toLocaleString('en-US')} endpoints` : `${total.toLocaleString('en-US')} endpoint${total === 1 ? '' : 's'}`}</div>
        </section>
        {selected ? <Request key={`${selected.method} ${selected.path}`} endpoint={selected} zone={zone} onZone={setZone} onBack={() => setShow('list')} /> : <Card><Empty title="Choose an endpoint">The account ID is filled in for you, and domains are chosen by name.</Empty></Card>}
      </div>
    </Page>
  );
}

function Request({ endpoint, zone, onZone, onBack }: { endpoint: Endpoint; /** The domain chosen last. */ zone: string; onZone: (id: string) => void; onBack: () => void }) {
  const client = useQueryClient();
  const account = useAccount();
  const zones = useZones();
  const names = params(endpoint.path);
  const [values, setValues] = useState<Record<string, string>>({ account_id: account.id, account_identifier: account.id, account_or_zone: 'accounts', account_or_zone_id: account.id, ...Object.fromEntries(names.filter(isZone).map((n) => [n, zone])) });
  const [query, setQuery] = useState<Record<string, string>>({});
  const [body, setBody] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string; response?: ApiResponse }>({});
  const answer = useRef<HTMLDivElement>(null);
  const missing = names.some((n) => !values[n]?.trim()) || endpoint.query.some((q) => q.endsWith('*') && !query[q.slice(0, -1)]?.trim());
  const unsupported = endpoint.body !== '' && endpoint.body !== 'json';
  const response = state.response;
  const output = response && (response.binary ? `${response.binary.bytes ? `${bytes(response.binary.bytes)} of ` : ''}${response.binary.contentType || 'binary data'}` : response.text ?? JSON.stringify({ result: response.result, ...(response.resultInfo ? { result_info: response.resultInfo } : {}), ...(response.errors.length ? { errors: response.errors } : {}) }, null, 2));
  useEffect(() => {
    if (response) answer.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [response]);

  const send = async () => {
    const path = fill(endpoint.path, values);
    let json: unknown;
    if (body.trim()) {
      try {
        json = JSON.parse(body);
      } catch (e) {
        setState({ error: `The body is not valid JSON: ${(e as Error).message}` });
        return;
      }
    }
    if (endpoint.method !== 'GET' && !(await ask({ title: `Send this ${endpoint.method} request?`, body: <><p>{endpoint.summary}</p><p className="mono" style={{ marginTop: 8 }}>{path}</p><p style={{ marginTop: 8 }}>It runs against your live account.</p></>, action: 'Send request', safe: endpoint.method !== 'DELETE' }))) return;
    setState((s) => ({ ...s, busy: true, error: undefined }));
    try {
      const response = await bridge.request({ method: endpoint.method, path, query, body: json });
      setState({ response });
      // Nobody can tell which pages show what this changed, so all of them load again when they are opened.
      if (response.ok && endpoint.method !== 'GET') void refreshAll(client);
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  const save = async () => {
    const saved = await bridge.saveText(output ?? '', `response${response?.text === undefined ? '.json' : '.txt'}`);
    if (saved?.ok) toast.ok(`Saved to ${saved.path}`);
    else if (saved) toast.error(saved.error ?? 'Could not save the file');
  };

  return (
    <div className="stack">
      <button className="crumb api-back" onClick={onBack}><ChevronLeft size={14} /> All endpoints</button>
      <Card title={<div className="grow api-title"><h2>{endpoint.summary || endpoint.tag}</h2><div className="row"><span className={`api-method ${endpoint.method}`}>{endpoint.method}</span><Path path={endpoint.path} /></div></div>} pad>
        <form className="stack" style={{ paddingTop: 8 }} onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {names.length > 0 && (
            <div className="api-fields">
              {names.map((name) => (
                <Field key={name} label={name}>
                  {isZone(name) && zones.data ? (
                    <select value={values[name] ?? ''} onChange={(e) => { setValues({ ...values, [name]: e.target.value }); onZone(e.target.value); }}><option value="">Choose a domain</option>{zones.data.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>
                  ) : name === 'account_or_zone' ? (
                    <select value={values[name]} onChange={(e) => setValues({ ...values, [name]: e.target.value, account_or_zone_id: e.target.value === 'accounts' ? account.id : zone })}><option>accounts</option><option>zones</option></select>
                  ) : name === 'account_or_zone_id' && values.account_or_zone === 'zones' && zones.data ? (
                    <select value={values[name]} onChange={(e) => { setValues({ ...values, [name]: e.target.value }); onZone(e.target.value); }}><option value="">Choose a domain</option>{zones.data.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>
                  ) : <input className="mono" value={values[name] ?? ''} spellCheck={false} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />}
                </Field>
              ))}
            </div>
          )}
          {endpoint.query.length > 0 && (
            <details className="api-query" open={endpoint.query.some((q) => q.endsWith('*'))}>
              <summary>Query parameters ({endpoint.query.length})</summary>
              <div className="api-fields">{endpoint.query.map((q) => { const name = q.replace(/\*$/, ''); return <Field key={q} label={q.endsWith('*') ? `${name} (required)` : name}><input className="mono" value={query[name] ?? ''} spellCheck={false} onChange={(e) => setQuery({ ...query, [name]: e.target.value })} /></Field>; })}</div>
            </details>
          )}
          {endpoint.body === 'json' && <Field label="JSON body"><textarea rows={7} value={body} spellCheck={false} placeholder="{}" onChange={(e) => setBody(e.target.value)} /></Field>}
          {unsupported && <p className="muted">This endpoint takes {endpoint.body}, which the explorer cannot send.</p>}
          {state.error && <p role="alert" className="net-error">{state.error}</p>}
          <div className="row wrap">
            <Button type="submit" kind="primary" busy={state.busy} disabled={missing || unsupported}>{!state.busy && <Send size={13} />} Send request</Button>
            <Button onClick={() => bridge.openExternal(`https://developers.cloudflare.com/search/?q=${encodeURIComponent(`${endpoint.summary} API`)}`)}>Search the docs</Button>
          </div>
        </form>
      </Card>
      {response && (
        <div ref={answer} style={{ scrollMarginBlock: 16 }}>
          <Card title={<><h2>Response</h2><Badge status={response.ok ? 'success' : 'error'} label={response.status ? `HTTP ${response.status}` : 'Not sent'} /><span className="muted small">{response.ms} ms</span></>} actions={<>{!response.binary && <IconButton label="Save response" onClick={save}><Download size={15} /></IconButton>}<IconButton label="Copy response" onClick={() => copy(output ?? '')}><Copy size={15} /></IconButton></>}>
            <div className="api-answer"><pre>{output}</pre></div>
          </Card>
        </div>
      )}
    </div>
  );
}
