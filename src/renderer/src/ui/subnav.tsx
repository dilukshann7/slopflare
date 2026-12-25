import { ChevronDown } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { inOneRow } from '../lib/fit';
import { go } from '../lib/route';
import { groupOf } from '../nav';
import './quick.css';

/** The products of the current area. They stay while an item is open, so that nothing jumps, and the next product is one click away. */
export function SubNav({ page }: { page: string }) {
  const group = groupOf(page);
  return group.items.length < 2 ? null : <Row key={group.id} group={group} page={page} />;
}

/** It is one row high in every area and at every width. What finds no place is in a menu. */
function Row({ group, page }: { group: ReturnType<typeof groupOf>; page: string }) {
  const row = useRef<HTMLElement>(null), menu = useRef<HTMLDivElement>(null);
  const chosen = group.items.findIndex((i) => i.id === page);
  const [shown, setShown] = useState(() => new Set(group.items.map((_, i) => i)));
  useLayoutEffect(() => {
    const nav = row.current!;
    const measure = () => {
      const style = getComputedStyle(nav), buttons = [...nav.children] as HTMLElement[], more = buttons.pop()!;
      const next = inOneRow(buttons.map((b) => b.offsetWidth), nav.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), more.offsetWidth, chosen, parseFloat(style.columnGap));
      setShown((old) => (old.size === next.size && [...next].every((i) => old.has(i)) ? old : next));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(nav);
    void document.fonts.ready.then(measure);
    return () => watcher.disconnect();
  }, [chosen]);
  const over = group.items.filter((_, i) => !shown.has(i));
  return (
    <div className="subnav-bar">
      <nav ref={row} className="subnav" aria-label={group.label}>
        {group.items.map(({ id, label, icon: Icon }, i) => (
          <button key={id} type="button" className={`tab ${shown.has(i) ? '' : 'over'}`} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
            <Icon size={15} /> {label}
          </button>
        ))}
        <button type="button" className={`tab more ${over.length ? '' : 'over'}`} popoverTarget="more-menu" aria-label={`More in ${group.label}`}>More <ChevronDown size={14} /></button>
      </nav>
      {over.length > 0 && createPortal(
        <div ref={menu} id="more-menu" className="quick-menu more-menu" popover="auto" role="group" aria-label={`More in ${group.label}`}>
          <div className="quick-list">
            {over.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" className="quick" onClick={() => { menu.current?.hidePopover(); go(id); }}><span className="chip-icon"><Icon size={14} /></span><b>{label}</b></button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
