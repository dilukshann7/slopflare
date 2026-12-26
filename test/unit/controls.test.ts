import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addDays, addMonths, firstWeekday, isDay, localNow, nearest, startOfWeek, weekday, weeksOf, within } from '../../src/renderer/src/lib/calendar';
import { hintPlace } from '../../src/renderer/src/lib/hint-place';
import { matching } from '../../src/renderer/src/lib/suggest';

describe('the calendar', () => {
  it('knows which days there are', () => {
    expect(['2026-12-27', '2028-02-29'].map(isDay)).toEqual([true, true]);
    expect(['', '2026-02-29', '2026-13-01', '2026-1-1', '2026-12-27T10:00', '20261227'].map(isDay)).toEqual(Array(6).fill(false));
  });
  it('goes over the ends of months and years, and over a change of the clock', () => {
    expect([addDays('2026-12-31', 1), addDays('2027-01-01', -1), addDays('2028-02-28', 1), addDays('2026-03-28', 2), addDays('2026-10-24', 7)]).toEqual(['2027-01-01', '2026-12-31', '2028-02-29', '2026-03-30', '2026-10-31']);
  });
  it('stays in a shorter month', () => {
    expect([addMonths('2026-01-31', 1), addMonths('2028-01-31', 1), addMonths('2026-03-31', -1), addMonths('2026-12-15', 1), addMonths('2026-01-15', -1), addMonths('2028-02-29', 12)]).toEqual(['2026-02-28', '2028-02-29', '2026-02-28', '2027-01-15', '2025-12-15', '2029-02-28']);
  });
  it.each([0, 1, 6])('shows every day of a month in six weeks that begin with day %i', (first) => {
    for (const month of ['2026-02', '2026-08', '2026-11', '2027-05']) {
      const weeks = weeksOf(`${month}-17`, first), days = weeks.flat();
      expect(weeks.map((w) => w.length)).toEqual(Array(6).fill(7));
      expect(weeks.every((w) => weekday(w[0]) === first)).toBe(true);
      expect(days).toEqual(days.map((_, n) => addDays(days[0], n)));
      const last = Number(addDays(addMonths(`${month}-01`, 1), -1).slice(8));
      expect(days.filter((d) => d.startsWith(month))).toHaveLength(last);
    }
  });
  it('begins the week as people do where they live', () => {
    expect([firstWeekday('en-US'), firstWeekday('de-DE'), firstWeekday('not a language')]).toEqual([0, 1, 1]);
    expect([startOfWeek('2026-12-27', 0), startOfWeek('2026-12-27', 1)]).toEqual(['2026-12-27', '2026-12-21']);
  });
  it('keeps to the limits of the field, with or without a time', () => {
    expect([within('2026-12-20', '2026-12-20T12:59', '2026-12-27T12:59'), within('2026-12-27', '2026-12-20', '2026-12-27'), within('2026-12-28', undefined, '2026-12-27'), within('2026-12-19', '2026-12-20')]).toEqual([true, true, false, false]);
    expect([nearest('2026-12-20T09:00', '2026-12-20T12:59'), nearest('2026-12-28', undefined, '2026-12-27'), nearest('2026-12-22', '2026-12-20', '2026-12-27')]).toEqual(['2026-12-20T12:59', '2026-12-27', '2026-12-22']);
  });
  it('reads the clock of this computer', () => expect(localNow(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05T07:03'));
});

describe('suggestions', () => {
  it('start with what begins like the text', () => {
    expect(matching(['add_nodejs_compat', 'nodejs_als', 'streams', 'nodejs_zlib'], ' Node ')).toEqual(['nodejs_als', 'nodejs_zlib', 'add_nodejs_compat']);
    expect(matching([['de', 'German'], ['nl', 'Dutch'], ['da', 'Danish']], 'd')).toEqual([['de', 'German'], ['da', 'Danish'], ['nl', 'Dutch']]);
    expect(matching(['b', 'a'], '')).toEqual(['b', 'a']);
  });
});

describe('a hint', () => {
  const view = { width: 1000, height: 700 }, size = { width: 100, height: 30 };
  const at = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });
  it('stands below the middle of a button', () => expect(hintPlace(at(400, 300, 40, 30), size, view, { x: 405, y: 302 })).toEqual({ left: 370, top: 338 }));
  it('stands above it at the end of the window', () => expect(hintPlace(at(400, 660, 40, 30), size, view)).toEqual({ left: 370, top: 622 }));
  it('stays inside of the window', () => {
    expect(hintPlace(at(0, 0, 20, 20), size, view).left).toBe(8);
    expect(hintPlace(at(980, 0, 20, 20), size, view).left).toBe(892);
    expect(hintPlace(at(0, 0, 1000, 700), { width: 300, height: 690 }, view)).toEqual({ left: 350, top: 8 });
  });
  it('stands at the mouse on something large', () => expect(hintPlace(at(0, 100, 900, 400), size, view, { x: 600, y: 200 })).toEqual({ left: 550, top: 220 }));
});

it('no page uses a control that the browser draws in its own way', () => {
  const src = join(import.meta.dirname, '../../src/renderer/src');
  const native = /<datalist|<input\b[^>]*type="(?:date|datetime-local|time|month|week|color|file)"|<(?:progress|meter)\b|<(?:audio|video)\b[^>]*\bcontrols\b|(?<![\w.])(?:window\.)?(?:alert|confirm|prompt)\(/;
  const own = new Set(['ui/date-input.tsx', 'ui/file-input.tsx']);
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' }).map((path) => path.replaceAll('\\', '/')).filter((path) => path.endsWith('.tsx') && !own.has(path))
    .flatMap((path) => readFileSync(join(src, path), 'utf8').split('\n').filter((line) => native.test(line)).map((line) => `${path}: ${line.trim().slice(0, 120)}`));
  expect(found).toEqual([]);
});

it('a page changes the height of a list only with --high, because the line of its text has the same height', () => {
  const src = join(import.meta.dirname, '../../src/renderer/src');
  const rules = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.css')).flatMap((path) => [...readFileSync(join(src, path), 'utf8').matchAll(/^\s*([^{}\n]*\bselect[^{}\n]*) \{([^{}\n]*)\}/gm)]);
  expect(rules.length).toBeGreaterThan(20);
  const lists = rules.filter(([, names]) => !/user-select|::|\binput\b/.test(names));
  expect(lists.filter(([, , style]) => /(?<!-)\b(?:min-|max-)?height: (?!var\(--high)|padding-(?:block|top|bottom)/.test(style)).map(([, names]) => names)).toEqual([]);
});
