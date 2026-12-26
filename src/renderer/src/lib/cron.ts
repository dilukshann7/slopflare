/** Cron triggers as Cloudflare reads them: five fields in UTC, weekdays from 1 (Sunday) to 7, and L, W and # as in Quartz. */

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY = 86_400_000;

const number = (text: string, names: string[]) => { const at = names.indexOf(text.toUpperCase()); return at >= 0 ? at + 1 : /^\d+$/.test(text) ? Number(text) : NaN; };

/** The values of one field, or null if it is not written correctly. A range may go over the end, such as 22-2. */
function values(field: string, min: number, max: number, names: string[] = []): Set<number> | null {
  const found = new Set<number>(), size = max - min + 1;
  for (const part of field.split(',')) {
    const [range, every, more] = part.split('/'), step = every === undefined ? 1 : Number(every);
    const [a, b, rest] = range.split('-'), from = range === '*' ? min : number(a, names), to = range === '*' ? max : b !== undefined ? number(b, names) : every !== undefined ? max : from;
    if (more !== undefined || rest !== undefined || !Number.isInteger(step) || step < 1 || !(from >= min && from <= max && to >= min && to <= max)) return null;
    for (let n = from; n <= (from <= to ? to : to + size); n += step) found.add(min + ((n - min) % size));
  }
  return found;
}
const overEnd = (field: string, names: string[] = []) => field.split(',').some((part) => { const [from, to] = part.split('/')[0].split('-').map((x) => number(x, names)); return from > to; });

type Match = (date: Date) => boolean;
const lastDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
/** The working day that is closest to a day, without leaving its month. */
function working(date: Date, day: number): number {
  const last = lastDay(date), weekday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), day)).getUTCDay();
  return weekday === 6 ? (day > 1 ? day - 1 : day + 2) : weekday === 0 ? (day < last ? day + 1 : day - 2) : day;
}

function ofMonth(field: string): Match | null {
  if (/^L$/i.test(field)) return (d) => d.getUTCDate() === lastDay(d);
  if (/^LW$/i.test(field)) return (d) => d.getUTCDate() === working(d, lastDay(d));
  const before = /^L-(\d+)(W?)$/i.exec(field), days = Number(before?.[1]);
  if (before) return days >= 1 && days <= 30 ? (d) => { const day = lastDay(d) - days; return day >= 1 && d.getUTCDate() === (before[2] ? working(d, day) : day); } : null;
  const near = /^(\d+)W$/i.exec(field);
  if (near) return +near[1] >= 1 && +near[1] <= 31 ? (d) => +near[1] <= lastDay(d) && d.getUTCDate() === working(d, +near[1]) : null;
  const all = values(field, 1, 31);
  return all && ((d) => all.has(d.getUTCDate()));
}

function ofWeek(field: string): Match | null {
  // Alone, L is the last day of the week.
  if (/^L$/i.test(field)) return (d) => d.getUTCDay() === 6;
  const last = /^(\w+?)L$/i.exec(field), nth = /^(\w+)#([1-5])$/.exec(field), day = number((last ?? nth)?.[1] ?? '', DAYS);
  if (last || nth) return day >= 1 && day <= 7 ? (d) => d.getUTCDay() + 1 === day && (last ? d.getUTCDate() + 7 > lastDay(d) : Math.ceil(d.getUTCDate() / 7) === +nth![2]) : null;
  const days = values(field, 1, 7, DAYS);
  return days && ((d) => days.has(d.getUTCDay() + 1));
}

/** What is wrong with an expression, or null. */
export function cronProblem(cron: string): string | null {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return 'A cron expression has five parts: minute, hour, day of the month, month and weekday.';
  const [minute, hour, day, month, weekday] = parts;
  if (!values(minute, 0, 59)) return `“${minute}” is not a minute from 0 to 59.`;
  if (!values(hour, 0, 23)) return `“${hour}” is not an hour from 0 to 23.`;
  if (!ofMonth(day)) return `“${day}” is not a day from 1 to 31.`;
  if (!values(month, 1, 12, MONTHS)) return `“${month}” is not a month from 1 to 12, or from JAN to DEC.`;
  return ofWeek(weekday) ? null : `“${weekday}” is not a weekday from 1 (Sunday) to 7, or from SUN to SAT.`;
}

/** The next times at which a trigger runs. Empty if the expression is wrong, or if Cloudflare does not explain it: two things about the day, or a range that goes over the end. */
export function nextRuns(cron: string, count = 1, now = Date.now()): number[] {
  if (cronProblem(cron)) return [];
  const [minute, hour, day, month, weekday] = cron.trim().split(/\s+/);
  if ((day !== '*' && weekday !== '*') || [minute, hour, day].some((f) => overEnd(f)) || overEnd(month, MONTHS) || overEnd(weekday, DAYS)) return [];
  const minutes = [...values(minute, 0, 59)!].sort((a, b) => a - b), hours = [...values(hour, 0, 23)!].sort((a, b) => a - b), months = values(month, 1, 12, MONTHS)!, inMonth = ofMonth(day)!, inWeek = ofWeek(weekday)!;
  const found: number[] = [];
  // 29 February can be eight years away.
  for (let t = Math.floor(now / DAY) * DAY, days = 0; days < 3000 && found.length < count; t += DAY, days++) {
    const date = new Date(t);
    if (!months.has(date.getUTCMonth() + 1) || !inMonth(date) || !inWeek(date)) continue;
    for (const h of hours) for (const m of minutes) { const at = t + (h * 60 + m) * 60_000; if (at > now && found.length < count) found.push(at); }
  }
  return found;
}
