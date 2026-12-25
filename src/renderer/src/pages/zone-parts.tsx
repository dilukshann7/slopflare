import type { ReactNode } from 'react';
import type { Resource } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Segmented } from '../ui/kit';
import { ResourceCard } from '../ui/resource';
import { CertificateList } from './certificates';

export interface PartProps {
  zone: Zone;
  part?: string;
  onPart: (part: string) => void;
}

/** A domain tab that is split into parts: custom ones first, then products from data/resources.ts. */
export function Parts({ zone, list, part, onPart, custom = [] }: PartProps & { list: Resource[]; custom?: { id: string; title: string; show: () => ReactNode }[] }) {
  const all = [...custom, ...list];
  const current = all.find((p) => p.id === part) ?? all[0];
  return (
    <>
      {all.length > 1 && <Segmented label="Show" value={current.id} onChange={onPart} options={all.map((p) => [p.id, p.title])} />}
      {'show' in current ? current.show() : ['origin', 'client'].includes(current.id) ? <CertificateList key={current.id} def={current} zone={zone} /> : <ResourceCard key={current.id} def={current} zone={zone} />}
    </>
  );
}
