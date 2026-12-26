import { CircleAlert, Info, LoaderCircle, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError } from '../lib/api';
import { dataRequest, readFound, scrapeRequest, type Found, type PartsForm } from '../lib/browser-more';
import { advice, fileName, NEW_RUN, WAITS } from '../lib/browser-run';
import { ago, dateTime, num, visible } from '../lib/format';
import { useKept } from '../lib/kept';
import { ask, Button, Card, Empty, ErrorBox, Field, FormError, IconButton } from '../ui/kit';
import { LongText } from './compute-parts';

const NEEDS = 'Browser Run Write';
const MODEL = 'https://developers.cloudflare.com/workers-ai/platform/pricing/';

interface Result { url: string; at: number; ms: number; title?: string; status?: number; found?: Found[]; data?: unknown }
interface Kept { busy?: 'parts' | 'data'; error?: Error; result?: Result }

/** Takes single parts out of a page, or lets a model answer a question about it. */
export function Extract({ kind, head, address, onAddress }: { kind: 'parts' | 'data'; head: ReactNode; address: string; onAddress: (address: string) => void }) {
  const account = useAccount(), [kept, change] = useKept<Kept>(['browser-run', account.id, 'extract'], {}), [form, setForm] = useState<PartsForm>({ ...NEW_RUN, wait: 'load', selectors: 'h1\nh2', question: '', shape: '' }), [problem, setProblem] = useState<string>(), [attempt, setAttempt] = useState(0), [shape, setShape] = useState(false);
  const set = (next: Partial<PartsForm>) => setForm({ ...form, ...next }), data = kind === 'data';
  const run = async () => {
    setAttempt(attempt + 1);
    const asked = (data ? dataRequest : scrapeRequest)({ ...form, address });
    if ('problem' in asked) return setProblem(asked.problem);
    setProblem(undefined);
    if (asked.risky && !(await ask({ title: 'Open this private address?', body: <><span className="mono">{visible(asked.url)}</span><br />It seems to contain a key or a link for one use. Cloudflare opens it, which can use it up.{data && ' A model reads the page as well.'}</>, action: 'Open page' }))) return;
    change((old) => ({ ...old, busy: kind, error: undefined }));
    try {
      const res = await call<unknown>({ method: 'POST', path: `/accounts/${account.id}/browser-run/${data ? 'json' : 'scrape'}`, body: asked.body }), meta = res.meta as { title?: string; status?: number } | undefined;
      change(() => ({ result: { url: asked.url, at: Date.now(), ms: res.ms, title: meta?.title, status: meta?.status, ...(data ? { data: res.result ?? null } : { found: readFound(res.result) }) } }));
    } catch (error) { change((old) => ({ ...old, busy: undefined, error: error as Error })); }
  };
  const tip = kept.error instanceof CfError && !kept.error.denied ? advice(kept.error.status, kept.error.message) : undefined, { result } = kept;
  return (
    <>
      <Card title="Open a page" actions={head} pad>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!kept.busy) void run(); }}>
          <div className="note-box"><Info size={16} /><div>{data ? <>This takes browser time like any other page, and also uses Workers AI: a model reads the page and answers. Both count towards your plan. <button type="button" className="link go" onClick={() => bridge.openExternal(MODEL)}>Read about the prices of Workers AI</button></> : 'This takes browser time like any other page. Workers Free has 10 minutes per day, Workers Paid 10 hours per month, and each hour after that costs $0.09.'}</div></div>
          <div className="tools-scan">
            <Field label="Address" hint="The address is not saved. It is forgotten when you close Slopflare."><input value={address} placeholder="https://example.com" spellCheck={false} autoComplete="off" onChange={(e) => onAddress(e.target.value)} /></Field>
            <Button type="submit" kind="primary" busy={!!kept.busy} disabled={!address.trim()}>{data ? 'Ask about page' : 'Get parts'}</Button>
          </div>
          <FormError error={problem} attempt={attempt} />
          {!problem && kept.busy && <p className="tools-wait" role="status"><LoaderCircle size={15} className="spin" /> {kept.busy === 'data' ? 'Cloudflare opens the page, and a model reads it. This can take a minute.' : 'Cloudflare is opening the page. This can take up to a minute.'}</p>}
          {!problem && !kept.busy && kept.error && <><ErrorBox error={kept.error} bare needs={NEEDS} />{tip && <p className="muted small">{tip}</p>}</>}
          {data ? (
            <>
              <Field label="What you want to know"><textarea rows={3} value={form.question} placeholder="List all products with their name, price and whether they are in stock" onChange={(e) => set({ question: e.target.value })} /></Field>
              {shape ? <Field label="Shape of the answer" hint="A JSON schema. The answer has exactly these fields then."><textarea rows={6} className="mono" value={form.shape} spellCheck={false} placeholder={'{\n  "type": "object",\n  "properties": { "products": { "type": "array", "items": { "type": "object" } } }\n}'} onChange={(e) => set({ shape: e.target.value })} /></Field> : <div><button type="button" className="link" onClick={() => setShape(true)}>Say exactly which fields the answer has</button></div>}
            </>
          ) : <Field label="CSS selectors" hint="One per line. Each one finds all elements that match, such as h2, .price or a[href]."><textarea rows={3} className="mono" value={form.selectors} spellCheck={false} onChange={(e) => set({ selectors: e.target.value })} /></Field>}
          <div className="run-options"><Field label="Wait until"><select value={form.wait} onChange={(e) => set({ wait: e.target.value as PartsForm['wait'] })}>{WAITS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field></div>
        </form>
      </Card>
      {result && (
        <>
          <section className="card pad row between run-head"><div className="run-about"><h2>{result.title ?? 'Result'}</h2><div className="mono break">{visible(result.url)}</div><div className="muted small" title={dateTime(result.at)}>Opened {ago(result.at)}, took {num(result.ms / 1000)} s</div></div><IconButton label="Remove this result" onClick={() => change(() => ({}))}><X size={16} /></IconButton></section>
          {result.status !== undefined && result.status >= 400 && <div className="warn-box tools-warn"><CircleAlert size={16} /><div>The website answered with an error (HTTP {result.status}), so this is probably its error page.</div></div>}
          {result.found && <Parts url={result.url} found={result.found} />}
          {'data' in result && <Card title="Answer" pad><p className="muted small tools-lead">A model wrote this. Check what matters to you.</p><LongText text={JSON.stringify(result.data, null, 2) ?? 'null'} label="Answer" file={fileName(result.url, 'data')} /></Card>}
        </>
      )}
    </>
  );
}

const SHOWN = 100;
function Parts({ url, found }: { url: string; found: Found[] }) {
  return (
    <>
      {found.map(({ selector, items }) => (
        <Card key={selector} title={<><h2 className="mono">{selector}</h2><span className="count">{num(items.length)}</span></>}>
          {!items.length ? <Empty title="Nothing on the page matches">Check the selector. The page may also build this part later, so let Cloudflare wait longer.</Empty> : (
            <div className="table-wrap tools-parts"><table>
              <thead><tr><th>Text</th>{items.some((i) => i.link) && <th>Leads to</th>}</tr></thead>
              <tbody>{items.slice(0, SHOWN).map((i, n) => <tr key={n}><td>{i.text || <span className="faint">No text</span>}</td>{items.some((x) => x.link) && <td className="mono break">{i.link}</td>}</tr>)}</tbody>
            </table></div>
          )}
          {items.length > SHOWN && <div className="table-foot"><span>These are the first {SHOWN}. The file below has all of them.</span></div>}
        </Card>
      ))}
      <Card title="Everything as JSON" pad><LongText text={JSON.stringify(found, null, 2)} label="All parts as JSON" file={fileName(url, 'parts')} /></Card>
    </>
  );
}
