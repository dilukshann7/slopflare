import { ArrowUpRight, CircleAlert, Eye, Info, MousePointer2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, copy, enc, saveAs, useAction, useApi } from '../lib/api';
import { closedBecause, happened, isViewer, minutes, networkOf, pastSessions, tabsOf, type Happened, type SessionGroup } from '../lib/browser-more';
import { readSessions } from '../lib/browser-run';
import { ANALYTICS, figures } from '../lib/data-metrics';
import { ago, bytes, dash, dateTime, num, visible } from '../lib/format';
import { took } from '../lib/observability';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, Page, SearchBox, Segmented } from '../ui/kit';
import { useForget } from './observability-parts';
import './observability.css';
import './workers.css';

const NEEDS = 'Browser Run', RUNS = 'https://dash.cloudflare.com/?to=/:account/workers/browser-run/runs';
const basePath = (account: string) => `/accounts/${account}/browser-run/devtools`;

/** Browsers that run now. The list has addresses that control them, and those are not kept. */
export function useSessions() {
  const account = useAccount(), key = ['browser-sessions', account.id];
  return { key, query: useApi(key, async () => readSessions((await call<unknown>({ path: `${basePath(account.id)}/session`, query: { limit: 200 } })).result)) };
}
export function useEnd(onDone?: () => void) {
  const account = useAccount(), { key } = useSessions(), end = useAction((id: string) => call({ method: 'DELETE', path: `${basePath(account.id)}/browser/${enc(id)}` }), { success: 'Browser ended', refresh: [key], needs: NEEDS, onDone });
  return { end, askEnd: async (id: string, used: boolean) => { if (await ask({ title: 'End this browser?', body: <>{used ? 'A program is using it now, and what it does there stops. ' : ''}All of its pages are closed. This cannot be undone.</>, action: 'End browser' })) end.mutate(id); } };
}

export function OpenBrowsers() {
  const { query } = useSessions(), { end, askEnd } = useEnd();
  return (
    <Card title={<><h2>Open now</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>}>
      <Async query={query} rows={2} needs={`${NEEDS} Read`}>
        {(sessions) => !sessions.length ? <Empty title="No browser is open">Browsers that your Workers and other programs opened are listed here while they run. They take browser time until they end.</Empty> : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Browser</th><th>Opened</th><th>State</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>{sessions.map((s) => (
                <tr key={s.id}>
                  <td><button type="button" className="link mono break" onClick={() => go('browser-run', 'browsers', s.id)}>{s.id}</button></td><td><span title={dateTime(s.started)}>{ago(s.started)}</span></td>
                  <td>{s.used ? <Badge status="active" label="In use" /> : <Badge status="idle" label="Waiting" />}</td>
                  <td className="end"><span className="tools-pair"><Button aria-label={`Show the tabs of browser ${s.id}`} onClick={() => go('browser-run', 'browsers', s.id)}><Eye size={14} /> Tabs</Button><Button kind="danger" busy={end.isPending && end.variables === s.id} disabled={end.isPending} aria-label={`End browser ${s.id}`} onClick={() => askEnd(s.id, s.used)}>End</Button></span></td>
                </tr>
              ))}</tbody>
            </table></div>
            <p className="table-foot">They take browser time also while they wait. Cloudflare ends a browser that nobody uses for a minute, or up to 20 minutes if the program asked for that.</p>
          </>
        )}
      </Async>
    </Card>
  );
}

