import { Table2, TrendingUp, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { dash, num } from '../lib/format';
import { axisTop } from '../lib/worker';
import { IconButton } from './kit';
import './trend.css';

export interface Line {
  name: string;
  values: (number | null)[];
  /** Default: the colours for series, in their order. At most four lines. */
  color?: string;
}
const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];

const PLOT = 132;
const TOP = 20;
const BOTTOM = 22;

/** A large figure with its course over time. Values can be read with the mouse, the arrow keys or as a table. */
export function Trend({ title, icon: Icon, value, delta, note, points, lines: given, bars, format = num, wide, actions, onPick, marks }: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  delta?: string | null;
  note?: ReactNode;
  points: string[];
  lines: Line[];
  /** For figures that add up. Several of them stand on top of each other. */
  bars?: boolean;
  format?: (n: number) => string;
  /** Over the whole width. */
  wide?: boolean;
  /** Beside the button for the table. */
  actions?: ReactNode;
  /** A click on a point, or Enter, looks closer at it. */
  onPick?: (point: number) => void;
  /** Something that happened at a point, such as a new version. */
  marks?: { at: number; text: string }[];
}) {
  const lines = given.map((l, i) => ({ ...l, color: l.color ?? COLORS[i] }));
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [table]);

  const count = points.length;
  const top = axisTop(Math.max(0, ...(bars ? points.map((_, i) => lines.reduce((n, l) => n + (l.values[i] ?? 0), 0)) : lines.flatMap((l) => l.values.map((v) => v ?? 0)))));
  const slot = width / count;
  const x = (i: number) => (bars ? (i + 0.5) * slot : count < 2 ? width / 2 : 4 + (i / (count - 1)) * (width - 8));
  const y = (v: number) => TOP + PLOT - (v / top) * PLOT;
  const read = (v: number | null) => (v === null ? dash : format(v));
  const path = (values: (number | null)[]) => values.map((v, i) => (v === null ? '' : `${i === 0 || values[i - 1] === null ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}${i === 0 || values[i - 1] === null ? 'h0' : ''}`)).join('');
  const clamp = (i: number) => Math.min(count - 1, Math.max(0, i));
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setAt(clamp(bars ? Math.floor(px / slot) : Math.round(((px - 4) / (width - 8)) * (count - 1))));
  };
  const pick = () => {
    if (!onPick || at === null) return;
    // The bars are other ones after that.
    setAt(null);
    onPick(at);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter') return pick();
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setAt((i) => clamp(i === null ? (step > 0 ? 0 : count - 1) : i + step));
  };

  return (
    <section className="card trend-card" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <header>
        <span className="chip-icon"><Icon size={14} /></span>
        <h2>{title}</h2>
        {actions && <div className="trend-actions">{actions}</div>}
        <IconButton label={table ? `Show ${title.toLowerCase()} as a chart` : `Show ${title.toLowerCase()} as a table`} onClick={() => setTable(!table)}>{table ? <TrendingUp size={15} /> : <Table2 size={15} />}</IconButton>
      </header>
      <div className="trend-figure"><b>{value}</b>{delta && <span className="delta">{delta}</span>}</div>
      <div className="trend-note">{note}</div>
      {table ? (
        <div className="table-wrap" style={{ height: PLOT + TOP + BOTTOM + (lines.length > 1 ? 29 : 2) }} tabIndex={0} aria-label={title}>
          <table>
            <thead><tr><th>Time</th>{lines.map((l) => <th key={l.name} className="num">{l.name}</th>)}</tr></thead>
            <tbody>{points.map((p, i) => <tr key={p}><td>{p}</td>{lines.map((l) => <td key={l.name} className="num">{read(l.values[i])}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="trend-plot">
          <div ref={ref}>
            <svg height={TOP + PLOT + BOTTOM} tabIndex={0} role="img" aria-label={`${title}. Use the arrow keys to read values${onPick ? ', and Enter to look closer at one' : ''}.`} style={onPick && { cursor: 'zoom-in' }} onClick={pick} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
              <text x={0} y={TOP - 7}>{format(top)}</text>
              <line x1={0} x2={width} y1={TOP} y2={TOP} stroke="var(--line)" />
              <line x1={0} x2={width} y1={TOP + PLOT + 0.5} y2={TOP + PLOT + 0.5} stroke="var(--line-strong)" />
              <text x={0} y={TOP + PLOT + 17}>{points[0]}</text>
              <text x={width} y={TOP + PLOT + 17} textAnchor="end">{points.at(-1)}</text>
              {marks?.map((m, i) => <g key={i}><line x1={x(m.at)} x2={x(m.at)} y1={TOP - 4} y2={TOP + PLOT} stroke="var(--rest-mark)" strokeDasharray="3 3" /><circle cx={x(m.at)} cy={TOP - 7} r={3} fill="var(--rest-mark)" /></g>)}
              {at !== null && !bars && <line x1={x(at)} x2={x(at)} y1={TOP} y2={TOP + PLOT} stroke="var(--ink-3)" strokeDasharray="2 3" />}
              {bars
                ? points.map((_, i) => {
                    const w = Math.max(1.5, Math.min(16, slot * 0.64)), parts = lines.filter((l) => l.values[i]);
                    let bottom = TOP + PLOT;
                    return (
                      <g key={i} opacity={at === null || at === i ? 1 : 0.45}>
                        {!parts.length && <rect x={x(i) - w / 2} y={bottom - 2} width={w} height={2} rx={1} fill="var(--line-strong)" />}
                        {parts.map((l, n) => {
                          const h = Math.max(n || parts.length > 1 ? 1.5 : 3, (l.values[i]! / top) * PLOT), gap = n && h > 3 ? 2 : 0;
                          bottom -= h;
                          return <rect key={l.name} x={x(i) - w / 2} y={bottom} width={w} height={h - gap} rx={Math.min(w / 2, parts.length > 1 ? 2 : 5, h / 2)} fill={l.color} />;
                        })}
                      </g>
                    );
                  })
                : lines.map((l) => <path key={l.name} d={path(l.values)} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
              {at !== null && !bars && lines.map((l) => l.values[at] !== null && <circle key={l.name} cx={x(at)} cy={y(l.values[at]!)} r={4.5} fill={l.color} stroke="var(--panel)" strokeWidth={2} />)}
            </svg>
          </div>
          {at !== null && (
            <div className="tip" role="status" style={x(at) > width / 2 ? { right: width - x(at) + 14 } : { left: x(at) + 14 }}>
              <time>{points[at]}</time>
              {lines.map((l) => <div key={l.name}><i style={{ background: l.color }} /><b>{read(l.values[at])}</b><span className="muted">{l.name}</span></div>)}
              {marks?.filter((m) => m.at === at).map((m, i) => <p key={i} className="muted">{m.text}</p>)}
            </div>
          )}
          {lines.length > 1 && <div className="trend-key">{lines.map((l) => <span key={l.name}><i style={{ background: l.color }} />{l.name}</span>)}</div>}
        </div>
      )}
    </section>
  );
}

/** Several of them beside each other, as many as there is room for. */
export const Trends = ({ children }: { children: ReactNode }) => <div className="trends">{children}</div>;
