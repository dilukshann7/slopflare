import { CircleCheck, FileStack, Gauge, HardDriveUpload, ScrollText } from 'lucide-react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { ANALYTICS, compares, delta } from '../lib/data-metrics';
import { bytes, num, percent } from '../lib/format';
import { codeOf, costOf, courseOf, FREE, loadDay, loadHealth, loadUsage, outcomeOf, paceOf, sumOf } from '../lib/logpush-health';
import type { JobRow } from '../lib/logpush';
import type { Place } from '../lib/questions';
import { pointNames, pointNote, total, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { Async, Badge, Card, Empty } from '../ui/kit';
import type { MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { Allowance, Remarks } from './stores';

const usePlace = (zone?: Zone): Place => { const account = useAccount(); return zone ? { zone: zone.id } : { account: account.id }; };
const NEED = (zone?: Zone) => (zone ? 'Analytics Read' : ANALYTICS);
const seconds = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} s`;

/** Whether the logs of a job arrive. */
export function JobHealth({ zone, job }: { zone?: Zone; job: JobRow }) {
  const place = usePlace(zone), [range, setRange] = useRange('logpush');
  const query = useApi(['logpush-health', place, job.id, range], () => loadHealth(place, job.id, range as RangeId), { keep: true });
  return (
    <div className="stack">
      <RangePicker value={range} onChange={setRange} />
      <Async query={query} bare rows={8} needs={NEED(zone)}>
        {(h) => {
          const { range: r, points, before, codes } = h, names = pointNames(r);
          if (!points.length) return <Card><Empty title="Nothing was sent in this time">{!job.enabled ? 'The job is off. Turn it on in the settings to send logs again.' : 'Cloudflare sends a file as soon as there are new logs. A new job starts within some minutes.'}</Empty></Card>;
          const lines = sumOf(points, 'sent', 'records'), lost = sumOf(points, 'lost', 'records'), files = sumOf(points, 'sent', 'uploads'), gone = sumOf(points, 'lost', 'uploads'), again = sumOf(points, 'retried', 'uploads'), data = sumOf(points, 'sent', 'bytes'), pace = paceOf(h), known = pace.filter((v) => v !== null);
          return (
            <div className="stack">
              <Trends>
                <Trend title="Log lines sent" icon={ScrollText} value={num(lines)} delta={delta(r, lines, before.length ? sumOf(before, 'sent', 'records') : undefined)} note={lost ? `${num(lost)} lines are lost for good` : 'Nothing was lost'} bars points={names} lines={[{ name: 'Sent', values: courseOf(h, 'sent', 'records') }, ...(lost ? [{ name: 'Lost', values: courseOf(h, 'lost', 'records'), color: 'var(--bad)' }] : [])]} />
                <Trend title="Files that arrived" icon={FileStack} value={percent(files, files + gone)} note={again ? `${num(again)} attempts had to be made again` : 'Every file arrived at the first attempt'} bars points={names} lines={[{ name: 'Arrived', values: courseOf(h, 'sent', 'uploads') }, ...(again ? [{ name: 'Tried again', values: courseOf(h, 'retried', 'uploads'), color: 'var(--series-3)' }] : []), ...(gone ? [{ name: 'Lost', values: courseOf(h, 'lost', 'uploads'), color: 'var(--bad)' }] : [])]} />
                <Trend title="Data sent" icon={HardDriveUpload} value={bytes(data)} delta={delta(r, data, before.length ? sumOf(before, 'sent', 'bytes') : undefined)} note={`${bytes(sumOf(points, 'sent', 'bytesCompressed'))} after compression`} bars format={bytes} points={names} lines={[{ name: 'Data', values: courseOf(h, 'sent', 'bytes') }]} />
                <Trend title="Time for one file" icon={Gauge} value={known.length ? seconds(total(known) / known.length) : '\u2013'} note="Until the destination has it" format={seconds} points={names} lines={[{ name: 'Time', values: pace, color: 'var(--series-2)' }]} />
              </Trends>
              <Card title="What went wrong">
                {!codes.length ? <p className="lh-fine"><CircleCheck size={16} /> No upload failed in this time.</p> : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Problem</th><th>What helps</th><th className="num">Attempts</th><th className="num">Lines lost</th></tr></thead>
                      <tbody>{codes.map((c, i) => { const { name, advice } = codeOf(c.dimensions.status, c.dimensions.error); return <tr key={i}><td><div>{name}</div>{c.dimensions.error && c.dimensions.error !== advice && <div className="small faint cell" title={c.dimensions.error}>{c.dimensions.error}</div>}</td><td className="lh-advice">{advice}</td><td className="num">{num(c.sum.uploads)}</td><td className="num">{outcomeOf(c.dimensions) === 'lost' ? num(c.sum.records) : 0}</td></tr>; })}</tbody>
                    </table>
                  </div>
                )}
              </Card>
              <Remarks>{pointNote(r)} Cloudflare tries a file again for a while. If nothing arrives for 24 hours, it turns the job off, and logs from that time cannot be sent later.{compares(r) ? '' : ' Older figures are not kept, so there is nothing to compare with.'}</Remarks>
            </div>
          );
        }}
      </Async>
    </div>
  );
}

/* ---------- Beside the list ---------- */

function LastDay({ row, zone }: { row: Row; zone?: Zone }) {
  const place = usePlace(zone), { data } = useApi(['logpush-day', place], () => loadDay(place)), day = data?.get(row.id);
  if (!day) return <span className="faint">{data && row.enabled ? 'Nothing sent' : '\u2013'}</span>;
  return day.lost ? <Badge status="failed" label={`${percent(day.sent, day.sent + day.lost)} arrived`} /> : <Badge status="active" label="All arrived" />;
}
export const healthColumns = (zone?: Zone): MoreColumn[] => [{ label: 'Last 24 hours', cell: ({ row }) => <LastDay row={row} zone={zone} />, text: true }];

/** What the account sent since the first of the month, and how much of that is free. */
export function LogpushMonth() {
  const account = useAccount(), query = useApi(['logpush-usage', account.id], () => loadUsage(account.id));
  return (
    <Figures query={query} what="how much was sent this month" needs={ANALYTICS}>
      {(used) => {
        if (!used.own && !used.other) return null;
        const cost = costOf(used);
        return (
          <div className="stack tight">
            <div className="tiles">
              <Allowance label="Sent to R2 and Pipelines" value={used.own} free={FREE.own.bytes} per="a month" plan="Every plan:" format={bytes} />
              <Allowance label="Sent to other places" value={used.other} free={FREE.other.bytes} per="a month" plan="Every plan:" format={bytes} />
            </div>
            <Remarks>Since the first of the month, for all jobs together, before compression.{cost ? ` What is beyond the free amount costs about ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cost)} so far.` : ''} Enterprise contracts have prices of their own.</Remarks>
          </div>
        );
      }}
    </Figures>
  );
}
