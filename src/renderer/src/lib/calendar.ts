/** Days as fields hold them, such as 2026-12-27. They have no time zone, so they are counted in UTC. */
export type Day = string;

const DAY = 86_400_000;
const timeOf = (day: Day) => Date.parse(`${day}T00:00:00Z`);
const dayAt = (time: number): Day => new Date(time).toISOString().slice(0, 10);
const two = (n: number) => String(n).padStart(2, '0');

export const isDay = (text: string): text is Day => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(timeOf(text)) && dayAt(timeOf(text)) === text;
export const addDays = (day: Day, days: number): Day => dayAt(timeOf(day) + days * DAY);
/** The same day of another month, or its last one if it is shorter. */
export function addMonths(day: Day, months: number): Day {
  const [year, month, date] = day.split('-').map(Number), last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return dayAt(Date.UTC(year, month - 1 + months, Math.min(date, last)));
}
/** 0 is Sunday. */
export const weekday = (day: Day) => new Date(timeOf(day)).getUTCDay();
export const startOfWeek = (day: Day, first: number): Day => addDays(day, -((weekday(day) - first + 7) % 7));

/** Six weeks, so that the calendar has the same height for every month. */
export function weeksOf(day: Day, first: number): Day[][] {
  const start = startOfWeek(`${day.slice(0, 7)}-01`, first);
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, n) => addDays(start, week * 7 + n)));
}

/** The first day of the week where the person lives. 0 is Sunday. */
export function firstWeekday(language: string): number {
  try {
    const place = new Intl.Locale(language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
    return (place.getWeekInfo?.().firstDay ?? 1) % 7;
  } catch { return 1; }
}

/** Limits can hold a time as well. */
export const within = (day: Day, min?: string, max?: string) => (!min || day >= min.slice(0, 10)) && (!max || day <= max.slice(0, 10));
export const nearest = (value: string, min?: string, max?: string) => (min && value < min ? min : max && value > max ? max : value);

/** On the clock of this computer, with minutes. */
export const localNow = (now = new Date()) => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T${two(now.getHours())}:${two(now.getMinutes())}`;

const said = (options: Intl.DateTimeFormatOptions, language?: string) => { const format = new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' }); return (day: Day) => format.format(timeOf(day)); };
export const monthName = said({ month: 'long', year: 'numeric' });
export const monthShort = said({ month: 'short' });
export const dayName = said({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const weekdayShort = said({ weekday: 'short' });
