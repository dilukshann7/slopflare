import type { ReactNode } from 'react';
import type { Resource } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Segmented } from '../ui/kit';
import { ZoneList } from './zone-items';

export interface PartProps {
  zone: Zone;
  part?: string;
  onPart: (part: string) => void;
}

/** A domain tab that is split into parts: custom ones first, then products from data/resources.ts. */
export function Parts({ zone, list, part, onPart, counts, custom = [] }: PartProps & { list: Resource[]; /** How many entries a part has, beside its name. */ counts?: Record<string, number>; custom?: { id: string; title: string; show: () => ReactNode }[] }) {
  const all = [...custom, ...list];
  const current = all.find((p) => p.id === part) ?? all[0];
  return (
    <>
      {all.length > 1 && <Segmented label="Show" value={current.id} onChange={onPart} options={all.map((p) => [p.id, p.title, counts?.[p.id]])} />}
      {'show' in current ? current.show() : <ZoneList key={current.id} def={current} zone={zone} />}
    </>
  );
}
