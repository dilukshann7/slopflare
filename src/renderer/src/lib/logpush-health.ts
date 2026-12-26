/** Whether Logpush delivers, how much it sends, and how much of that is free. */
import { compares } from './data-metrics';
import { percent } from './format';
import { askAbout, askAccount, type Place } from './questions';
import { average, course, rangeOf, type Range, type RangeId } from './ranges';

/** `final` is 0 for an attempt that is tried again, and 1 for the last one of a file. */
interface Kind { success: number; final: number }
interface Sums { records: number; bytes: number; bytesCompressed: number; uploads: number }
type By<D> = { sum: Sums; dimensions: D };
export type Health = {
  points: (By<Kind & { time: string }> & { avg: { uploadDuration: number } })[];
  before: By<Kind>[];
  codes: By<Kind & { status: number; error: string }>[];
};
const SET = 'logpushHealthAdaptiveGroups', SUMS = 'sum { records bytes bytesCompressed uploads }';
export async function loadHealth(place: Place, job: number, id: RangeId): Promise<Health & { range: Range }> {
  const range = rangeOf(id), now = 'datetime_geq: $since, datetime_leq: $until, jobId: $job', { field } = range;
  const found = await askAbout<Health>(place, 'LogpushHealth', {
    points: `${SET}(limit: 5000, filter: { ${now} }, orderBy: [${field}_ASC]) { ${SUMS} avg { uploadDuration } dimensions { time: ${field} success final } }`,
    before: compares(range) && `${SET}(limit: 10, filter: { datetime_geq: $before, datetime_lt: $since, jobId: $job }) { ${SUMS} dimensions { success final } }`,
    codes: `${SET}(limit: 100, filter: { ${now}, success: 0 }, orderBy: [sum_uploads_DESC]) { ${SUMS} dimensions { status error success final } }`,
  }, { ...range, job }, { job: 'uint64!' });
  return { ...found, range };
}

export type Outcome = 'sent' | 'lost' | 'retried';
export const outcomeOf = ({ success, final }: Kind): Outcome => (success ? 'sent' : final ? 'lost' : 'retried');
export const sumOf = (list: By<Kind>[], outcome: Outcome, what: keyof Sums) => list.reduce((n, g) => (outcomeOf(g.dimensions) === outcome ? n + g.sum[what] : n), 0);
export const courseOf = ({ range, points }: Health & { range: Range }, outcome: Outcome, what: keyof Sums) => course(range, points.filter((p) => outcomeOf(p.dimensions) === outcome), (p) => p.dimensions.time, (p) => p.sum[what], 'sum');
/** Seconds for an upload that worked, over time and on average. */
export function paceOf({ range, points }: Health & { range: Range }): { course: (number | null)[]; all: number | null } {
  const good = points.filter((p) => p.dimensions.success), files = good.reduce((n, p) => n + p.sum.uploads, 0);
  return { course: average(range, good, (p) => p.dimensions.time, (p) => p.avg.uploadDuration, (p) => p.sum.uploads), all: files ? good.reduce((n, p) => n + p.avg.uploadDuration * p.sum.uploads, 0) / files : null };
}

