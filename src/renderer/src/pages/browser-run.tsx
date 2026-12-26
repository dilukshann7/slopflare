import { CircleAlert, Download, FileText, Info, LoaderCircle, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError } from '../lib/api';
import { advice, base64Bytes, fileName, FORMATS, missing, NEW_RUN, readRun, runRequest, SIZES, WAITS, type Format, type PageRun, type RunForm } from '../lib/browser-run';
import { ago, bytes, dateTime, num, visible } from '../lib/format';
import { useKept } from '../lib/kept';
import { go } from '../lib/route';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Button, Card, ErrorBox, Field, FormError, IconButton, Page, Segmented, Tabs } from '../ui/kit';
import { CrawlPage, CrawlPart } from './browser-run-crawl';
import { Extract } from './browser-run-extract';
import { BrowserOverview } from './browser-run-overview';
import { BrowserPage, OpenBrowsers, PastBrowsers } from './browser-run-sessions';
import { LongText, OpenInCloudflare } from './compute-parts';
import './tools.css';
import './lookup.css';

const NEEDS = 'Browser Run';
const PRICING = 'https://developers.cloudflare.com/browser-run/pricing/';

interface Kept {
  busy?: boolean;
  error?: Error;
  run?: PageRun;
  /** What was asked for but did not come. */
  without?: string[];
}

type Tab = 'overview' | 'page' | 'crawl' | 'browsers';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['page', 'Open a page'], ['crawl', 'Crawl a website'], ['browsers', 'Browsers']];

export function BrowserRun({ tab: at, id }: { tab?: string; id?: string }) {
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', [range, setRange] = useRange('browser-run', '7d');
  if (id && tab === 'crawl') return <CrawlPage key={id} id={id} />;
  if (id && tab === 'browsers') return <BrowserPage key={id} id={id} />;
  return (
    <Page title="Browser Run" part={tab === 'overview' ? undefined : TABS.find(([t]) => t === tab)![1]} actions={<>{tab === 'overview' && <RangePicker value={range} onChange={setRange} />}<OpenInCloudflare path="workers/browser-run" /></>}>
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('browser-run', ...(t === 'overview' ? [] : [t]))} />
      {tab === 'overview' ? <BrowserOverview range={range} /> : tab === 'page' ? <TryIt /> : tab === 'crawl' ? <CrawlPart /> : <div className="stack"><OpenBrowsers /><PastBrowsers /></div>}
    </Page>
  );
}

type Way = 'page' | 'parts' | 'data';
/** Opens one page: as a whole, only parts of it, or with a question for a model. */
function TryIt() {
  const account = useAccount();
  // The address may be a secret, so it stays in memory and never becomes a part of the page's address.
  const [kept, change] = useKept<Kept>(['browser-run', account.id], {}), [way, setWay] = useState<Way>('page'), [address, setAddress] = useState('');
  const results = useRef<HTMLElement>(null);
  const seen = useRef(kept.run);
  // In a small window, a new result is below the form. One from before is not what the user came back for.
  useEffect(() => {
    if (kept.run !== seen.current) results.current?.scrollIntoView();
    seen.current = kept.run;
  }, [kept.run]);
  const head = <Segmented label="How to open it" value={way} onChange={setWay} options={[['page', 'Whole page'], ['parts', 'Parts of it'], ['data', 'Data with AI']]} />;
  return (
    <div className="stack">
      {way === 'page' ? <OpenPage head={head} address={address} onAddress={setAddress} kept={kept} change={change} /> : <Extract key={way} kind={way} head={head} address={address} onAddress={setAddress} />}
      {way === 'page' && kept.run && <Results top={results} run={kept.run} without={kept.without ?? []} onClear={() => change(() => ({}))} />}
    </div>
  );
}

/* ---------- Opening a page ---------- */

