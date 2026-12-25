import { Table2, TrendingUp } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { axisNum, niceMax, num } from '../lib/format';
import { IconButton } from './kit';
import './trend.css';

export interface Series {
  name: string;
  values: number[];
}

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];
const PAD = { left: 52, right: 14, top: 10, bottom: 24 };

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Time series with a crosshair, keyboard access and a table view. One y-axis, at most four series. */
export function LineChart({ title, headline, labels, series, format = num, height = 200 }: { title: string; headline?: string; labels: string[]; series: Series[]; format?: (n: number) => string; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const plotW = Math.max(10, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (labels.length < 2 ? plotW / 2 : (i / (labels.length - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const line = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(plotW / 90))));

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left;
    setHover(Math.min(labels.length - 1, Math.max(0, Math.round((px / plotW) * (labels.length - 1)))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setHover((h) => Math.min(labels.length - 1, Math.max(0, h === null ? (step > 0 ? 0 : labels.length - 1) : h + step)));
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>{title}</h2>
        {series.length > 1 && (
          <div className="legend">
            {series.map((s, i) => (
              <span key={s.name}>
                <i style={{ background: COLORS[i] }} />
                {s.name}
              </span>
            ))}
          </div>
        )}
        <div className="end">
          {headline && <span className="chart-value">{headline}</span>}
          <IconButton label={table ? 'Show chart' : 'Show as table'} onClick={() => setTable(!table)}>
            {table ? <TrendingUp size={15} /> : <Table2 size={15} />}
          </IconButton>
        </div>
      </div>
      {table ? (
        <div className="table-wrap" style={{ maxHeight: height + 26, overflowY: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Time</th>
                {series.map((s) => <th key={s.name} className="num">{s.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {labels.map((label, i) => (
                <tr key={label}>
                  <td>{label}</td>
                  {series.map((s) => <td key={s.name} className="num">{format(s.values[i])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart">
          <div ref={ref}>
            <svg height={height} tabIndex={0} role="img" aria-label={`${title}. Use the arrow keys to read values.`} onPointerMove={move} onPointerLeave={() => setHover(null)} onKeyDown={key} onBlur={() => setHover(null)}>
              {[0, 0.5, 1].map((t) => (
                <g key={t}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={y(max * t)} y2={y(max * t)} stroke={t === 0 ? 'var(--line-strong)' : 'var(--line)'} />
                  <text x={PAD.left - 9} y={y(max * t) + 4} textAnchor="end">{format === num ? axisNum(max * t, max) : format(max * t)}</text>
                </g>
              ))}
              {labels.map((label, i) =>
                // The first label starts at the axis instead of being centred, so it can reach the second one.
                i % every === 0 && !(i > 0 && x(i) - label.length * 3.2 < PAD.left + labels[0].length * 6.4 + 8) ? (
                  <text key={label} x={x(i)} y={height - 5} textAnchor={i === 0 ? 'start' : x(i) > width - 50 ? 'end' : 'middle'}>{label}</text>
                ) : null,
              )}
              {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--ink-3)" />}
              {series.length === 1 && <path d={`${line(series[0].values)}L${x(labels.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={COLORS[0]} opacity={0.1} />}
              {series.map((s, i) => (
                <path key={s.name} d={line(s.values)} fill="none" stroke={COLORS[i]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              ))}
              {hover !== null && series.map((s, i) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={COLORS[i]} stroke="var(--panel)" strokeWidth={2} />)}
            </svg>
          </div>
          {hover !== null && (
            <div className="tip" role="status" style={x(hover) > width / 2 ? { right: width - x(hover) + 34 } : { left: x(hover) + 34 }}>
              <time>{labels[hover]}</time>
              {series.map((s, i) => (
                <div key={s.name}>
                  <i style={{ background: COLORS[i] }} />
                  <b>{format(s.values[hover])}</b>
                  <span className="muted">{s.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** So many are shown at first. */
const FIRST = 8;

/** Ranked horizontal bars. Every value is printed, so no tooltip is needed to read it. With `onPick`, a click on one can filter the page. */
export function BarList<T extends { label: string; value: number; id?: string }>({ title, items, format = num, empty, onPick, pickLabel = 'Show only', actions }: { title: string; items: T[]; format?: (n: number) => string; empty: string; onPick?: (item: T) => void; pickLabel?: string; actions?: ReactNode }) {
  const [all, setAll] = useState(false);
  const max = Math.max(...items.map((i) => i.value)) || 1;
  // One more is shown instead of a button for it.
  const shown = all || items.length <= FIRST + 1 ? items : items.slice(0, FIRST);
  return (
    <section className="card">
      <div className="card-head"><h2>{title}</h2>{actions && <div className="end">{actions}</div>}</div>
      {items.length === 0 ? (
        <p className="muted" style={{ padding: '14px 18px 18px' }}>{empty}</p>
      ) : (
        <div className="bars">
          {shown.map((item) => {
            const content = (
              <>
                <span className="truncate" title={item.label}>{item.label}</span>
                <span className="track"><span className="fill" style={{ width: `${(item.value / max) * 100}%` }} /></span>
                <span className="num">{format(item.value)}</span>
              </>
            );
            return onPick ? <button key={item.id ?? item.label} type="button" className="bar" title={`${pickLabel}: ${item.label}`} onClick={() => onPick(item)}>{content}</button> : <div className="bar" key={item.id ?? item.label}>{content}</div>;
          })}
        </div>
      )}
      {items.length > FIRST + 1 && <div className="bar-foot"><button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button></div>}
    </section>
  );
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  const points = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * 200, 41 - (v / max) * 37]);
  const path = points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  return (
    <svg className="spark" viewBox="0 0 200 44" preserveAspectRatio="none" role="img" aria-label={label}>
      <path d={`${path}L200,44L0,44Z`} fill="var(--accent)" opacity={0.1} />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