/** Codes that Cloudflare makes when the destination gives none, from its page about the health of Logpush. */
const CODES: Record<number, [name: string, advice: string]> = {
  1101: ['Could not connect', 'The destination refused the connection or closed it. Check that it runs and lets Cloudflare in.'],
  1102: ['No connection in time', 'Nothing answered within 5 seconds. Often a firewall is in the way.'],
  1103: ['Problem at Cloudflare', 'If this comes again and again, ask the support of Cloudflare.'],
  1104: ['Settings are wrong', 'Check the address and the key of the destination.'],
  1105: ['Address not found', 'The hostname of the destination does not exist in DNS.'],
  1106: ['Took too long', 'The destination has to take a file within 2 minutes, without a pause of 10 seconds. Smaller files help.'],
  1107: ['Request broke off', 'The destination closed the connection in the middle.'],
  1108: ['Upload broke off', 'The connection was lost while the file was on its way.'],
  1201: ['Given up', 'The logs waited too long for a destination that does not take them, so Cloudflare dropped them.'],
};
export function codeOf(status: number, error = ''): { name: string; advice: string } {
  if (CODES[status]) return { name: CODES[status][0], advice: CODES[status][1] };
  if (status === 401 || status === 403) return { name: `${status} Not allowed`, advice: 'The key of the destination no longer works, or may not write there.' };
  if (status === 404) return { name: '404 Not found', advice: 'The bucket or the address does not exist any more.' };
  if (status === 413) return { name: '413 Too large', advice: 'The destination does not take files of this size. Make them smaller in the settings of the job.' };
  if (status === 429) return { name: '429 Too many files', advice: 'The destination wants fewer files. Make them larger, or send less.' };
  if (status >= 500) return { name: `${status} Error at the destination`, advice: 'The destination has a problem. Cloudflare tries again for a while.' };
  return { name: status ? `Status ${status}` : 'Unknown problem', advice: error };
}

/* ---------- All jobs ---------- */

export interface Day { sent: number; lost: number; retried: number }
/** Files of the last 24 hours, by job. */
export async function loadDay(place: Place): Promise<Map<number, Day>> {
  const { since, until } = rangeOf('24h');
  const { jobs } = await askAbout<{ jobs: By<Kind & { jobId: number }>[] }>(place, 'LogpushDay', { jobs: `${SET}(limit: 1000, filter: { datetime_geq: $since, datetime_leq: $until }) { ${SUMS} dimensions { jobId success final } }` }, { since, until });
  const out = new Map<number, Day>();
  for (const g of jobs) { const id = Number(g.dimensions.jobId), day = out.get(id) ?? { sent: 0, lost: 0, retried: 0 }; day[outcomeOf(g.dimensions)] += g.sum.uploads; out.set(id, day); }
  return out;
}

/** The share of the files that arrived. It is never 100% as long as one is missing. */
export function arrived(sent: number, lost: number): string {
  const share = percent(sent, sent + lost);
  return lost && share === '100%' ? '>99.9%' : share;
}
/** What the list says about a day. Cloudflare repeats an upload for a long time before it gives up, so nothing may have arrived although nothing is lost yet. */
export function dayState({ sent, lost, retried }: Day): { status: string; label: string } {
  if (lost) return { status: 'failed', label: `${arrived(sent, lost)} arrived` };
  if (retried) return { status: 'warning', label: sent ? 'Some retried' : 'Still trying' };
  return { status: 'active', label: 'All arrived' };
}

/** Free in each month and what a gigabyte costs after that, from Cloudflare's page about the prices of Logpush. Enterprise contracts have their own. */
export const FREE = { own: { bytes: 25e9, price: 0.03 }, other: { bytes: 25e9, price: 0.1 } };
export interface Usage { own: number; other: number }
export async function loadUsage(account: string, now = Date.now()): Promise<Usage> {
  const lastDay = new Date(now).toISOString().slice(0, 10), firstDay = `${lastDay.slice(0, 8)}01`, part = (set: string) => `${set}(limit: 1, filter: { date_geq: $firstDay, date_leq: $lastDay }) { sum { billableBytes } }`;
  type Sum = { sum: { billableBytes: number } };
  const { own, other } = await askAccount<{ own: Sum[]; other: Sum[] }>(account, 'LogpushUsage', { own: part('logpushInternalUsageAdaptiveGroups'), other: part('logpushExternalUsageAdaptiveGroups') }, { firstDay, lastDay });
  return { own: own[0]?.sum.billableBytes ?? 0, other: other[0]?.sum.billableBytes ?? 0 };
}
export const costOf = (u: Usage) => (['own', 'other'] as const).reduce((n, k) => n + (Math.max(0, u[k] - FREE[k].bytes) / 1e9) * FREE[k].price, 0);
