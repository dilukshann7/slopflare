import { CalendarClock, ChevronLeft, ExternalLink, Laptop, LoaderCircle, Play, Smartphone, Trash2 } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { bridge, call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { go, useRoute } from '../lib/route';
import { allowance, duration, failureText, GRADES, gradeMetric, gradeScore, history, isRunning, METRICS, metricText, newest, pageAddress, pointNames, regionsFor, reportOf, samePage, scoreText, sortTests, type Availability, type Device, type Frequency, type MetricId, type Report, type SpeedTest, type TestedPage } from '../lib/speed';
import type { Zone } from '../lib/types';
import { LineChart } from '../ui/chart';
import { Figures, Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton } from '../ui/kit';
import { usePolling } from './compute-parts';
import { Parts, type PartProps } from './zone-parts';
import { Speed } from './zone-settings';
import './tools.css';

const NEEDS = 'Zone Settings';
const keyOf = (zone: Zone, ...more: string[]) => ['speed-tests', zone.id, ...more];
const base = (zone: Zone) => `/zones/${zone.id}/speed_api`;
const placeOf = (page: TestedPage) => [page.region?.value ?? '-', page.url];
const open = (zone: Zone, page?: TestedPage) => go('zones', zone.id, 'speed', 'tests', ...(page ? placeOf(page) : []));
const REPEATS: Record<Frequency, string> = { DAILY: 'Every day', WEEKLY: 'Every week' };
const DEVICES: [Device, string, typeof Laptop][] = [['desktop', 'Computer', Laptop], ['mobile', 'Phone', Smartphone]];

/** The tab "Speed and network" of a domain. */
export function SpeedTab(props: PartProps) {
  const { zone } = props;
  return <Parts {...props} list={[]} custom={[{ id: 'settings', title: 'Settings', show: () => <Speed zone={zone} /> }, { id: 'tests', title: 'Speed tests', show: () => <SpeedTests zone={zone} /> }]} />;
}

const useAvailability = (zone: Zone) => useApi(keyOf(zone, 'quota'), () => get<Availability>(`${base(zone)}/availabilities`));

type Doing = { kind: 'test' } | { kind: 'schedule' | 'again'; page: TestedPage };

function SpeedTests({ zone }: { zone: Zone }) {
  const [, , , , region, url] = useRoute();
  const pages = useApi(keyOf(zone, 'pages'), () => get<TestedPage[] | null>(`${base(zone)}/pages`).then((list) => (list ?? []).map((p) => ({ ...p, region: p.region ?? newest(p)?.region }))));
  const available = useAvailability(zone);
  const [doing, setDoing] = useState<Doing>();
  const close = () => setDoing(undefined);
  usePolling(`speed/${zone.id}`, !!pages.data?.some((p) => isRunning(newest(p))), 10_000, pages.refetch);

  const remove = useAction(async ({ url, region, scheduleFrequency }: TestedPage) => {
    const query = { region: region?.value };
    // Otherwise the page would come back with its next test.
    if (scheduleFrequency) await call({ method: 'DELETE', path: `${base(zone)}/schedule/${enc(url)}`, query });
    await call({ method: 'DELETE', path: `${base(zone)}/pages/${enc(url)}/tests`, query });
  }, { success: 'Results deleted', refresh: [keyOf(zone)], needs: NEEDS, onDone: (p) => leave(['zones', zone.id, 'speed', 'tests', ...placeOf(p)], 'zones', zone.id, 'speed', 'tests') });
  const askRemove = async (page: TestedPage) => {
    if (await ask({ title: `Delete the results of ${page.url}?`, body: <>All tests of this page{page.region && ` from ${page.region.label}`} are deleted{page.scheduleFrequency && ', and it is no longer tested by itself'}. This cannot be undone. Deleted tests still count toward your limit.</>, action: 'Delete results' })) remove.mutate(page);
  };

  const current = url ? pages.data?.find((p) => placeOf(p).join(' ') === `${region} ${url}`) : undefined;
  const tools = { again: (page: TestedPage) => setDoing({ kind: 'again', page }), schedule: (page: TestedPage) => setDoing({ kind: 'schedule', page }), remove: askRemove };
  const add = <Button kind="primary" onClick={() => setDoing({ kind: 'test' })}><Play size={14} /> Test a page</Button>;
  return (
    <>
      {url ? (
        <>
          <button type="button" className="link go tools-back" onClick={() => open(zone)}><ChevronLeft size={14} /> All tested pages</button>
          <Async query={pages} bare needs={`${NEEDS} Read`}>
            {() => current ? <PageResults key={`${region} ${url}`} zone={zone} page={current} {...tools} /> : <Card><Empty title="This page has no results">They may have been deleted since the list was loaded.</Empty></Card>}
          </Async>
        </>
      ) : (
        <>
          <Figures query={available} what="how many tests you have left">{(a) => <Left available={a} />}</Figures>
          <Card title={<><h2>Tested pages</h2>{!!pages.data?.length && <span className="count">{num(pages.data.length)}</span>}</>} actions={<><Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/speed/test`)}><ExternalLink size={14} /> Open in Cloudflare</Button>{!!pages.data?.length && add}</>}>
            <Async query={pages} needs={`${NEEDS} Read`}>
              {(list) => !list.length ? <Empty title="No page was tested yet" action={add}>A speed test opens a page of your domain as a visitor would, once as a computer and once as a phone, and measures how fast it loads.</Empty> : <PageTable zone={zone} pages={list} {...tools} />}
            </Async>
          </Card>
        </>
      )}
      {doing?.kind === 'schedule' ? <ScheduleDialog zone={zone} page={doing.page} left={available.data?.quota?.remainingSchedules} onClose={close} />
        : doing && <TestDialog zone={zone} pages={pages.data ?? []} again={doing.kind === 'again' ? doing.page : undefined} onClose={close} />}
    </>
  );
}

function Left({ available }: { available: Availability }) {
  const { remainingTests, remainingSchedules } = available.quota ?? {};
  const all = allowance(available);
  if (remainingTests === undefined && remainingSchedules === undefined) return null;
  return (
    <div className="tiles">
      <Tile label="Tests left this month" value={num(remainingTests)} note={all.tests !== undefined && `of ${num(all.tests)} in your plan`} />
      <Tile label="Pages you can still test by schedule" value={num(remainingSchedules)} note={all.schedules !== undefined && `of ${num(all.schedules)} in your plan`} />
    </div>
  );
}

interface Tools {
  again: (page: TestedPage) => void;
  schedule: (page: TestedPage) => void;
  remove: (page: TestedPage) => void;
}

function Score({ report, running }: { report?: Report; running: boolean }) {
  if (running && report?.state !== 'COMPLETE' && report?.state !== 'FAILED') return <span className="tools-wait"><LoaderCircle size={14} className="spin" /> Testing</span>;
  if (report?.state === 'FAILED' || report?.error?.code) return <span title={failureText(report)}><Badge status="failed" label="Failed" /></span>;
  if (typeof report?.performanceScore !== 'number') return <span className="faint">{'\u2013'}</span>;
  const grade = GRADES[gradeScore(report.performanceScore)];
  return <span title={grade.label}><Badge status={grade.status} label={scoreText(report)} /></span>;
}

function PageTable({ zone, pages, again, schedule, remove }: { zone: Zone; pages: TestedPage[] } & Tools) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Page</th><th>Tested from</th><th>Computer</th><th>Phone</th><th>Repeats</th><th>Last test</th><th><span className="sr">Change</span></th></tr></thead>
        <tbody>
          {pages.map((page) => {
            const last = newest(page), running = isRunning(last), name = `${page.url}${page.region ? ` from ${page.region.label}` : ''}`;
            return (
              <tr key={placeOf(page).join(' ')}>
                <td><div className="cell"><button type="button" className="link" title={page.url} onClick={() => open(zone, page)}>{page.url}</button></div></td>
                <td>{page.region?.label ?? '\u2013'}</td>
                <td><Score report={last?.desktopReport} running={running} /></td>
                <td><Score report={last?.mobileReport} running={running} /></td>
                <td>{page.scheduleFrequency ? REPEATS[page.scheduleFrequency] : <span className="faint">No</span>}</td>
                <td><span title={dateTime(last?.date)}>{ago(last?.date)}</span></td>
                <td className="end">
                  <IconButton label={`Test ${name} again`} disabled={running} onClick={() => again(page)}><Play size={15} /></IconButton>
                  <IconButton label={`Change the schedule of ${name}`} onClick={() => schedule(page)}><CalendarClock size={15} /></IconButton>
                  <IconButton danger label={`Delete the results of ${name}`} onClick={() => remove(page)}><Trash2 size={15} /></IconButton>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- One page ---------- */

/** Enough for a trend. The dashboard has the rest. */
const HISTORY = 100;
type Trend = 'performanceScore' | Exclude<MetricId, 'cls' | 'tti'>;
/** Layout jumps are far below 1, which the axis of the chart cannot show. They are in the table. */
const TRENDS: [Trend, string][] = [['performanceScore', 'Score'], ...METRICS.filter((m) => m.id !== 'cls' && m.id !== 'tti').map((m): [Trend, string] => [m.id as Trend, m.label])];

function PageResults({ zone, page, again, schedule, remove }: { zone: Zone; page: TestedPage } & Tools) {
  const region = page.region?.value;
  const tests = useApi(keyOf(zone, 'history', region ?? '', page.url), () => getAll<SpeedTest>(`${base(zone)}/pages/${enc(page.url)}/tests`, { region }, 50, HISTORY).then(sortTests));
  const [chosen, setChosen] = useState<string>();
  const [trend, setTrend] = useState<Trend>('performanceScore');
  const running = isRunning(tests.data?.[0] ?? newest(page));
  usePolling(`speed/${zone.id}/${region}/${page.url}`, running, 10_000, tests.refetch);
  const label = TRENDS.find(([id]) => id === trend)![1];
  return (
    <div className="stack">
      <Card title={<h2 className="break">{page.url}</h2>} actions={<><Button disabled={running} onClick={() => again(page)}><Play size={14} /> Test again</Button><Button onClick={() => schedule(page)}><CalendarClock size={14} /> {page.scheduleFrequency ? 'Change schedule' : 'Repeat'}</Button><Button kind="danger" onClick={() => remove(page)}><Trash2 size={14} /> Delete results</Button></>}>
        <p className="tools-sub">Tested from {page.region?.label ?? 'an unknown place'}{page.scheduleFrequency && `, ${REPEATS[page.scheduleFrequency].toLowerCase()}`}. These are measurements of one visit, so they change a little every time.</p>
      </Card>
      <Async query={tests} bare rows={8} needs={`${NEEDS} Read`}>
        {(list) => {
          const shown = list.find((t) => t.id === chosen) ?? list[0];
          if (!shown) return <Card><Empty title="No results yet">Test the page to see how fast it loads.</Empty></Card>;
          const points = history(list, trend);
          return (
            <div className="stack">
              <div className="grid two">{DEVICES.map(([device, name, Icon]) => <DeviceCard key={device} device={device} name={name} icon={<Icon size={15} />} report={reportOf(shown, device)} running={isRunning(shown)} date={shown.date} />)}</div>
              {points.length > 1 && (
                <div className="stack tight">
                  <div className="row wrap"><select aria-label="Value in the chart" className="tools-pick" value={trend} onChange={(e) => setTrend(e.target.value as Trend)}>{TRENDS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select><span className="small muted">{trend === 'performanceScore' ? 'Higher is better.' : 'Lower is better.'}</span></div>
                  <LineChart key={trend} title={`${label} over time`} labels={pointNames(points.map((p) => p.date))} series={[{ name: 'Computer', values: points.map((p) => p.desktop) }, { name: 'Phone', values: points.map((p) => p.mobile) }]} format={trend === 'performanceScore' ? undefined : duration} />
                </div>
              )}
              <Card title={<><h2>All tests</h2><span className="count">{num(list.length)}{list.length >= HISTORY && ' newest'}</span></>}>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Test</th><th>Computer</th><th>Phone</th><th>Main content</th><th>Page is stuck</th><th>Layout jumps</th></tr></thead>
                    <tbody>{list.map((t) => (
                      <tr key={t.id} aria-current={t === shown || undefined} className="tools-row">
                        <td><button type="button" className="link" onClick={() => setChosen(t.id)}>{dateTime(t.date)}</button>{t === shown && <span className="delta tools-shown">Shown above</span>}</td>
                        {DEVICES.map(([device]) => <td key={device}><Score report={reportOf(t, device)} running={isRunning(t)} /></td>)}
                        {(['lcp', 'tbt', 'cls'] as const).map((id) => <td key={id} className="tools-both">{metricText(id, t.desktopReport?.[id])} <span className="faint">/</span> {metricText(id, t.mobileReport?.[id])}</td>)}
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
                <p className="table-foot">Two values with a slash are the computer and the phone.</p>
              </Card>
            </div>
          );
        }}
      </Async>
    </div>
  );
}

function DeviceCard({ device, name, icon, report, running, date }: { device: Device; name: string; icon: ReactNode; report?: Report; running: boolean; date: string }) {
  const score = report?.performanceScore;
  const failed = report?.state === 'FAILED' || !!report?.error?.code;
  const grade = typeof score === 'number' ? GRADES[gradeScore(score)] : undefined;
  return (
    <section className="card tools-device" aria-label={name}>
      <h2><span className="chip-icon">{icon}</span> {name}<span className="faint tools-date">{dateTime(date)}</span></h2>
      {failed ? (
        <div className="stack tight"><div><Badge status="failed" label="Test failed" /></div><p>{failureText(report!)}</p>{report?.error?.detail && <p className="small muted break">{report.error.detail}</p>}</div>
      ) : typeof score !== 'number' ? (
        <p className="tools-wait">{running ? <><LoaderCircle size={14} className="spin" /> The test is running. It takes about a minute.</> : 'Cloudflare has no result for this test.'}</p>
      ) : (
        <>
          <div className="tools-score"><b>{scoreText(report)}</b><span>of 100</span><Badge {...grade!} /></div>
          <div className="share" aria-hidden="true"><div className="track"><i style={{ width: `${Math.min(100, Math.max(0, score))}%` }} /></div><div className="scale"><span>0</span><span>50</span><span>100</span></div></div>
          <dl className="tools-metrics">
            {METRICS.map((m) => {
              const value = report?.[m.id], judged = typeof value === 'number' ? gradeMetric(m, device, value) : undefined;
              return <div key={m.id} data-grade={judged}><dt>{m.label} <span className="faint">{m.code}</span><small>{m.help}</small></dt><dd>{metricText(m.id, value)}{judged && <small>{GRADES[judged].label}</small>}</dd></div>;
            })}
          </dl>
        </>
      )}
    </section>
  );
}

/* ---------- Dialogs ---------- */

function TestDialog({ zone, pages, again, onClose }: { zone: Zone; pages: TestedPage[]; again?: TestedPage; onClose: () => void }) {
  const available = useAvailability(zone);
  const regions = available.data ? regionsFor(available.data) : [];
  const [address, setAddress] = useState(again?.url ?? zone.name);
  const [picked, setPicked] = useState(again?.region?.value);
  const [repeat, setRepeat] = useState<Frequency | ''>('');
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  // The region of the latest test, so that the results can be compared.
  const last = sortTests(pages.flatMap((p) => p.tests ?? []))[0]?.region?.value;
  const region = [picked, last, 'us-central1', regions[0]?.value].find((r) => r && regions.some((x) => x.value === r)) ?? '';
  const left = available.data?.quota?.remainingTests, schedules = available.data?.quota?.remainingSchedules;
  const none = repeat ? schedules === 0 : left === 0;

  const run = useAction((url: string) => repeat
    ? call({ method: 'POST', path: `${base(zone)}/schedule/${enc(url)}`, query: { region, frequency: repeat } })
    : call({ method: 'POST', path: `${base(zone)}/pages/${enc(url)}/tests`, body: { region } }), {
    success: 'Test started. It takes about a minute.', refresh: [keyOf(zone)], needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    setAttempt(attempt + 1);
    const page = again ? { url: again.url } : pageAddress(address, zone.name);
    if ('problem' in page) return setProblem(page.problem);
    // The list may name the same page a little differently, and the results belong together.
    const listed = pages.find((p) => p.region?.value === region && samePage(p.url, page.url));
    if (repeat && listed?.scheduleFrequency) return setProblem('This page already has a schedule from this place. Change it in the list.');
    setProblem(undefined);
    run.mutate(listed?.url ?? page.url);
  };
  return (
    <Dialog title={again ? 'Test this page again' : 'Test a page'} onClose={onClose} onSubmit={() => region && !none && !run.isPending && submit()} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={run.isPending} disabled={!region || none}>Start test</Button></>}>
      {again ? <p className="mono break">{again.url}</p> : <Field label="Address of the page" hint={`A page of ${zone.name} or of one of its subdomains`}><input value={address} spellCheck={false} autoComplete="off" onChange={(e) => setAddress(e.target.value)} /></Field>}
      <Async query={available} rows={2} bare needs={`${NEEDS} Read`}>
        {() => !regions.length ? <p className="muted">Cloudflare offers no place to test from on this plan. Look in the dashboard for more.</p> : (
          <div className="cols">
            <Field label="Test from" hint="Choose a place near your visitors"><select value={region} onChange={(e) => setPicked(e.target.value)}>{regions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></Field>
            <Field label="Repeat" hint={schedules === undefined ? undefined : `${num(schedules)} more ${schedules === 1 ? 'page' : 'pages'} can repeat`}><select value={repeat} onChange={(e) => setRepeat(e.target.value as Frequency | '')}><option value="">Only once</option><option value="WEEKLY">Every week</option><option value="DAILY">Every day</option></select></Field>
          </div>
        )}
      </Async>
      {left !== undefined && regions.length > 0 && <p className="small muted">{none ? (repeat ? 'Your plan has no schedule left. Stop another one first.' : 'Your plan has no tests left for this month.') : repeat ? 'The first test starts now.' : `This uses one of the ${num(left)} tests that you have left this month.`}</p>}
      <FormError error={problem ?? run.error} attempt={attempt} />
    </Dialog>
  );
}

function ScheduleDialog({ zone, page, left, onClose }: { zone: Zone; page: TestedPage; left?: number; onClose: () => void }) {
  const before = page.scheduleFrequency ?? '';
  const [repeat, setRepeat] = useState<Frequency | ''>(before);
  /** The old schedule is gone already, if only the second step failed. */
  const stopped = useRef(false);
  const save = useAction(async () => {
    const path = `${base(zone)}/schedule/${enc(page.url)}`, region = page.region?.value;
    // Cloudflare has no request to change a schedule, only to create and to delete one.
    if (before && !stopped.current) await call({ method: 'DELETE', path, query: { region } });
    stopped.current = true;
    if (!repeat) return;
    await call({ method: 'POST', path, query: { region, frequency: repeat } }).catch((error) => {
      if (before && error instanceof Error) error.message = `The old schedule was removed, but the new one could not be set. ${error.message}`;
      throw error;
    });
  }, { success: repeat ? 'Schedule saved' : 'Schedule stopped', refresh: [keyOf(zone)], needs: NEEDS, inline: true, onDone: onClose });
  const none = !before && !!repeat && left === 0;
  return (
    <Dialog title="Repeat the test" onClose={onClose} onSubmit={() => repeat !== before && !none && !save.isPending && save.mutate()} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={repeat === before || none}>{repeat ? 'Save schedule' : before ? 'Stop schedule' : 'Save schedule'}</Button></>}>
      <p><span className="mono break">{page.url}</span>{page.region && <><br /><span className="muted small">Tested from {page.region.label}</span></>}</p>
      <Field label="Test this page" hint={none ? undefined : repeat && repeat !== before ? 'A test starts as soon as you save.' : undefined}>
        <select value={repeat} onChange={(e) => setRepeat(e.target.value as Frequency | '')}><option value="">Only when I start a test</option><option value="WEEKLY">Every week</option><option value="DAILY">Every day</option></select>
      </Field>
      {none && <p className="small muted">Your plan has no schedule left. Stop another one first.</p>}
      <FormError error={save.error} />
    </Dialog>
  );
}
