import { ArrowDown, ArrowDownUp, ArrowRight, ArrowUp, MousePointerClick, Workflow, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, graphql, useApi, type CfError } from '../lib/api';
import { axisNum, bytes, dash, niceMax, num, percent } from '../lib/format';
import { add, busiest, change, changeText, lasting, ruler, type Day, type Period } from '../lib/home';
import { go } from '../lib/route';
import type { WorkerScript } from '../lib/types';
import { IconButton, StaleNote } from '../ui/kit';

/** A day of UTC, or an hour in local time. */
export const dayLabel = (slot: string) => (slot.includes('T') ? new Date(slot).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : new Date(`${slot}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }));
export const span = (slots: string[]) => `${dayLabel(slots[0])} to ${dayLabel(slots.at(-1)!)}`;
/** What the last point is called, which is not over yet. */
const running = ({ hourly }: Period) => (hourly ? 'This hour so far' : 'Today so far');

/** Undefined while it loads, and null if Cloudflare does not have it any more. */
export type Before<T> = T | null | undefined;

export interface Traffic {
  dates: Period;
  days: Day[];
  before: Before<Day[]>;
  today: Day;
  /** Somebody who visits two of the domains counts once. */
  joint: boolean;
}

/* ---------- Shared parts ---------- */

export function Frame({ icon: Icon, name, average, hourly, wide, end, children }: { icon: LucideIcon; name: string; average?: string; /** The average is one of an hour. */ hourly?: boolean; wide?: boolean; /** In place of the average. */ end?: ReactNode; children: ReactNode }) {
  return (
    <section className={`card home-card ${wide ? 'wide' : ''}`} aria-label={name}>
      <div className="home-head">
        <span className="chip-icon"><Icon size={14} /></span>
        <h2>{name}</h2>
        {average && <span className="avg">Avg <b>{average}</b> {hourly ? 'an hour' : 'a day'}</span>}
        {end}
      </div>
      {children}
    </section>
  );
}

export function Waiting() {
  return <div className="loading" role="status" aria-label="Loading">{[46, 72, 100, 100, 64].map((width, i) => <i key={i} style={{ width: `${width}%` }} />)}</div>;
}

export function Change({ percent: value, title }: { percent: number | null; title?: string }) {
  if (value === null) return null;
  const Arrow = value < 0 ? ArrowDown : ArrowUp;
  return <span className="delta" title={title}>{value !== 0 && <><Arrow size={12} aria-hidden /><span className="sr">{value < 0 ? 'Down' : 'Up'}</span></>}{changeText(value)}</span>;
}

/** The large figure of a card, its change, and one sentence on what it is compared with. */
export function Headline({ value, before, format, dates }: { value: number; before: Before<number>; format: (n: number) => string; dates: Period }) {
  return (
    <div className="home-lead">
      <div className="row"><span className="big">{format(value)}</span><Change percent={change(value, before ?? undefined)} title={`Compared with ${span(dates.before)}`} /></div>
      <p>
        {before === undefined ? '\u00a0' : before === null ? `From ${span(dates.days)}` : before === 0 ? `Nothing in the ${lasting(dates)} before` : <>{value === before ? 'The same as' : value > before ? 'Up from' : 'Down from'} <b>{format(before)}</b> in the {lasting(dates)} before</>}
      </p>
    </div>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A position that the pointer and the arrow keys move. It goes back to `rest` when they leave. */
function useMarker(count: number, rest: number, pick: (x: number, width: number) => number) {
  const [at, setAt] = useState<number | null>(null);
  const clamp = (i: number) => Math.min(count - 1, Math.max(0, i));
  const reset = () => setAt(null);
  return {
    at: at === null ? rest : clamp(at),
    moved: at !== null,
    events: {
      tabIndex: 0,
      onPointerMove: (e: PointerEvent) => {
        const box = e.currentTarget.getBoundingClientRect();
        setAt(clamp(pick(e.clientX - box.left, box.width)));
      },
      onPointerLeave: reset,
      onBlur: reset,
      onKeyDown: (e: KeyboardEvent) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        setAt(clamp((at ?? rest) + step));
      },
    },
  };
}

/** The value that belongs to a mark at `x`. It is centred there, but never leaves the chart. */
function Pin({ x, width, tone = '', children }: { x: number; width: number; tone?: string; children: ReactNode }) {
  return <span className={`home-pin ${tone}`} role="status" style={{ left: x, translate: `clamp(${-x}px, -50%, calc(${width - x}px - 100%)) 0` }}>{children}</span>;
}

/* ---------- Requests ---------- */

export function RequestsCard({ dates, days, before, joint }: Traffic) {
  const [ref, width] = useWidth();
  const sum = add(days);
  const { end, ticks } = ruler(sum.requests);
  const parts = [{ name: 'cached', value: sum.cached, to: sum.cached }, { name: 'not cached', value: sum.requests - sum.cached, to: sum.requests }];
  const marker = useMarker(2, 0, (x, w) => (x / w > sum.cached / end ? 1 : 0));
  const part = parts[marker.at];
  const x = (n: number) => Math.round((n / end) * width);
  return (
    <Frame icon={MousePointerClick} name="Requests" average={num(Math.round(sum.requests / days.length))} hourly={dates.hourly}>
      <Headline value={sum.requests} before={before && add(before).requests} format={num} dates={dates} />
      <div className="home-gauge" ref={ref}>
        <div className="track" role="img" aria-label={`${num(sum.cached)} of ${num(sum.requests)} requests came from the cache, ${percent(sum.cached, sum.requests)}. Use the arrow keys to read both parts.`} {...marker.events}>
          <i className="rest" style={{ width: x(sum.requests) }} />
          <i className="fill" style={{ width: x(sum.cached) }} />
        </div>
        <div className="ruler" aria-hidden>
          {/* A mark under the line of the pill would be unreadable. */}
          {ticks.map((t) => <span key={t} style={{ left: x(t) }}>{x(part.to) < x(t) - 5 || x(part.to) > x(t) + 38 || x(part.to) === x(t) ? axisNum(t, end) : ''}</span>)}
        </div>
        {sum.requests ? (
          <>
            <i className={`stem ${marker.at ? 'grey' : ''}`} style={{ left: x(part.to) }} />
            <Pin x={x(part.to)} width={width} tone={marker.at ? '' : 'green'}><span><b>{num(part.value)}</b> {part.name}</span> <em>{percent(part.value, sum.requests)}</em></Pin>
          </>
        ) : <p className="none">Cloudflare only counts requests to proxied DNS records.</p>}
      </div>
      <dl className="home-figures">
        <div title={`Average of the unique visitors per ${dates.hourly ? 'hour' : 'day'}. Someone who returns ${dates.hourly ? 'in another hour' : 'on another day'}${joint ? '' : ', or visits another of your domains,'} counts again.`}><dt>{dates.hourly ? 'Unique visitors an hour' : 'Daily unique visitors'}</dt><dd>{num(Math.round(sum.visitors / days.length))}</dd></div>
        <div><dt>Threats blocked</dt><dd>{num(sum.threats)}</dd></div>
        <div><dt>Page views</dt><dd>{num(sum.pageViews)}</dd></div>
      </dl>
    </Frame>
  );
}

/* ---------- Bandwidth ---------- */

const PLOT = { left: 50, right: 6, top: 48, height: 176, bottom: 8 };

export function BandwidthCard({ dates, days, before, today }: Traffic) {
  const [ref, width] = useWidth();
  const id = useId();
  const sum = add(days).bytes;
  const now = [...days, today].map((d) => d.bytes);
  const then = before?.map((d) => d.bytes);
  const last = days.length - 1;
  const plot = width - PLOT.left - PLOT.right;
  const marker = useMarker(now.length, last, (px) => Math.round(((px - PLOT.left) / plot) * (now.length - 1)));
  const { at } = marker;

  const max = niceMax(Math.max(...now, ...(then ?? [])));
  const base = PLOT.height - PLOT.bottom;
  const x = (i: number) => PLOT.left + (i / (now.length - 1)) * plot;
  const y = (v: number) => base - (v / max) * (base - PLOT.top);
  const line = (values: number[], from = 0) => values.map((v, i) => `${i ? 'L' : 'M'}${x(from + i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <Frame icon={ArrowDownUp} name="Bandwidth" average={bytes(sum / days.length)} hourly={dates.hourly}>
      <Headline value={sum} before={before && add(before).bytes} format={bytes} dates={dates} />
      <div className="home-chart" ref={ref}>
        <svg height={PLOT.height} role="img" aria-label={`Bandwidth per ${dates.hourly ? 'hour' : 'day'}, ${span(dates.days)}. Use the arrow keys to read values.`} {...marker.events}>
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x(0)} x2={x(last)} y1="0" y2="0"><stop offset="0" stopColor="var(--series-2-start)" /><stop offset="0.6" stopColor="var(--series-2)" /><stop offset="1" stopColor="var(--series-2-strong)" /></linearGradient>
          </defs>
          {now.some(Boolean) && <text x={0} y={y(max) + 4}>{bytes(max)}</text>}
          <text x={0} y={base - 8}>0</text>
          <line x1={0} x2={width} y1={base} y2={base} stroke="var(--line-strong)" />
          <line x1={x(at)} x2={x(at)} y1={32} y2={base} stroke="var(--rest-line)" strokeDasharray="3 4" />
          {then && <path d={line(then)} fill="none" stroke="var(--rest-line)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          <path d={line(now.slice(last), last)} fill="none" stroke="var(--series-2)" strokeOpacity={0.55} strokeWidth={2} strokeLinecap="round" strokeDasharray="0.5 5" />
          <path d={line(now.slice(0, -1))} fill="none" stroke={`url(#${CSS.escape(id)})`} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
          {then && at <= last && <circle cx={x(at)} cy={y(then[at])} r={3.5} fill="var(--rest-mark)" stroke="var(--panel)" strokeWidth={1.5} />}
          <circle cx={x(at)} cy={y(now[at])} r={4.5} fill="var(--series-2-strong)" stroke="var(--panel)" strokeWidth={2} />
        </svg>
        <Pin x={x(at)} width={width} tone="purple">
          <span>{at > last ? running(dates) : dayLabel(dates.days[at])} <b>{bytes(now[at])}</b></span>
          {then && at <= last && change(now[at], then[at]) !== null && <em>{now[at] < then[at] ? '\u2212' : '+'}{changeText(change(now[at], then[at])!)}</em>}
        </Pin>
        <div className="ends">
          <span>{dayLabel(dates.days[0])}</span>
          {then && at <= last && <span className="then"><i /> {dayLabel(dates.before[at])} <b>{bytes(then[at])}</b></span>}
          <span>{dates.hourly ? 'Now' : 'Today'}</span>
        </div>
      </div>
    </Frame>
  );
}

/* ---------- Workers ---------- */

interface Runs {
  requests: number;
  errors: number;
}

interface WorkerTraffic {
  dates: Period;
  days: Runs[];
  today: Runs;
  cpu?: number;
}

const sumRuns = (days: Runs[]) => days.reduce((sum, d) => ({ requests: sum.requests + d.requests, errors: sum.errors + d.errors }), { requests: 0, errors: 0 });

/** All days up to `until`. The median covers the full days only. */
async function loadRuns(account: string, days: string[], until: string): Promise<{ byDate: Map<string, Runs>; cpu?: number }> {
  const hourly = until.includes('T'), start = (slot: string) => (hourly ? slot : `${slot}T00:00:00Z`), end = (slot: string) => (hourly ? slot.replace('00:00Z', '59:59Z') : `${slot}T23:59:59Z`);
  const data = await graphql<{ viewer: { accounts: { days: { dimensions: { slot: string }; sum: Runs }[]; total: { quantiles: { cpuTimeP50: number } }[] }[] } }>(
    `query HomeWorkers($account: string, $since: string, $full: string, $until: string) {
      viewer { accounts(filter: { accountTag: $account }) {
        days: workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: $since, datetime_leq: $until }) { dimensions { slot: ${hourly ? 'datetimeHour' : 'date'} } sum { requests errors } }
        total: workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $since, datetime_leq: $full }) { quantiles { cpuTimeP50 } }
      } }
    }`,
    { account, since: start(days[0]), full: end(days.at(-1)!), until: end(until) },
  );
  const result = data.viewer.accounts[0];
  return { byDate: new Map(result?.days.map((d) => [d.dimensions.slot, d.sum])), cpu: result?.total[0]?.quantiles.cpuTimeP50 };
}

const runsOn = (dates: string[], found: Map<string, Runs>) => dates.map((date) => found.get(date) ?? { requests: 0, errors: 0 });

export function WorkersCard({ dates: wanted, workers, domain }: { dates: Period; workers: { data?: WorkerScript[]; error: CfError | null }; domain?: string }) {
  const account = useAccount();
  const query = useApi(
    ['home-workers', account.id, wanted.days[0], wanted.today],
    async (): Promise<WorkerTraffic> => {
      const { byDate, cpu } = await loadRuns(account.id, wanted.days, wanted.today);
      return { dates: wanted, days: runsOn(wanted.days, byDate), today: runsOn([wanted.today], byDate)[0], cpu };
    },
    { keep: true },
  );
  const earlier = useApi(['home-workers', account.id, wanted.before[0], wanted.before.at(-1)], async () => sumRuns([...(await loadRuns(account.id, wanted.before, wanted.before.at(-1)!)).byDate.values()]).requests);
  const { data } = query;
  const total = data && sumRuns(data.days);
  const count = workers.data?.length;

  return (
    <Frame icon={Workflow} name="Workers" average={total && num(Math.round(total.requests / data!.days.length))} hourly={data?.dates.hourly}>
      <StaleNote query={query} bare />
      <div className={`home-workers ${query.isPlaceholderData ? 'stale' : ''}`}>
        <div className="home-runs">
          <div className="row between">
            <h3>Requests to Workers</h3>
            <IconButton label="Open Workers" onClick={() => go('workers')}><ArrowRight size={17} /></IconButton>
          </div>
          {data && total ? (
            count === 0 && !total.requests ? <p className="muted">You have no Workers yet. Deploy one with Wrangler, and its requests appear here.</p> : <Bars dates={data.dates} name="Requests to Workers" values={data.days.map((d) => d.requests)} last={data.today.requests}><Headline value={total.requests} before={query.isPlaceholderData ? undefined : earlier.error ? null : earlier.data} format={num} dates={data.dates} /></Bars>
          ) : query.error ? (
            <div className="muted">
              <p>{query.error.denied ? <>Your API token cannot read this. Add the permission <b>Account Analytics Read</b> to it in Cloudflare.</> : query.error.message}</p>
              <button className="link go" onClick={() => (query.error!.denied ? bridge.openExternal('https://dash.cloudflare.com/profile/api-tokens') : query.refetch())}>{query.error.denied ? 'Edit token permissions' : 'Try again'}</button>
            </div>
          ) : <Waiting />}
        </div>
        <div className="inset">
          <dl className="home-figures">
            <div><dt>Errors</dt><dd>{num(total?.errors)} {!!total?.requests && <small>{percent(total.errors, total.requests)}</small>}</dd></div>
            {/* Cloudflare reports CPU time in microseconds. */}
            <div><dt>Median CPU time</dt><dd>{data?.cpu === undefined ? dash : `${num(data.cpu / 1000)} ms`}</dd></div>
            <div title={workers.error ? (workers.error.denied ? 'Your API token cannot list Workers' : workers.error.message) : undefined}><dt>Workers</dt><dd>{num(count)}</dd></div>
          </dl>
          <p>{domain ? `All Workers count here, not only those of ${domain}.` : 'See every Worker and its settings.'} <button className="link go" onClick={() => go('workers')}>View Workers</button></p>
        </div>
      </div>
    </Frame>
  );
}

/** One bar for each day or hour, beside the figure that they add up to. The largest ones are marked. */
export function Bars({ dates, name, values, last, tone = '', children }: { dates: Period; name: string; values: number[]; /** What belongs to the time that is not over yet. */ last: number; tone?: string; children: ReactNode }) {
  const [ref, width] = useWidth();
  const all = [...values, last];
  const best = busiest(values);
  const top = [...best][0];
  const max = Math.max(1, ...all);
  const marker = useMarker(all.length, values.length - 1, (x, w) => Math.floor((x / w) * all.length));
  const { at } = marker;
  const label = (i: number) => (i < values.length ? dayLabel(dates.days[i]) : running(dates));
  return (
    <div className={`home-split ${tone}`}>
      {children}
      <div className="home-bars" ref={ref} role="img" aria-label={`${name} per ${dates.hourly ? 'hour' : 'day'}, ${span(dates.days)}. Use the arrow keys to read values.`} {...marker.events}>
        {all.map((n, i) => (
          <span key={i} className={marker.moved && i === at ? 'at' : ''}><i className={i === values.length ? 'open' : best.has(i) ? 'best' : ''} style={{ height: `${(n / max) * 100}%` }} /></span>
        ))}
        {marker.moved && <Pin x={((at + 0.5) / all.length) * width} width={width}><span>{label(at)} <b>{num(all[at])}</b></span></Pin>}
      </div>
      {top !== undefined && <p className="home-key"><i /> {tone ? `Most ${dates.hourly ? 'at' : 'on'}` : `Busiest ${dates.hourly ? 'hour' : 'day'}`} <b>{label(top)}</b></p>}
    </div>
  );
}
