import { Pin as PinIcon } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { viewOf } from '../lib/motion';
import { aboutPin, placeOf, usePins, useVisited, type Pin } from '../lib/pins';
import { go } from '../lib/route';
import { openPin } from '../lib/wanted';
import { itemOf } from '../nav';
import { Button } from './kit';
import './quick.css';

/** What a pin looks like in a menu. `now` is what is known about it at the moment. */
export function PinText({ pin, name = pin.name, children }: { pin: Pin; name?: string; children?: ReactNode }) {
  const Icon = itemOf(pin.to[0])?.icon ?? PinIcon;
  return <><span className="chip-icon"><Icon size={14} /></span><span className="grow"><b className="truncate" title={name}>{name}</b><small className="truncate">{children ?? aboutPin(pin)}</small></span></>;
}

/** Pages that were open last and are not pinned. A page is not listed on itself. */
export function useRecent(account: string, route?: string[]) {
  const visits = useVisited(account), [pins] = usePins(account);
  const known = new Set(pins.map(placeOf));
  return visits.filter((p) => !known.has(placeOf(p)) && (!route || viewOf(p.to) !== viewOf(route)));
}

/** In the bar at the top, so that what somebody needs often is two clicks away from everywhere. */
export function QuickAccess({ account, route }: { account: string; route: string[] }) {
  const menu = useRef<HTMLDivElement>(null);
  const [pins] = usePins(account);
  const recent = useRecent(account, route);
  const open = (pin: Pick<Pin, 'to' | 'row'>) => {
    menu.current?.hidePopover();
    openPin(pin);
  };
  const here = route.map(encodeURIComponent).join('/');
  const list = (title: string, entries: Pin[]) => entries.length > 0 && (
    <section aria-label={title}>
      <h3>{title}</h3>
      {entries.map((pin) => <button key={placeOf(pin)} type="button" className="quick" aria-current={placeOf(pin) === here ? 'true' : undefined} onClick={() => open(pin)}><PinText pin={pin} /></button>)}
    </section>
  );
  return (
    <>
      <button type="button" className="icon-btn quick-btn" popoverTarget="quick-menu" aria-label="Quick access" title="Quick access"><PinIcon size={15} /></button>
      {createPortal(
        <div ref={menu} id="quick-menu" className="quick-menu" popover="auto" role="group" aria-label="Quick access">
          <div className="quick-list">
            {pins.length ? list('Pinned', pins) : <p className="quick-none">Nothing is pinned yet. Use the pin beside the name of a page, or in a row of a list.</p>}
            {list('Opened last', recent.slice(0, 6))}
          </div>
          {pins.length > 1 && <div className="quick-foot"><Button onClick={() => { menu.current?.hidePopover(); go('home'); }}>Change the order on the Overview</Button></div>}
        </div>,
        document.body,
      )}
    </>
  );
}
