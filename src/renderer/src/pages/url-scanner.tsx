import { CircleAlert, CircleCheck, Download, ExternalLink, Info, LoaderCircle, ScanSearch, TriangleAlert } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, CfError, copy, enc, saveAs, useAction, useApi } from '../lib/api';
import { ago, bytes, country, dateTime, num, visible } from '../lib/format';
import { go } from '../lib/route';
import { cutNote, FROM, MOST_SCANS, optionsBody, readScan, readSearch, scanErrors, scanProgress, scanQuery, scanTarget, SCREENS, USUAL, type FoundScan, type Scan, type ScanOptions, type ScanRequest, type Screen, type Visibility } from '../lib/scan';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, FormError, Page, SearchBox, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import { LongText, OpenInCloudflare, usePolling } from './compute-parts';
import { LookupLink } from './lookup';
import './access.css';
import './security.css';
import './tools.css';

const NEEDS = 'URL Scanner';

/** The scanner has another form of answer than the rest of Cloudflare's API. */
async function scanner<T>(req: ApiRequest): Promise<T> {
  const res = await bridge.request<T>(req);
  if (!res.ok) throw new CfError(scanErrors(res), res.status);
  return res.result as T;
}

export function UrlScanner({ id }: { id?: string }) {
  return id ? <Report id={id} /> : <Scans />;
}

/** Shows an address as text. Nothing here leads to it, because it may be harmful. */
const Address = ({ url }: { url: string }) => <span className="mono break">{visible(url)}</span>;

/** The scanner writes a country as its code or as its name. */
const placeName = (text: string) => (/^[A-Z]{2}$/.test(text) ? country(text) : text);

/* ---------- Scans ---------- */

interface Search {
  mine: boolean;
  text: string;
  malicious: boolean;
}

function Scans() {
  const account = useAccount();
  const [search, setSearch] = useState<Search>({ mine: true, text: '', malicious: false });
  const [typed, setTyped] = useState('');
  const base = `/accounts/${account.id}/urlscanner/v2`;
  const q = scanQuery(search);
  // Without a filter, Cloudflare would list what strangers scan.
  const query = useApi(['url-scans', account.id, q], () => scanner<unknown>({ path: `${base}/search`, query: { q, size: MOST_SCANS } }).then(readSearch), { enabled: !!q, keep: true });
  const change = (next: Partial<Search>) => setSearch({ ...search, text: typed, ...next });
  const find = (host: string) => {
    setTyped(host);
    setSearch({ mine: false, text: host, malicious: false });
  };
  return (
    <Page title="URL Scanner" sub="Look into a web address without opening it yourself." actions={<OpenInCloudflare path="security-center/investigate" />}>
      <NewScan base={base} onFind={find} />
      <Card title={<><h2>Earlier scans</h2>{!!q && !!query.data?.length && <span className="count">{num(query.data.length)}{query.data.length >= MOST_SCANS && '+'}</span>}</>} actions={(
        <form className="row wrap" onSubmit={(e) => { e.preventDefault(); change({}); }}>
          <Segmented label="Whose scans" value={search.mine ? 'mine' : 'all'} onChange={(v) => change({ mine: v === 'mine' })} options={[['mine', 'Yours'], ['all', 'Everybody’s']]} />
          <SearchBox value={typed} onChange={(text) => { setTyped(text); if (!text) change({ text: '' }); }} placeholder="Domain or address" />
          <Button type="submit">Search</Button>
        </form>
      )}>
        <label className="check tools-check"><input type="checkbox" checked={search.malicious} onChange={(e) => change({ malicious: e.target.checked })} /> Only harmful pages</label>
        {!q ? <Empty title="Search the scans of everybody">Enter a domain or an address, then press Enter. You see public scans, and your own.</Empty> : (
          <Async query={query} needs={`${NEEDS} Read`}>
            {(scans) => !scans.length ? (
              search.mine && !search.text && !search.malicious ? <Empty title="You have not scanned anything yet">Scan an address above. The report stays here for later.</Empty> : <Empty title="No scan was found" action={<Button onClick={() => { setTyped(''); setSearch({ mine: true, text: '', malicious: false }); }}>Show your scans</Button>}>{search.mine ? 'You have not scanned this. Look at everybody’s scans, or scan it yourself.' : 'Nobody has made a public scan of this lately.'}</Empty>
            ) : <><Found scans={scans} />{cutNote(scans) && <p className="table-foot">{cutNote(scans)}</p>}</>}
          </Async>
        )}
      </Card>
    </Page>
  );
}

