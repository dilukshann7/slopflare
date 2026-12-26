import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpRight, CircleAlert, Download, Info, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, copy, enc, get, useAction, useApi } from '../lib/api';
import { crawlLines, crawlRequest, crawlState, CRAWL_FORMATS, inOne, minutes, NEW_CRAWL, outcomeOf, PAGE_STATES, PURPOSES, savedPages, textOf, type CrawlForm, type CrawlJob, type CrawlLine, type CrawlRecord, type CrawlSeen } from '../lib/browser-more';
import { fileName } from '../lib/browser-run';
import { figures } from '../lib/data-metrics';
import { ago, dateTime, num, percent, visible } from '../lib/format';
import { useKept } from '../lib/kept';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, Page, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import { LongText, usePolling } from './compute-parts';

const READ = 'Browser Run Read', WRITE = 'Browser Run Write';
const ownKey = (account: string) => ['browser-crawls', account, 'own'];

/* ---------- Starting one ---------- */

export function CrawlPart() {
  const account = useAccount(), [, remember] = useKept<CrawlLine[]>(ownKey(account.id), []), [form, setForm] = useState<CrawlForm>(NEW_CRAWL), [more, setMore] = useState(false), [problem, setProblem] = useState<string>(), [attempt, setAttempt] = useState(0);
  const set = (next: Partial<CrawlForm>) => setForm({ ...form, ...next }), pick = <T extends string>(list: T[], id: T, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const start = useAction(async (asked: { url: string; body: Record<string, unknown> }) => {
    const { result } = await call<string>({ method: 'POST', path: `/accounts/${account.id}/browser-run/crawl`, body: asked.body });
    if (!result) throw new Error('Cloudflare did not say which crawl it started.');
    remember((old) => [{ id: result, url: asked.url, at: Date.now() }, ...old]);
    go('browser-run', 'crawl', result);
  }, { success: 'Crawl started', needs: WRITE, inline: true });
  const submit = async () => {
    setAttempt(attempt + 1);
    const asked = crawlRequest(form);
    if ('problem' in asked) return setProblem(asked.problem);
    setProblem(undefined);
    const many = Number(form.limit) > 100;
    if ((asked.risky || many || form.render) && !(await ask({
      title: `Crawl up to ${num(Number(form.limit))} pages of ${new URL(asked.url).hostname}?`, action: 'Start crawl', safe: true,
      body: <div className="stack tight">{form.render ? <p>Each page is opened in a browser and takes browser time. Workers Free has 10 minutes per day. Workers Paid has 10 hours per month, and each hour after that costs $0.09.</p> : <p>The pages are only fetched, without a browser. Cloudflare does not charge for that at the moment.</p>}{many && <p>Workers Free allows 100 pages. The website sees a visit for each page.</p>}{asked.risky && <p>The address seems to contain a key or a link for one use. Cloudflare opens it, which can use it up.</p>}</div>,
    }))) return;
    start.mutate(asked);
  };
  return (
    <div className="stack">
      <Card title="Crawl a website" pad>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!start.isPending) void submit(); }}>
          <div className="note-box"><Info size={16} /><div>Cloudflare starts at one page and follows the links on that website. It keeps to robots.txt. Workers Free allows 5 crawls a day with up to 100 pages each.</div></div>
          <div className="tools-scan"><Field label="Start at" hint="Only pages of this website are visited."><input value={form.address} placeholder="https://example.com/docs" spellCheck={false} autoComplete="off" onChange={(e) => set({ address: e.target.value })} /></Field><Button type="submit" kind="primary" busy={start.isPending} disabled={!form.address.trim()}>Start crawl</Button></div>
          <FormError error={problem ?? start.error} attempt={attempt} />
          <div className="run-options">
            <Field label="Pages at most"><input inputMode="numeric" value={form.limit} onChange={(e) => set({ limit: e.target.value })} /></Field>
            <Field label="How pages are read" hint={form.render ? 'Also works if JavaScript builds the page. Takes browser time.' : 'Fast, and free at the moment. Text that JavaScript adds is missing.'}><select value={form.render ? 'browser' : 'fetch'} onChange={(e) => set({ render: e.target.value === 'browser' })}><option value="fetch">Only fetched</option><option value="browser">In a browser</option></select></Field>
          </div>
          <fieldset className="run-formats"><legend>What you get</legend>{CRAWL_FORMATS.map(([id, label]) => <label key={id} className="check"><input type="checkbox" checked={form.formats.includes(id)} onChange={(e) => set({ formats: pick(form.formats, id, e.target.checked) })} /> {label}</label>)}</fieldset>
          <fieldset className="run-formats"><legend>What you need the pages for</legend>{PURPOSES.map(([id, label]) => <label key={id} className="check"><input type="checkbox" checked={form.purposes.includes(id)} onChange={(e) => set({ purposes: pick(form.purposes, id, e.target.checked) })} /> {label}</label>)}</fieldset>
          <p className="muted small">A website can forbid a purpose in its robots.txt. Cloudflare then refuses the crawl, so choose only what is true.</p>
          {more ? (
            <>
              <div className="run-options">
                <Field label="Only these addresses" hint="One pattern per line. * stands for a part, ** for anything."><textarea rows={3} className="mono" value={form.only} placeholder="https://example.com/docs/**" spellCheck={false} onChange={(e) => set({ only: e.target.value })} /></Field>
                <Field label="Not these addresses" hint="These count more than the ones beside them."><textarea rows={3} className="mono" value={form.not} placeholder="https://example.com/docs/old/**" spellCheck={false} onChange={(e) => set({ not: e.target.value })} /></Field>
                <Field label="Links away from the start" hint="Optional. 1 visits only pages that the first one links to."><input inputMode="numeric" value={form.depth} onChange={(e) => set({ depth: e.target.value })} /></Field>
              </div>
              <label className="check run-check"><input type="checkbox" checked={form.subdomains} onChange={(e) => set({ subdomains: e.target.checked })} /> Also visit subdomains</label>
            </>
          ) : <div><button type="button" className="link" onClick={() => setMore(true)}>Choose which pages</button></div>}
        </form>
      </Card>
      <Crawls />
    </div>
  );
}