const DAYS = 30, MOST = 200;
/** Browsers of the last weeks, with why they closed and whether they were recorded. */
export function PastBrowsers() {
  const account = useAccount(), open = useSessions().query.data?.map((s) => s.id) ?? [], [show, setShow] = useState<'all' | 'recorded' | 'failed'>('all'), [text, setText] = useState('');
  const query = useApi(['browser-past', account.id], async () => (await figures<{ sessions: SessionGroup[] }>(account.id, `query BrowserSessions($account: string!, $since: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      sessions: browserRenderingEventsAdaptiveGroups(limit: ${MOST}, filter: { datetime_geq: $since }, orderBy: [min_earliestBrowserStartTime_DESC]) { max { finalBrowserCloseReason latestBrowserEndTime } min { earliestBrowserStartTime } dimensions { sessionId scriptName recordingMode } }
    } }
  }`, { since: new Date(Date.now() - DAYS * 86_400_000).toISOString() }))?.sessions ?? []);
  return (
    <Card title="Earlier" actions={<><SearchBox value={text} onChange={setText} placeholder="Worker or ID" /><Segmented label="Show" value={show} onChange={setShow} options={[['all', 'All'], ['recorded', 'Recorded'], ['failed', 'Failed']]} /></>}>
      <Async query={query} rows={4} needs={ANALYTICS}>
        {(groups) => {
          const all = pastSessions(groups, open), words = text.trim().toLowerCase(), list = all.filter((s) => (show === 'recorded' ? s.recorded : show === 'failed' ? s.closed?.bad : true) && (!words || `${s.id} ${s.worker ?? ''}`.toLowerCase().includes(words)));
          if (!all.length) return <Empty title="No browser in the last 30 days">Browsers that Workers and other programs open are listed here after they closed.</Empty>;
          return !list.length ? <Empty title={show === 'recorded' && !words ? 'Nothing was recorded' : 'Nothing matches'}>{show === 'recorded' && !words ? 'A program has to ask for it when it opens the browser, with recording: true.' : undefined}</Empty> : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Opened</th><th>By</th><th className="num">Was open</th><th>Closed because</th><th>Recording</th><th>Browser</th></tr></thead>
                <tbody>{list.map((s) => (
                  <tr key={s.id}>
                    <td title={dateTime(s.started)}>{ago(s.started)}</td><td><div className="cell">{s.worker ?? <span className="muted">Another program</span>}</div></td><td className="num">{s.started && s.ended && s.ended >= s.started ? minutes(s.ended - s.started) : dash}</td>
                    <td>{s.closed ? <span className={s.closed.bad ? 'wk-bad' : 'muted'}>{s.closed.text}</span> : dash}</td><td>{s.recorded ? <Badge status="active" label="Recorded" /> : <span className="faint">{dash}</span>}</td>
                    <td><button type="button" className="link mono" title={s.id} onClick={() => go('browser-run', 'browsers', s.id)}>{s.id.slice(0, 8)}</button></td>
                  </tr>
                ))}</tbody>
              </table></div>
              <p className="table-foot">{groups.length >= MOST ? `The latest ${MOST}. ` : ''}New ones appear some minutes after they closed. Recordings are kept for 30 days.</p>
            </>
          );
        }}
      </Async>
    </Card>
  );
}

/* ---------- One browser ---------- */

interface Details { startTime?: number; endTime?: number; closeReason?: number; closeReasonText?: string; connectionId?: string; connectionEndTime?: number }