function OpenPage({ head, address, onAddress, kept, change }: { head: ReactNode; address: string; onAddress: (address: string) => void; kept: Kept; change: (next: (old: Kept) => Kept) => void }) {
  const account = useAccount();
  const [rest, setForm] = useState<RunForm>(NEW_RUN), form = { ...rest, address };
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const set = (next: Partial<RunForm>) => setForm({ ...form, ...next });
  const pick = (id: Format, on: boolean) => set({ formats: FORMATS.map(([f]) => f).filter((f) => (f === id ? on : form.formats.includes(f))) });

  const run = async () => {
    setAttempt(attempt + 1);
    const request = runRequest(form), { formats } = form;
    if ('problem' in request) return setProblem(request.problem);
    setProblem(undefined);
    if (request.risky && !(await ask({ title: 'Open this private address?', body: <><span className="mono">{visible(request.url)}</span><br />It seems to contain a key or a link for one use. Cloudflare opens it, which can use it up.</>, action: 'Open page' }))) return;
    change((old) => ({ ...old, busy: true, error: undefined }));
    try {
      const res = await call<unknown>({ method: 'POST', path: `/accounts/${account.id}/browser-run/snapshot`, body: request.body });
      const found = readRun(res.result, { url: request.url, formats, at: Date.now(), ms: res.ms, meta: res.meta });
      change(() => ({ run: found, without: missing(found, formats) }));
    } catch (error) {
      // The result before this one stays, because it cost browser time.
      change((old) => ({ ...old, busy: false, error: error as Error }));
    }
  };
  const tip = kept.error instanceof CfError && !kept.error.denied ? advice(kept.error.status, kept.error.message) : undefined;
  return (
    <Card title="Open a page" actions={head} pad>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!kept.busy) void run(); }}>
        <div className="note-box"><Info size={16} /><div>Cloudflare opens the address from its own network, so addresses inside your network do not work. Every page takes browser time. Workers Free has 10 minutes per day. Workers Paid has 10 hours per month, and each hour after that costs $0.09. <button type="button" className="link go" onClick={() => bridge.openExternal(PRICING)}>Read about the prices</button></div></div>
        <div className="tools-scan">
          <Field label="Address" hint="The address is not saved. It is forgotten when you close Slopflare."><input value={form.address} placeholder="https://example.com" spellCheck={false} autoComplete="off" onChange={(e) => onAddress(e.target.value)} /></Field>
          <Button type="submit" kind="primary" busy={kept.busy} disabled={!form.address.trim()}>Open page</Button>
        </div>
        {/* Right below the button, because the options reach out of a small window. */}
        <FormError error={problem} attempt={attempt} />
        {!problem && kept.busy && <p className="tools-wait" role="status"><LoaderCircle size={15} className="spin" /> Cloudflare is opening the page. This can take up to a minute.</p>}
        {!problem && !kept.busy && kept.error && <><ErrorBox error={kept.error} bare needs={`${NEEDS} Write`} />{tip && <p className="muted small">{tip}</p>}</>}
        <fieldset className="run-formats"><legend>What you get</legend>
          {FORMATS.map(([id, label]) => <label key={id} className="check"><input type="checkbox" checked={form.formats.includes(id)} onChange={(e) => pick(id, e.target.checked)} /> {label}</label>)}
        </fieldset>
        <div className="run-options">
          <Field label="Window"><select value={form.size} onChange={(e) => set({ size: e.target.value as RunForm['size'] })}>{SIZES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          {form.size === 'own' && <><Field label="Width in pixels"><input inputMode="numeric" value={form.width} onChange={(e) => set({ width: e.target.value })} /></Field><Field label="Height in pixels"><input inputMode="numeric" value={form.height} onChange={(e) => set({ height: e.target.value })} /></Field></>}
          <Field label="Wait until"><select value={form.wait} onChange={(e) => set({ wait: e.target.value as RunForm['wait'] })}>{WAITS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          {form.formats.includes('pdf') && <Field label="Paper"><select value={form.paper} onChange={(e) => set({ paper: e.target.value as RunForm['paper'] })}><option value="a4">A4</option><option value="letter">US Letter</option></select></Field>}
        </div>
        {(form.formats.includes('screenshot') || form.formats.includes('pdf')) && (
          <div className="row wrap run-boxes">
            {form.formats.includes('screenshot') && <label className="check"><input type="checkbox" checked={form.fullPage} onChange={(e) => set({ fullPage: e.target.checked })} /> Picture of the whole page, not only of what fits in the window</label>}
            {form.formats.includes('pdf') && <label className="check"><input type="checkbox" checked={form.landscape} onChange={(e) => set({ landscape: e.target.checked })} /> PDF in landscape format</label>}
          </div>
        )}
      </form>
    </Card>
  );
}

