import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { addDays, addMonths, dayName, firstWeekday, isDay, localNow, monthName, monthShort, nearest, startOfWeek, weekdayShort, weeksOf, within } from '../lib/calendar';
import { enter, placeFor } from '../lib/enter';
import { Button } from './kit';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'min' | 'max' | 'value'> { type: 'date' | 'datetime-local'; value: string; min?: string; max?: string }

/** A field for a day, or a day and a time. It is typed into as in any other app, and has a calendar of its own. */
export function DateInput({ className = '', onKeyDown, ...rest }: Props) {
  const field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const still = !!rest.disabled || !!rest.readOnly;
  return (
    <span className={`date-input ${className}`}>
      <input
        {...rest} ref={field}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (still || !(e.key === 'F4' || (e.key === 'ArrowDown' && e.altKey))) return;
          e.preventDefault();
          setOpen(true);
        }}
      />
      {/* The field says all of this itself, and the label around both would take the name of the button for a part of its own. */}
      <button ref={button} type="button" tabIndex={-1} aria-hidden title="Open the calendar (Alt+Down)" disabled={still} onClick={() => setOpen(!open)}><CalendarDays size={15} /></button>
      {open && createPortal(<Calendar field={field.current!} opener={button.current!} timed={rest.type === 'datetime-local'} value={rest.value} min={rest.min} max={rest.max} label={rest['aria-label'] ?? 'Choose a day'} onClose={() => setOpen(false)} />, placeFor(field.current))}
    </span>
  );
}

const STEPS: Record<string, (day: string, first: number) => string> = {
  ArrowLeft: (d) => addDays(d, -1), ArrowRight: (d) => addDays(d, 1), ArrowUp: (d) => addDays(d, -7), ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1), PageDown: (d) => addMonths(d, 1),
  Home: startOfWeek, End: (d, first) => addDays(startOfWeek(d, first), 6),
};

function Calendar({ field, opener, timed, value, min, max, label, onClose }: { field: HTMLInputElement; opener: HTMLElement; timed: boolean; value: string; min?: string; max?: string; label: string; onClose: () => void }) {
  const now = localNow(), today = now.slice(0, 10), first = firstWeekday(navigator.language);
  const chosen = isDay(value.slice(0, 10)) ? value.slice(0, 10) : undefined;
  /** The day that the arrow keys are on. */
  const [at, setAt] = useState(() => nearest(chosen ?? today, min?.slice(0, 10), max?.slice(0, 10)));
  const [months, setMonths] = useState(false);
  const box = useRef<HTMLDivElement>(null), moved = useRef(true), title = useId();
  const weeks = weeksOf(at, first);

  useLayoutEffect(() => { box.current!.showPopover({ source: opener }); }, []);
  // The focus follows the arrow keys, but it stays on a button that turns the page.
  useEffect(() => {
    if (moved.current) box.current!.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    moved.current = false;
  }, [at, months]);

  const close = () => { box.current?.hidePopover(); field.focus(); };
  const set = (next: string) => enter(field, next && nearest(next, min, max));
  const choose = (day: string) => {
    if (!timed) { set(day); close(); return; }
    set(`${day}T${value.slice(11, 16) || now.slice(11)}`);
    setAt(day);
  };
  const turn = (by: number) => setAt((day) => addMonths(day, by));
  const onKeyDown = (e: KeyboardEvent) => {
    const to = months ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key] : undefined;
    const next = months ? (to === undefined ? undefined : addMonths(at, to)) : STEPS[e.key]?.(at, first);
    if (!next) return;
    e.preventDefault();
    moved.current = true;
    setAt(next);
  };
  const full = (month: string) => within(`${month}-31`, min) && within(`${month}-01`, undefined, max);
  return (
    <div
      ref={box} className="calendar" popover="auto" role="dialog" aria-label={label}
      onToggle={(e) => { if (e.newState === 'closed') onClose(); }}
    >
      <div className="calendar-head">
        <button type="button" className="icon-btn" aria-label={months ? 'Year before' : 'Month before'} onClick={() => turn(months ? -12 : -1)}>{months ? <ChevronsLeft size={16} /> : <ChevronLeft size={16} />}</button>
        <button type="button" className="calendar-title" id={title} aria-live="polite" aria-expanded={months} onClick={() => { moved.current = true; setMonths(!months); }}>{months ? at.slice(0, 4) : monthName(at)}</button>
        <button type="button" className="icon-btn" aria-label={months ? 'Year after' : 'Month after'} onClick={() => turn(months ? 12 : 1)}>{months ? <ChevronsRight size={16} /> : <ChevronRight size={16} />}</button>
      </div>
      {months ? (
        <div className="calendar-months" role="group" aria-labelledby={title} onKeyDown={onKeyDown}>
          {Array.from({ length: 12 }, (_, n) => `${at.slice(0, 5)}${String(n + 1).padStart(2, '0')}`).map((month) => (
            <button key={month} type="button" className="calendar-month" tabIndex={month === at.slice(0, 7) ? 0 : -1} aria-current={month === today.slice(0, 7) ? 'date' : undefined} aria-pressed={month === chosen?.slice(0, 7)} disabled={!full(month)} onClick={() => { moved.current = true; setAt(addMonths(at, Number(month.slice(5)) - Number(at.slice(5, 7)))); setMonths(false); }}>{monthShort(`${month}-01`)}</button>
          ))}
        </div>
      ) : (
        <div className="calendar-days" role="grid" aria-labelledby={title} onKeyDown={onKeyDown}>
          <div role="row">{weeks[0].map((day) => <span key={day} role="columnheader">{weekdayShort(day)}</span>)}</div>
          {weeks.map((week) => (
            <div key={week[0]} role="row">
              {week.map((day) => (
                <button
                  key={day} type="button" className="calendar-day" role="gridcell" tabIndex={day === at ? 0 : -1} aria-label={dayName(day)} aria-selected={day === chosen} aria-current={day === today ? 'date' : undefined}
                  data-other={day.slice(0, 7) !== at.slice(0, 7) || undefined} disabled={!within(day, min, max)} onClick={() => choose(day)}
                >{Number(day.slice(8))}</button>
              ))}
            </div>
          ))}
        </div>
      )}
      {timed && <label className="calendar-time">Time <input type="time" value={value.slice(11, 16)} disabled={!chosen} onChange={(e) => { if (e.target.value) set(`${chosen}T${e.target.value}`); }} /></label>}
      <div className="calendar-foot">
        <Button disabled={!within(today, min, max)} onClick={() => { if (timed) { set(now); setAt(today); } else choose(today); }}>{timed ? 'Now' : 'Today'}</Button>
        <Button disabled={!value} onClick={() => { set(''); close(); }}>Clear</Button>
        {timed && <Button kind="primary" onClick={close}>Done</Button>}
      </div>
    </div>
  );
}