export function BrowserPage({ id }: { id: string }) {
  const account = useAccount(), { query: list } = useSessions(), running = list.data?.find((s) => s.id === id), { end, askEnd } = useEnd(() => go('browser-run', 'browsers'));
  const about = useApi(['browser-session', account.id, id], async () => {
    const { startTime, endTime, closeReason, closeReasonText } = (await call<Details | null>({ path: `${basePath(account.id)}/session/${enc(id)}` })).result ?? {};
    return { startTime, endTime, closeReason, closeReasonText };
  });
  const { startTime = running?.started, endTime, closeReason, closeReasonText } = about.data ?? {}, why = closedBecause(closeReasonText || closeReason)?.text;
  return (
    <Page title={running ? 'Open browser' : 'Browser'} name={`Browser ${id.slice(0, 8)}`} back={{ label: 'Browser Run', onClick: () => go('browser-run', 'browsers') }} sub={<span className="mono">{id}</span>} actions={<><Button onClick={() => copy(id, 'ID copied')}>Copy ID</Button>{running && <Button busy={end.isPending} onClick={() => askEnd(id, running.used)}>End browser</Button>}</>}>
      <Async query={list} bare rows={5} needs={`${NEEDS} Read`}>
        {() => (
          <div className="stack">
            <div className="tiles">
              <Tile label="Opened" value={ago(startTime)} note={startTime ? dateTime(startTime) : 'Cloudflare does not know it any more'} />
              <Tile label={running ? 'Open for' : 'Was open'} value={startTime ? (running ? minutes(Date.now() - startTime) : endTime ? minutes(endTime - startTime) : dash) : dash} note="Counts as browser time" />
              <Tile label={running ? 'State' : 'Closed because'} value={<span className="ob-word">{running ? (running.used ? 'In use' : 'Waiting') : why ?? dash}</span>} note={running ? (running.used ? 'A program is connected' : 'No program is connected') : undefined} />
            </div>
            {running ? <BrowserTabs id={id} /> : <Recording id={id} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

/** The tabs of a browser, to watch them or to take over. The address for that is asked for at the click, opened at once and never kept. */
function BrowserTabs({ id }: { id: string }) {
  const account = useAccount(), path = `${basePath(account.id)}/browser/${enc(id)}`;
  const query = useApi(['browser-session', account.id, id, 'tabs'], async () => tabsOf((await call<unknown>({ path: `${path}/json/list`, query: { liveViewUrlExpiresInMs: 60_000 } })).result));
  const open = useAction(async ({ tab, watch }: { tab: string; watch: boolean }) => {
    const { result } = await call<{ devtoolsFrontendUrl?: string }>({ method: 'POST', path: `${path}/live_view`, body: { mode: 'tab', targetId: tab, expiresInMs: 60_000, ...(watch ? { guardrails: { mode: 'readonly' } } : {}) } });
    if (!isViewer(result?.devtoolsFrontendUrl)) throw new Error('Cloudflare sent no address for this tab.');
    await bridge.openExternal(result.devtoolsFrontendUrl);
  }, { needs: NEEDS });
  const control = async (tab: string) => { if (await ask({ title: 'Take over this tab?', body: 'You can click and type in it, while the program goes on using it. What you do there can disturb the program, and it happens with the logins of that browser.', action: 'Take over' })) open.mutate({ tab, watch: false }); };
  return (
    <Card title="Tabs">
      <Async query={query} rows={2} needs={NEEDS}>
        {(tabs) => !tabs.length ? <Empty title="No tab is open">The program has not opened a page yet.</Empty> : (
          <>
            {tabs.map((t) => <div key={t.id} className="setting"><div className="grow"><h3 className="break">{t.title || 'Page without a title'}</h3><p className="mono break">{visible(t.url)}</p></div><span className="row wrap"><Button disabled={open.isPending} aria-label={`Watch ${t.title || t.url}`} onClick={() => open.mutate({ tab: t.id, watch: true })}><Eye size={14} /> Watch</Button><Button disabled={open.isPending} aria-label={`Take over ${t.title || t.url}`} onClick={() => control(t.id)}><MousePointer2 size={14} /> Take over</Button></span></div>)}
            <p className="table-foot">Opens in your web browser. Whoever has the address of that page can see the tab too, so do not pass it on. It has to be opened within a minute.</p>
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Recordings ---------- */

const ICONS: Record<Happened['kind'], string> = { page: 'Page', click: 'Click', input: 'Input', log: 'Log', other: 'Other' };
const FIRST = 200;

/** What happened in a closed browser, step by step. A recording can show what is private, so it leaves memory with the page. */
function Recording({ id }: { id: string }) {
  const account = useAccount(), path = `/accounts/${account.id}/browser-run/recording/${enc(id)}`, [target, setTarget] = useState(''), [asked, setAsked] = useState(false), [part, setPart] = useState<'steps' | 'network'>('steps');
  useForget('browser-recording', account.id, id);
  const query = useApi(['browser-recording', account.id, id], async () => (await call<{ duration?: number; events?: Record<string, Row[]> }>({ path })).result, { enabled: asked });
  if (!asked) return <Card><div className="setting"><div className="grow"><h3>Recording</h3><p>If the program asked for one, you can see which pages it opened, what it clicked and what it loaded. It can show private things.</p></div><Button onClick={() => setAsked(true)}>Load recording</Button></div></Card>;
  if (query.error instanceof CfError && query.error.status === 404) return <Card><Empty title="There is no recording" action={<Button busy={query.isFetching} onClick={() => query.refetch()}>Look again</Button>}>The program did not ask for one, or it is older than 30 days. Right after a browser closes, it can take a moment.</Empty></Card>;
  return (
    <Async query={query} bare rows={5} needs={`${NEEDS} Read`}>
      {(recording) => {
        const tabs = Object.entries(recording?.events ?? {}).filter(([, events]) => events.length), [name, events] = tabs.find(([t]) => t === target) ?? tabs[0] ?? [];
        if (!events) return <Card><Empty title="The recording is empty">Browsers that were open for less than a second leave none.</Empty></Card>;
        const steps = happened(events), pageOf = (list: Row[]) => list.find((e) => e.type === 4)?.data?.href as string | undefined;
        return (
          <Card title={<><h2>Recording</h2><span className="count">{took(recording?.duration)}</span></>} actions={<><Segmented label="Show" value={part} onChange={setPart} options={[['steps', 'What happened'], ['network', 'What was loaded']]} /><Button onClick={() => bridge.openExternal(RUNS)}><ArrowUpRight size={14} /> Watch in Cloudflare</Button></>}>
            {tabs.length > 1 && <div className="tools-tabs"><label className="ob-group"><span>Tab</span><select value={name} onChange={(e) => setTarget(e.target.value)}>{tabs.map(([t, list], i) => <option key={t} value={t}>{`${i + 1}: ${(pageOf(list) ?? 'Empty page').slice(0, 70)}`}</option>)}</select></label></div>}
            {part === 'network' ? <Network key={name} id={id} path={path} target={name!} /> : <Steps steps={steps} />}
            <p className="table-foot"><span><Info size={13} /> This is a list and not a film. What was typed is hidden in every recording.</span></p>
          </Card>
        );
      }}
    </Async>
  );
}

function Steps({ steps }: { steps: Happened[] }) {
  const [all, setAll] = useState(false), shown = all ? steps : steps.slice(0, FIRST);
  if (!steps.length) return <Empty title="Nothing to tell">The pages changed, but nobody opened a page, clicked or typed.</Empty>;
  return (
    <>
      <ol className="tools-steps">{shown.map((s, i) => <li key={i} data-kind={s.kind}><time>{took(s.at)}</time><span className="tag plain">{ICONS[s.kind]}</span><span className={s.kind === 'page' || s.kind === 'log' ? 'mono break' : 'break'}>{s.kind === 'log' && s.about === 'error' && <CircleAlert size={13} className="wk-bad" />} {visible(s.text)}</span></li>)}</ol>
      {steps.length > shown.length && <div className="table-foot"><Button onClick={() => setAll(true)}>Show all {num(steps.length)}</Button></div>}
    </>
  );
}

function Network({ id, path, target }: { id: string; path: string; target: string }) {
  const account = useAccount(), request = { path: `${path}/network`, query: { target, format: 'har' } }, [all, setAll] = useState(false);
  const query = useApi(['browser-recording', account.id, id, 'network', target], async () => networkOf((await call<unknown>(request)).result));
  const save = async () => { if (await askSave()) await saveAs(request, 'network.har', NEEDS); };
  return (
    <Async query={query} rows={4} needs={`${NEEDS} Read`}>
      {(lines) => !lines.length ? <Empty title="Nothing was loaded" /> : (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>Address</th><th>Status</th><th>Type</th><th className="num">Size</th><th className="num">Took</th><th className="num">After</th></tr></thead>
            <tbody>{(all ? lines : lines.slice(0, FIRST)).map((l, i) => <tr key={i}><td className="ob-fill"><div className="cell mono" title={visible(l.url)}>{l.method !== 'GET' && `${l.method} `}{visible(l.url)}</div></td><td className={(l.status ?? 0) >= 400 ? 'wk-bad' : undefined}>{l.status ?? 'None'}</td><td className="muted">{l.type ?? dash}</td><td className="num">{bytes(l.size)}</td><td className="num">{took(l.ms)}</td><td className="num">{took(l.at)}</td></tr>)}</tbody>
          </table></div>
          <div className="table-foot"><span>{num(lines.length)} requests.</span><span className="row">{lines.length > FIRST && !all && <Button onClick={() => setAll(true)}>Show all</Button>}<Button onClick={save}>Save as HAR file</Button></span></div>
        </>
      )}
    </Async>
  );
}
const askSave = () => ask({ title: 'Save everything that was loaded?', body: 'The file also has the headers, cookies and texts of each request. Whoever gets it can perhaps use the logins in it.', action: 'Save file', safe: true });
