import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { enter, placeFor } from '../lib/enter';
import { aboutOf, matching, MOST, valueOf, type Suggestion } from '../lib/suggest';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'list' | 'value'> { value: string; options: Suggestion[] }

/** A field for any text, with a list of what fits. */
export function SuggestInput({ options, value, onKeyDown, onBlur, onClick, onInput, ...rest }: Props) {
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), id = useId();
  const [open, setOpen] = useState(false), [at, setAt] = useState(-1);
  /** Opened with a click, the list shows everything and not only what is there already. */
  const [typed, setTyped] = useState(false);
  const all = open ? matching(options, typed ? value : '') : [], shown = all.slice(0, MOST);
  // There is nothing left to suggest if the only thing that fits is what stands there.
  const visible = shown.length > 0 && !(typed && shown.length === 1 && valueOf(shown[0]) === value);
  const show = (byTyping: boolean) => { setTyped(byTyping); setAt(-1); setOpen(true); };
  const pick = (s: Suggestion) => { setOpen(false); enter(field.current!, valueOf(s)); };

  useLayoutEffect(() => { if (visible) list.current!.showPopover({ source: field.current! }); }, [visible]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  return (
    <>
      <input
        {...rest} ref={field} value={value} autoComplete="off"
        // Without anything to suggest, this is a field like any other.
        {...(options.length > 0 && { role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': visible, 'aria-controls': visible ? id : undefined, 'aria-activedescendant': visible && at >= 0 ? `${id}-${at}` : undefined })}
        onClick={(e) => { onClick?.(e); if (!open && !rest.readOnly) show(false); }}
        // What a choice from the list writes is no typing.
        onInput={(e) => { onInput?.(e); if (e.nativeEvent instanceof InputEvent) show(true); }}
        onBlur={(e) => { setOpen(false); onBlur?.(e); }}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (step && !e.altKey) {
            e.preventDefault();
            if (visible) setAt((n) => (n + step + shown.length + (n < 0 && step < 0 ? 1 : 0)) % shown.length); else show(false);
            return;
          }
          if (visible && e.key === 'Enter' && at >= 0) { e.preventDefault(); pick(shown[at]); return; }
          // Only the list closes, and not the window around it.
          if (visible && e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
          onKeyDown?.(e);
        }}
      />
      {visible && createPortal(
        <div ref={list} id={id} className="choices" popover="auto" role="listbox" onToggle={(e) => { if (e.newState === 'closed') setOpen(false); }} onPointerDown={(e) => e.preventDefault()}>
          {shown.map((s, n) => <div key={valueOf(s)} id={`${id}-${n}`} className="choice" role="option" aria-selected={n === at} data-chosen={valueOf(s) === value || undefined} onPointerMove={() => { if (n !== at) setAt(n); }} onClick={() => pick(s)}><span>{valueOf(s)}</span>{aboutOf(s) && <small>{aboutOf(s)}</small>}</div>)}
          {all.length > shown.length && <p>{all.length - shown.length} more. Type to find them.</p>}
        </div>,
        placeFor(field.current),
      )}
    </>
  );
}