/* ---------- Results ---------- */

const toBlob = (base64: string, type: string) => new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type });

/** Windows asks where to put the file. */
function save(base64: string, type: string, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(toBlob(base64, type));
  link.download = name;
  link.click();
  // The download reads it a moment later.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function Results({ top, run, without, onClear }: { top: Ref<HTMLElement>; run: PageRun; without: string[]; onClear: () => void }) {
  const head = (title: string, size?: ReactNode) => <><h2>{title}</h2>{size && <span className="count">{size}</span>}</>;
  return (
    <>
      <section ref={top} className="card pad row between run-head">
        <div className="run-about"><h2>{run.title ?? 'Result'}</h2><div className="mono break">{visible(run.url)}</div>{run.arrived && <div className="muted small break">Sent on to <span className="mono">{visible(run.arrived)}</span></div>}<div className="muted small" title={dateTime(run.at)}>Opened {ago(run.at)}, took {num(run.ms / 1000)} s</div></div>
        <IconButton label="Remove this result" onClick={onClear}><X size={16} /></IconButton>
      </section>
      {run.status !== undefined && run.status >= 400 && <div className="warn-box tools-warn"><CircleAlert size={16} /><div>The website answered with an error (HTTP {run.status}), so this is probably its error page.</div></div>}
      {without.length > 0 && <div className="warn-box tools-warn"><CircleAlert size={16} /><div>Cloudflare did not send this: {without.join(', ')}.</div></div>}
      {run.picture && (
        <Card title={head('Picture', bytes(base64Bytes(run.picture)))} actions={<Button onClick={() => save(run.picture!, 'image/png', fileName(run.url, 'picture.png'))}><Download size={14} /> Save picture</Button>}>
          <div className="tools-picture" tabIndex={0} role="region" aria-label="Picture of the page"><img src={`data:image/png;base64,${run.picture}`} alt={`The page at ${new URL(run.url).hostname} as Cloudflare saw it`} /></div>
        </Card>
      )}
      {run.pdf && (
        <Card pad>
          <div className="row run-file"><FileText size={20} /><div className="grow"><h2>PDF</h2><div className="muted small">{bytes(base64Bytes(run.pdf))}</div></div><Button onClick={() => save(run.pdf!, 'application/pdf', fileName(run.url, 'page.pdf'))}><Download size={14} /> Save PDF</Button></div>
        </Card>
      )}
      {run.markdown !== undefined && <Card title="Text as Markdown" pad>{run.markdown.trim() ? <LongText text={run.markdown} label="Text of the page" file={fileName(run.url, 'text')} ending=".md" /> : <p className="muted">The page has no text.</p>}</Card>}
      {run.html !== undefined && <Card title={head('HTML', bytes(new Blob([run.html]).size))} pad>{run.html ? <LongText text={run.html} label="HTML of the page" file={fileName(run.url, 'page')} ending=".html" /> : <p className="muted">The page is empty.</p>}</Card>}
      {run.links && <Card title={head('Links', num(run.links.length))} pad>{run.links.length ? <LongText text={run.links.join('\n')} label="Links on the page" file={fileName(run.url, 'links')} /> : <p className="muted">The page has no links.</p>}</Card>}
    </>
  );
}