function Found({ scans }: { scans: FoundScan[] }) {
  return (
    <div className="table-wrap tools-found">
      <table>
        <thead><tr><th>Scanned address</th><th>Finding</th><th>Server in</th><th className="num">Requests</th><th>Who can see it</th><th>When</th></tr></thead>
        <tbody>{scans.map((s) => (
          <tr key={s.id}>
            <td><div className="cell"><button type="button" className="link" title={`Open the report of ${visible(s.url)}`} onClick={() => go('url-scanner', s.id)}>{visible(s.url)}</button></div></td>
            <td>{s.malicious ? <Badge status="critical" label="Harmful" /> : s.malicious === undefined || !s.requests ? '\u2013' : <Badge status="success" label="Nothing found" />}</td>
            <td>{s.country ? placeName(s.country) : '\u2013'}</td>
            <td className="tools-num">{num(s.requests)}</td>
            <td>{s.visibility ? <Seen visibility={s.visibility} /> : '\u2013'}</td>
            <td><span title={dateTime(s.time)}>{ago(s.time)}</span></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const Seen = ({ visibility }: { visibility: string }) => (/^public$/i.test(visibility) ? <span>Everybody</span> : <span title="Everybody who knows the address of the report can open it">With the link</span>);

const CHOICES: [Visibility, string, string][] = [
  ['Unlisted', 'Unlisted', 'The report is in no list and no search. Everybody who has its link can still open it. Not part of the Free plan.'],
  ['Public', 'Public', 'Everybody can find the report, with the address and the picture of the page.'],
];

function NewScan({ base, onFind }: { base: string; onFind: (host: string) => void }) {
  const account = useAccount();
  const [text, setText] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('Unlisted');
  const [screens, setScreens] = useState<Screen[]>(['desktop']);
  const [more, setMore] = useState<ScanOptions>(USUAL), set = (next: Partial<ScanOptions>) => setMore((old) => ({ ...old, ...next }));
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const made = useRef('');
  const scan = useAction(async (url: string) => {
    const answer = await scanner<{ uuid: string; visibility?: string }>({ method: 'POST', path: `${base}/scan`, body: { url, visibility, screenshotsResolutions: screens, ...optionsBody(more) } });
    if (visibility === 'Unlisted' && /^public$/i.test(answer.visibility ?? '')) toast.error('Cloudflare made this scan public, although you asked for an unlisted one.');
    made.current = answer.uuid;
  }, { refresh: [['url-scans', account.id]], needs: NEEDS, inline: true, onDone: () => go('url-scanner', made.current) });
  const target = scanTarget(text);
  const refusal = scan.error instanceof CfError ? scan.error : scan.error?.cause;
  const recent = refusal instanceof CfError && refusal.status === 409;

  const submit = async () => {
    setAttempt(attempt + 1);
    if ('problem' in target) return setProblem(target.problem);
    if (!screens.length) return setProblem('Choose at least one picture.');
    const options = optionsBody(more);
    if ('problem' in options) return setProblem(options.problem as string);
    setProblem(undefined);
    const shown = <Address url={target.url} />;
    if (visibility === 'Public') {
      if (!(await ask({ title: 'Make a public scan?', body: <>{shown}<br />Everybody can then find this address, the picture of the page and what it loads. You cannot take it back.{target.risky && <><br /><b>This address looks private. Whoever sees it could use it.</b></>}</>, action: 'Scan publicly' }))) return;
    } else if (target.risky && !(await ask({ title: 'Scan this private address?', body: <>{shown}<br />It seems to contain a key or a link for one use. Cloudflare opens it, which can use it up, and it becomes part of the report.</>, action: 'Scan it' }))) return;
    scan.mutate(target.url);
  };
  return (
    <Card title="Scan an address" pad>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!scan.isPending) void submit(); }}>
        <div className="tools-scan">
          <Field label="Address" hint="Cloudflare opens the page from its own network. Do not scan links that are meant only for you."><input value={text} placeholder="https://example.com" spellCheck={false} autoComplete="off" onChange={(e) => { setText(e.target.value); if (scan.error) scan.reset(); }} /></Field>
          <Button type="submit" kind="primary" busy={scan.isPending} disabled={!text.trim()}>{!scan.isPending && <ScanSearch size={15} />} {visibility === 'Public' ? 'Scan publicly' : 'Scan'}</Button>
        </div>
        <div className="tools-options">
          <fieldset><legend>Who can see the report</legend>
            {CHOICES.map(([id, label, help]) => <label key={id} className="tools-choice"><input type="radio" name="visibility" checked={visibility === id} onChange={() => setVisibility(id)} /><span><b>{label}</b><small>{help}</small></span></label>)}
          </fieldset>
          <fieldset><legend>Pictures of the page</legend>
            {SCREENS.map(([id, label]) => <label key={id} className="check"><input type="checkbox" checked={screens.includes(id)} onChange={(e) => setScreens(SCREENS.map(([s]) => s).filter((s) => (s === id ? e.target.checked : screens.includes(s))))} /> {label}</label>)}
          </fieldset>
        </div>
        <details className="ac-more">
          <summary>More options</summary>
          <div className="stack">
            <p className="muted">Some pages show something harmful only to certain visitors, for example to phones or to people of one country.</p>
            <div className="ts-look">
              <Field label="Open it from"><select value={more.country} onChange={(e) => set({ country: e.target.value })}><option value="">Cloudflare chooses</option>{FROM.map((c) => [c, country(c)]).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
              <Field label="Referring page (optional)" hint="The page that the visitor seems to come from."><input value={more.referer} placeholder="https://www.google.com/" spellCheck={false} autoComplete="off" onChange={(e) => set({ referer: e.target.value })} /></Field>
            </div>
            <Field label="User agent (optional)" hint="What the browser says that it is."><input className="mono" value={more.agent} placeholder="Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X)" spellCheck={false} autoComplete="off" onChange={(e) => set({ agent: e.target.value })} /></Field>
            <Field label="More headers (optional)" hint="One per line. Leave out passwords and keys: everything that is sent can become part of the report."><textarea className="mono" rows={3} value={more.headers} placeholder="Accept-Language: de" spellCheck={false} onChange={(e) => set({ headers: e.target.value })} /></Field>
          </div>
        </details>
        <FormError error={problem ?? scan.error} attempt={attempt} />
        {!problem && recent && 'url' in target && <div><Button onClick={() => onFind(new URL(target.url).hostname)}>Look for the recent scan</Button></div>}
      </form>
    </Card>
  );
}

/* ---------- One report ---------- */

type Loaded = { waiting: string } | { scan: Scan };
const STATES: Record<string, string> = { queued: 'The scan is waiting for its turn.', inprogress: 'Cloudflare is looking at the page.' };

function Report({ id }: { id: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/urlscanner/v2/result/${enc(id)}`;
  const query = useApi<Loaded>(['url-scan', account.id, id], async () => {
    const res = await bridge.request<Record<string, never>>({ path });
    const waiting = scanProgress(res);
    if (waiting) return { waiting };
    if (!res.ok || !res.result) throw new CfError(scanErrors(res), res.status);
    return { scan: readScan(res.result) };
  });
  const loaded = query.data, scan = loaded && 'scan' in loaded ? loaded.scan : undefined;
  // Cloudflare asks to wait 10 to 30 seconds between two questions.
  usePolling(`url-scan/${id}`, !!loaded && 'waiting' in loaded, 10_000, query.refetch);
  return (
    <Page
      title={scan ? visible(scan.title ?? scan.finalUrl ?? scan.url) : 'Scan report'} back={{ label: 'URL Scanner', onClick: () => go('url-scanner') }}
      sub={scan && <>Scanned {ago(scan.time)}{scan.facts.from && ` from ${placeName(scan.facts.from)}`}</>}
      actions={scan && <>{scan.report && <Button onClick={() => copy(scan.report!, 'Link copied')}>Copy link</Button>}{scan.report && <Button onClick={() => bridge.openExternal(scan.report!)}><ExternalLink size={14} /> Open in Cloudflare Radar</Button>}<SaveReport scan={scan} base={`/accounts/${account.id}/urlscanner/v2`} /></>}
    >
      <Async query={query} bare rows={8} needs={`${NEEDS} Read`}>
        {(data) => 'waiting' in data ? (
          <Card><div className="empty" role="status"><LoaderCircle size={22} className="spin" /><h3>{STATES[data.waiting.toLowerCase().replace(/[^a-z]/g, '')] ?? 'The scan is not finished yet.'}</h3><p>This usually takes less than a minute. The report opens here by itself, and you find it under your scans later.</p></div></Card>
        ) : <Details scan={data.scan} base={`/accounts/${account.id}/urlscanner/v2`} />}
      </Async>
    </Page>
  );
}

const VERDICTS: Record<Scan['verdict'], { icon: ReactNode; title: string; text: string }> = {
  malicious: { icon: <CircleAlert size={20} />, title: 'Harmful', text: 'Cloudflare found this page harmful when it was scanned. Do not open it, and do not enter anything there.' },
  clean: { icon: <CircleCheck size={20} />, title: 'Nothing harmful found', text: 'That is what Cloudflare saw during the scan. It is no promise that the page is safe.' },
  none: { icon: <Info size={20} />, title: 'No finding', text: 'Cloudflare did not say whether this page is harmful.' },
};

/** The whole report as Cloudflare gives it, for other programs. It has more in it than this page. */
function SaveReport({ scan, base }: { scan: Scan; base: string }) {
  const [busy, setBusy] = useState(false);
  const save = async (kind: string) => {
    if (!(await ask({ title: 'Save the report?', body: 'The file also has the values of cookies that the page set during the scan, and everything that was sent to it.', action: 'Save report', safe: true }))) return;
    setBusy(true);
    await saveAs({ path: `${base}/${kind}/${enc(scan.id)}` }, `scan-${scan.id.slice(0, 8)}.${kind === 'har' ? 'har' : 'json'}`, `${NEEDS} Read`).finally(() => setBusy(false));
  };
  return <select className="sc-save" aria-label="Save the report" value="" disabled={busy} onChange={(e) => void save(e.target.value)}><option value="">Save report</option><option value="result">Everything, as JSON</option><option value="har">Requests, as HAR</option></select>;
}

type Part = 'requests' | 'domains' | 'certificates' | 'technologies' | 'cookies' | 'links' | 'console' | 'source';

function Details({ scan, base }: { scan: Scan; base: string }) {
  const [part, setPart] = useState<Part>('requests');
  const verdict = VERDICTS[scan.verdict], { facts } = scan;
  const moved = scan.finalUrl && scan.finalUrl !== scan.url;
  const target = scan.finalUrl ?? scan.url;
  const openPage = async () => {
    if (await ask({ title: 'Open this page in your browser?', body: <><Address url={target} /><br />This opens <b>{new URL(target).hostname}</b>. {scan.verdict === 'malicious' ? 'Cloudflare found this page harmful. It can steal passwords or put programs on your computer.' : 'It is a page that somebody scanned, perhaps because it looked suspicious. A scan cannot promise that it is safe.'}</>, action: scan.verdict === 'malicious' ? 'Open harmful page' : 'Open page' })) void bridge.openExternal(target);
  };
  const rows: [string, ReactNode][] = [
    ['Scanned address', <><Address url={scan.url} /> <CopyButton text={scan.url} label="Copy scanned address" /></>],
    ['Led to', moved && <Address url={scan.finalUrl!} />],
    ['Status code', facts.status], ['IP address', facts.ip && <LookupLink value={facts.ip} />], ['Network', facts.network], ['Server in', facts.place && placeName(facts.place)], ['Server program', facts.server],
    ['First to be seen after', scan.firstPaint !== undefined && `${num(scan.firstPaint / 1000)} seconds`],
    ['Certificate from', facts.issuer && `${facts.issuer}${facts.certificateDays !== undefined ? `, valid for ${num(facts.certificateDays)} days` : ''}`],
    ['Kind of site', scan.categories.join(', ')], ['Popularity', facts.rank && `${facts.rank} on Cloudflare Radar`],
    ['Who can see this', scan.visibility && (/^public$/i.test(scan.visibility) ? 'Everybody can find this report' : 'Only people with the link to this report')],
  ];
  const parts: [Part, string][] = [['requests', `Requests ${num(scan.requests.length)}`], ['domains', `Domains ${num(scan.domains.length)}`], ['certificates', `Certificates ${num(scan.certificates.length)}`], ['technologies', `Technologies ${num(scan.technologies.length)}`], ['cookies', `Cookies ${num(scan.cookies.length)}`], ['links', `Links ${num(scan.links.length)}`], ['console', `Console ${num(scan.console.length)}`], ...(scan.loaded ? [['source', 'Page source'] as [Part, string]] : [])];
  return (
    <div className="stack">
      <div className="tools-verdict" data-verdict={scan.verdict}>
        {verdict.icon}
        <div className="grow"><strong>{verdict.title}</strong><p>{verdict.text}</p>{scan.verdict === 'malicious' && scan.reasons.length > 0 && <p>Reason: {scan.reasons.join(', ')}</p>}</div>
      </div>
      {!scan.loaded && <div className="warn-box tools-warn"><TriangleAlert size={16} /><div>The page could not be opened during the scan, so parts of this report are missing.</div></div>}
      <div className="tools-report">
        <Picture scan={scan} base={base} />
        <Card title="Page" actions={target.startsWith('https://') && URL.canParse(target) && <Button onClick={openPage}><ExternalLink size={14} /> Open page</Button>} pad>
          <dl className="kv-list">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </Card>
      </div>
      <Segmented label="Part of the report" value={part} onChange={setPart} options={parts} />
      {part === 'requests' ? <Requests scan={scan} /> : part === 'domains' ? <Domains scan={scan} /> : part === 'certificates' ? <Certificates scan={scan} /> : part === 'technologies' ? <Technologies scan={scan} /> : part === 'cookies' ? <Cookies scan={scan} /> : part === 'links' ? <Links scan={scan} /> : part === 'console' ? <Console scan={scan} /> : <Source scan={scan} base={base} />}
    </div>
  );
}

function Picture({ scan, base }: { scan: Scan; base: string }) {
  const [screen, setScreen] = useState<Screen>(scan.screens[0]);
  const request: ApiRequest = { path: `${base}/screenshots/${enc(scan.id)}.png`, query: { resolution: screen } };
  const query = useApi(['url-scan-picture', scan.id, screen], async () => {
    const res = await bridge.request(request);
    if (!res.ok) throw new CfError(scanErrors(res), res.status);
    return { src: res.binary?.base64 && /^image\/png\b/.test(res.binary.contentType) ? `data:image/png;base64,${res.binary.base64}` : undefined };
  }, { enabled: scan.loaded });
  const what = visible(scan.title ?? scan.url);
  return (
    <Card title="Picture" actions={<>{scan.screens.length > 1 && <Segmented label="Taken as" value={screen} onChange={setScreen} options={SCREENS.filter(([id]) => scan.screens.includes(id))} />}{query.data && <Button onClick={() => saveAs(request, `scan-${scan.id.slice(0, 8)}-${screen}.png`, `${NEEDS} Read`)}><Download size={14} /> Save picture</Button>}</>}>
      {!scan.loaded || (query.error && query.error.status === 404) ? <p className="tools-sub">There is no picture of this page.</p> : (
        <Async query={query} rows={5} needs={`${NEEDS} Read`}>
          {({ src }) => src ? <div className="tools-picture"><img src={src} alt={`The page “${what}” as Cloudflare saw it`} /></div> : <p className="tools-sub">This picture cannot be shown here. Save it to look at it.</p>}
        </Async>
      )}
    </Card>
  );
}

const STEP = 100;
const KINDS: Record<string, string> = { Document: 'Page', Stylesheet: 'Style', XHR: 'Data', Fetch: 'Data', Image: 'Picture', Other: 'Other' };

function Requests({ scan }: { scan: Scan }) {
  const [text, setText] = useState('');
  const [max, setMax] = useState(STEP);
  const wanted = text.trim().toLowerCase();
  const list = scan.requests.filter((r) => !wanted || r.url.toLowerCase().includes(wanted) || (KINDS[r.type ?? ''] ?? r.type ?? '').toLowerCase().includes(wanted));
  return (
    <Card title={<><h2>What the page loaded</h2><span className="count">{num(list.length)} requests, {bytes(list.reduce((sum, r) => sum + (r.bytes ?? 0), 0))}</span></>} actions={scan.requests.length > 10 && <SearchBox value={text} onChange={(t) => { setText(t); setMax(STEP); }} placeholder="Search requests" />}>
      {!list.length ? <Empty title={wanted ? `Nothing matches “${text}”` : 'No request was recorded'} /> : (
        <>
          <div className="table-wrap tools-requests"><table>
            <thead><tr><th>Address</th><th>Kind</th><th>Status</th><th className="num">Size</th><th>From</th></tr></thead>
            <tbody>{list.slice(0, max).map((r, i) => <RequestRow key={i} request={r} />)}</tbody>
          </table></div>
          {list.length > max && <div className="table-foot"><span>{num(max)} of {num(list.length)}</span><Button onClick={() => setMax(max + STEP)}>Show more</Button></div>}
        </>
      )}
    </Card>
  );
}

const RequestRow = ({ request: r }: { request: ScanRequest }) => (
  <tr>
    <td><div className="cell main mono" title={visible(r.url)}>{r.method && r.method !== 'GET' && `${r.method} `}{visible(r.url)}</div></td>
    <td>{r.type ? (KINDS[r.type] ?? r.type) : '\u2013'}</td>
    <td>{r.status ?? <span className="faint">No answer</span>}</td>
    <td className="tools-num">{bytes(r.bytes)}</td>
    <td><div className="cell">{r.country ? placeName(r.country) : '\u2013'}</div></td>
  </tr>
);

const Domains = ({ scan }: { scan: Scan }) => (
  <Card title="Domains that the page contacted">
    {!scan.domains.length ? <Empty title="No domain was recorded" /> : (
      <div className="table-wrap"><table>
        <thead><tr><th>Domain</th><th className="num">Requests</th><th className="num">Size</th><th>Servers in</th><th>IP addresses</th></tr></thead>
        <tbody>{scan.domains.map((d) => (
          <tr key={d.name}><td><div className="cell"><LookupLink value={d.name} /></div></td><td className="tools-num">{num(d.requests)}</td><td className="tools-num">{bytes(d.bytes)}</td><td><div className="cell">{d.countries.map(placeName).join(', ') || '\u2013'}</div></td><td><div className="cell mono" title={d.ips.join(', ')}>{d.ips.join(', ') || '\u2013'}</div></td></tr>
        ))}</tbody>
      </table></div>
    )}
  </Card>
);

const Certificates = ({ scan }: { scan: Scan }) => (
  <Card title="Certificates">
    {!scan.certificates.length ? <Empty title="No certificate was recorded">The page and its files were loaded without encryption, or nothing answered.</Empty> : (
      <div className="table-wrap"><table>
        <thead><tr><th>Made for</th><th>Made by</th><th>Valid from</th><th>Valid until</th></tr></thead>
        <tbody>{scan.certificates.map((c, i) => (
          <tr key={i}><td><div className="cell mono" title={visible(c.name)}>{visible(c.name)}</div></td><td><div className="cell">{c.issuer ?? '\u2013'}</div></td><td>{dateTime(c.from)}</td><td>{dateTime(c.to)}{!!c.to && c.to < (Date.parse(scan.time ?? '') || 0) && <> <Badge status="expired" label="Had expired" /></>}</td></tr>
        ))}</tbody>
      </table></div>
    )}
  </Card>
);

const Technologies = ({ scan }: { scan: Scan }) => (
  <Card title="Technologies" pad>
    {!scan.technologies.length ? <p className="muted">Cloudflare recognized no technology on this page.</p> : (
      <div className="tools-techs">{scan.technologies.map((t) => <div key={t.name} className="inset"><b>{t.name}</b><span className="small muted">{t.kinds.join(', ')}</span></div>)}</div>
    )}
  </Card>
);

const Cookies = ({ scan }: { scan: Scan }) => (
  <Card title="Cookies that the page set">
    {!scan.cookies.length ? <Empty title="The page set no cookie" /> : (
      <>
        <div className="table-wrap"><table>
          <thead><tr><th>Name</th><th>For</th><th>Until</th><th>Only encrypted</th><th>Hidden from scripts</th><th className="num">Size</th></tr></thead>
          <tbody>{scan.cookies.map((c, i) => (
            <tr key={i}><td><div className="cell mono" title={visible(c.name)}>{visible(c.name)}</div></td><td><div className="cell mono">{c.domain ?? '\u2013'}</div></td><td>{c.session ? 'The browser is closed' : dateTime(c.expires)}</td><td>{c.secure ? 'Yes' : 'No'}</td><td>{c.httpOnly ? 'Yes' : 'No'}</td><td className="tools-num">{bytes(c.bytes)}</td></tr>
          ))}</tbody>
        </table></div>
        <p className="tools-sub" style={{ paddingTop: 12 }}>Their values are not shown and not kept here.</p>
      </>
    )}
  </Card>
);

function Links({ scan }: { scan: Scan }) {
  const [text, setText] = useState(''), [max, setMax] = useState(STEP), wanted = text.trim().toLowerCase(), list = scan.links.filter((l) => !wanted || `${l.url} ${l.text ?? ''}`.toLowerCase().includes(wanted));
  return (
    <Card title={<><h2>Links on the page</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={scan.links.length > 10 && <SearchBox value={text} onChange={(t) => { setText(t); setMax(STEP); }} placeholder="Search links" />}>
      {!list.length ? <Empty title={wanted ? `Nothing matches “${text}”` : 'The page has no link'} /> : (
        <>
          <div className="table-wrap tools-requests"><table>
            <thead><tr><th>Leads to</th><th>Text</th></tr></thead>
            <tbody>{list.slice(0, max).map((l, i) => <tr key={i}><td><div className="cell main mono" title={visible(l.url)}>{visible(l.url)}</div></td><td><div className="cell" title={l.text && visible(l.text)}>{l.text ? visible(l.text) : '\u2013'}</div></td></tr>)}</tbody>
          </table></div>
          {list.length > max && <div className="table-foot"><span>{num(max)} of {num(list.length)}</span><Button onClick={() => setMax(max + STEP)}>Show more</Button></div>}
        </>
      )}
    </Card>
  );
}

const Console = ({ scan }: { scan: Scan }) => (
  <>
    <Card title="Messages in the console">
      {!scan.console.length ? <Empty title="The page wrote nothing" /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Level</th><th>Message</th></tr></thead>
          <tbody>{scan.console.map((m, i) => <tr key={i}><td><Badge status={/error/i.test(m.level) ? 'error' : /warn/i.test(m.level) ? 'warning' : 'inactive'} label={m.level} /></td><td><div className="mono break">{visible(m.text)}</div>{m.url && <div className="small faint break">{visible(m.url)}</div>}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
    {scan.variables.length > 0 && (
      <Card title={<><h2>Variables of scripts</h2><span className="count">{num(scan.variables.length)}</span></>} pad>
        <p className="muted">Names that scripts left for others. They often tell which tools a page uses.</p>
        <div className="sc-names">{scan.variables.map((v, i) => <span key={i} className="tag plain" title={v.kind}>{visible(v.name)}</span>)}</div>
      </Card>
    )}
  </>
);

/** The page as the browser had it in the end. It is only text here and in a saved file, so nothing of it runs. */
function Source({ scan, base }: { scan: Scan; base: string }) {
  const query = useApi(['url-scan-source', scan.id], async () => {
    const res = await bridge.request({ path: `${base}/dom/${enc(scan.id)}`, raw: true });
    if (!res.ok) throw new CfError(scanErrors(res), res.status);
    return res.text ?? '';
  });
  return <Card title="Page source" pad><Async query={query} rows={6} needs={`${NEEDS} Read`}>{(text) => (text ? <LongText text={text} label="Page source" file={`scan-${scan.id.slice(0, 8)}`} /> : <p className="muted">Cloudflare has no source of this page.</p>)}</Async></Card>;
}