const DAYS = 14;
function Crawls() {
  const account = useAccount(), [own] = useKept<CrawlLine[]>(ownKey(account.id), []);
  const seen = useApi(['browser-crawls', account.id, 'seen'], async () => (await figures<{ jobs: CrawlSeen[] }>(account.id, `query BrowserCrawls($account: string!, $since: Time!) {
    viewer { accounts(filter: { accountTag: $account }) { jobs: browserRenderingApiAdaptiveGroups(limit: 1000, filter: { datetime_geq: $since, crawlJobId_neq: "" }, orderBy: [datetimeHour_DESC]) { count dimensions { crawlJobId targetUrl datetimeHour } } } }
  }`, { since: new Date(Date.now() - DAYS * 86_400_000).toISOString() }))?.jobs ?? []);
  const list = crawlLines(seen.data ?? [], own);
  return (
    <Card title={<><h2>Crawls</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>}>
      {!list.length && !seen.data && !seen.error ? <Async query={seen} rows={2}>{() => null}</Async> : !list.length ? <Empty title="No crawls yet">{seen.error ? `Crawls that you start here are listed until you close the app. ${seen.error.message}` : `Crawls of the last ${DAYS} days appear here, also those that other programs started.`}</Empty> : (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>Website</th><th>Started</th><th>Crawl</th></tr></thead>
            <tbody>{list.slice(0, 50).map((c) => <tr key={c.id}><td><div className="cell"><button type="button" className="link" title={c.url && visible(c.url)} onClick={() => go('browser-run', 'crawl', c.id)}>{c.url ? visible(c.url) : 'Not known'}</button></div></td><td className="muted" title={dateTime(c.at)}>{ago(c.at)}</td><td className="mono muted">{c.id.slice(0, 8)}</td></tr>)}</tbody>
          </table></div>
          <p className="table-foot">Cloudflare keeps the pages of a crawl for {DAYS} days.{seen.data && ' A crawl of another program appears here some minutes after it started.'}</p>
        </>
      )}
    </Card>
  );
}

/* ---------- One crawl ---------- */

const PART = 20;
type Show = 'all' | string;

export function CrawlPage({ id }: { id: string }) {
  const account = useAccount(), path = `/accounts/${account.id}/browser-run/crawl/${enc(id)}`, key = ['browser-crawl', account.id, id], [show, setShow] = useState<Show>('all'), [open, setOpen] = useState<CrawlRecord>(), [saving, setSaving] = useState(false);
  // Only one page of the answer, so that looking at the progress stays small.
  const query = useApi(key, () => get<CrawlJob>(path, { limit: 1, cacheTTL: 0 })), job = query.data, running = job?.status === 'running';
  usePolling(`browser-crawl/${id}`, running, 4000, query.refetch);
  const done = job ? job.finished + job.skipped : 0;
  const records = useInfiniteQuery<CrawlJob, CfError, CrawlRecord[], unknown[], string | number | undefined>({
    queryKey: [...key, 'pages', show], queryFn: ({ pageParam }) => get<CrawlJob>(path, { limit: PART, cacheTTL: 0, cursor: pageParam, status: show === 'all' ? undefined : show }),
    initialPageParam: undefined, getNextPageParam: (last) => (last.records?.length ? last.cursor ?? undefined : undefined), select: ({ pages }) => pages.flatMap((p) => p.records ?? []), staleTime: Infinity, enabled: !!job,
  });
  // New pages are added while it runs, but not more often than somebody can read.
  const last = useRef(0);
  useEffect(() => { if (job && last.current !== done && !records.isFetching) { last.current = done; void records.refetch(); } }, [done, running]);
  const stop = useAction(() => call({ method: 'DELETE', path }), { success: 'Crawl stopped', refresh: [key], needs: WRITE });
  const askStop = async () => { if (await ask({ title: 'Stop this crawl?', body: `Pages that still wait are not visited. The ${num(job!.finished)} that are done stay for 14 days. It cannot go on later.`, action: 'Stop crawl' })) stop.mutate(); };
  const save = async () => {
    setSaving(true);
    try {
      const all: CrawlRecord[] = [];
      for (let cursor: string | number | undefined; ;) { const next = await get<CrawlJob>(path, { limit: 50, cacheTTL: 0, cursor, status: 'completed' }); all.push(...(next.records ?? [])); if (!next.records?.length || next.cursor === undefined || next.cursor === null || next.cursor === '' || next.cursor === cursor) break; cursor = next.cursor; }
      const text = inOne(all);
      if (!text) return void toast.error('No page has any text to save.');
      const res = await bridge.saveText(text, `${fileName(all[0].url, 'pages')}.md`);
      if (res?.ok) toast.ok(savedPages(all, res.path!)); else if (res) toast.error(res.error ?? 'Could not save the file');
    } catch (error) { toast.error((error as Error).message); } finally { setSaving(false); }
  };
  const first = job?.records?.[0]?.url, site = first && URL.canParse(first) ? new URL(first).hostname : '';
  const gone = query.error instanceof CfError && query.error.status === 404, [badge, label] = job ? crawlState(job.status) : ['', ''], list = records.data ?? [], blocked = job?.robots?.filter((r) => r.state === 'fetch_failed') ?? [];
  return (
    <Page title={site ? `Crawl of ${site}` : 'Crawl'} back={{ label: 'Browser Run', onClick: () => go('browser-run', 'crawl') }} sub={<span className="row">{job && <Badge status={badge} label={label} />}<span className="mono truncate">{id}</span></span>} actions={job && <>{running && <Button busy={stop.isPending} onClick={askStop}><Square size={13} /> Stop crawl</Button>}<Button disabled={!job.finished} busy={saving} onClick={save}>{!saving && <Download size={14} />} Save all as one file</Button></>}>
      {gone ? <Card><Empty title="This crawl is gone" action={<Button onClick={() => go('browser-run', 'crawl')}>Back to all crawls</Button>}>Cloudflare keeps the pages for 14 days.</Empty></Card> : (
        <Async query={query} bare rows={6} needs={READ}>
          {(j) => (
            <div className="stack">
              <div className="tiles">
                <Tile label="Pages done" value={num(j.finished)} note={<><span className="st-meter mv-track" aria-hidden><i style={{ width: `${j.total ? (j.finished / j.total) * 100 : 0}%` }} /></span>{!j.total ? 'Looking for pages' : j.status === 'running' ? `${percent(j.finished, j.total)} of the ${num(j.total)} found so far` : `Of ${num(j.total)} that were found`}</>} />
                <Tile label="Left out" value={num(j.skipped)} note="Links that your choice of pages excludes" />
                <Tile label="Browser time" value={minutes(j.browserSecondsUsed * 1000)} note={j.browserSecondsUsed ? 'Counts towards your plan' : 'No browser was needed'} />
              </div>
              {j.status === 'cancelled_due_to_limits' && <div className="warn-box tools-warn"><CircleAlert size={16} /><div>The crawl reached a limit of your plan. Workers Free has 10 minutes of browser time a day and 100 pages for each crawl.</div></div>}
              {blocked.length > 0 && <div className="warn-box tools-warn"><CircleAlert size={16} /><div>Cloudflare could not read the robots.txt of {blocked.map((r) => r.origin.replace(/^https?:\/\//, '')).join(', ')}.</div></div>}
              <Card title="Pages" actions={<Segmented label="Show" value={show} onChange={setShow} options={[['all', 'All'], ...PAGE_STATES.filter(([s]) => s !== 'cancelled')]} />}>
                <Async query={records} rows={5} needs={READ}>
                  {() => !list.length ? <Empty title={show === 'all' ? 'No pages yet' : 'None of these'}>{running ? 'New pages appear here by themselves.' : undefined}</Empty> : (
                    <>
                      <div className="table-wrap"><table>
                        <thead><tr><th>Page</th><th>Result</th><th><span className="sr">Actions</span></th></tr></thead>
                        <tbody>{list.map((r, i) => { const can = textOf(r).length > 0, title = r.metadata?.title?.trim(); return (
                          <tr key={`${r.id ?? ''}${r.url}${i}`}>
                            <td className="ob-fill"><div className="cell">{can ? <button type="button" className="link" title={title ?? visible(r.url)} onClick={() => setOpen(r)}>{title || visible(r.url)}</button> : visible(r.url)}</div>{title && <div className="cell small faint">{visible(r.url)}</div>}</td>
                            <td><Badge status={r.status === 'completed' ? 'complete' : r.status === 'errored' ? 'failed' : r.status === 'queued' ? 'pending' : 'idle'} label={PAGE_STATES.find(([s]) => s === r.status)?.[1] ?? r.status} />{r.outcome && r.status !== 'completed' && r.status !== 'queued' && <div className="small faint">{outcomeOf(r)}</div>}</td>
                            <td className="end">{can && <Button aria-label={`Read ${title || r.url}`} onClick={() => setOpen(r)}>Read</Button>}</td>
                          </tr>
                        ); })}</tbody>
                      </table></div>
                      {records.hasNextPage && <div className="table-foot"><span>{num(list.length)} pages.</span><Button busy={records.isFetchingNextPage} onClick={() => records.fetchNextPage()}>Load more</Button></div>}
                    </>
                  )}
                </Async>
              </Card>
            </div>
          )}
        </Async>
      )}
      {open && <Read record={open} onClose={() => setOpen(undefined)} />}
    </Page>
  );
}

function Read({ record, onClose }: { record: CrawlRecord; onClose: () => void }) {
  const found = textOf(record), [format, setFormat] = useState(found[0].format), now = found.find((f) => f.format === format) ?? found[0];
  return (
    <Dialog wide loose title={record.metadata?.title?.trim() || 'Page'} onClose={onClose} footer={<>{record.url.startsWith('https:') && <Button className="left" onClick={() => bridge.openExternal(record.url)}><ArrowUpRight size={14} /> Open in browser</Button>}<Button onClick={() => copy(now.text, 'Text copied')}>Copy</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <p className="mono break small">{visible(record.url)}</p>
      {found.length > 1 && <Segmented label="Format" value={format} onChange={setFormat} options={found.map((f) => [f.format, CRAWL_FORMATS.find(([id]) => id === f.format)![1]])} />}
      {now.text.trim() ? <LongText text={now.text} label="Text of the page" file={fileName(record.url, 'page')} ending={now.format === 'html' ? '.html' : now.format === 'markdown' ? '.md' : undefined} /> : <p className="muted">The page has no text.</p>}
    </Dialog>
  );
}
