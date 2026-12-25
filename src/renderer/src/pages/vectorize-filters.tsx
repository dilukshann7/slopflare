import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { call, useAction } from '../lib/api';
import { num } from '../lib/format';
import { exampleFor, FILTER_TYPES, filterNameProblem, MOST_FILTERS, type FilterField } from '../lib/vectorize';
import { ask, Async, Button, Card, Empty, Field, IconButton } from '../ui/kit';
import { SaveDialog } from './gateway-parts';
import { NEEDS, useFilters, useIndex, useInfo, type VectorTabProps } from './vectorize-data';

/** Fields by which searches can leave something out. Cloudflare calls them metadata indexes. */
export function VectorFilters({ index: i }: VectorTabProps) {
  const { path, key } = useIndex(i.name), query = useFilters(i.name), info = useInfo(i.name), stored = info.data?.vectorCount ?? 0;
  const [adding, setAdding] = useState(false), list = query.data ?? [];
  const add = useAction((field: FilterField) => call({ method: 'POST', path: `${path}/metadata_index/create`, body: { propertyName: field.propertyName, indexType: field.indexType } }), { success: (f) => `Searches can soon filter by ${f.propertyName}`, refresh: [[...key, 'filters']], needs: NEEDS, inline: true });
  const remove = useAction((name: string) => call({ method: 'POST', path: `${path}/metadata_index/delete`, body: { propertyName: name } }), { success: (name) => `The filter for ${name} is deleted`, refresh: [[...key, 'filters']], needs: NEEDS });
  const drop = async (name: string) => {
    if (await ask({ title: `Delete the filter for ${name}?`, body: `Searches that filter by ${name} find nothing any more. The vectors keep the field. If you add the filter again, all vectors have to be put in again to be covered.`, action: 'Delete filter' })) remove.mutate(name);
  };
  const button = <Button kind="primary" disabled={list.length >= MOST_FILTERS} title={list.length >= MOST_FILTERS ? `An index can have ${MOST_FILTERS} filters` : undefined} onClick={() => setAdding(true)}><Plus size={14} /> Add filter</Button>;
  return (
    <div className="stack">
      <Card title={<><h2>Filters</h2>{list.length > 0 && <span className="count">{list.length} of {MOST_FILTERS}</span>}</>} actions={list.length > 0 && button}>
        <Async query={query} needs={NEEDS} rows={4}>
          {(fields) => !fields.length ? <Empty title="No filters yet" action={button}>With a filter, a search looks only at some vectors, such as those of one category. The field stands in the metadata of a vector.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Field</th><th>Holds</th><th>Example</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {fields.map((f) => (
                    <tr key={f.propertyName}>
                      <td className="mono">{f.propertyName}</td>
                      <td>{FILTER_TYPES.find(([id]) => id === f.indexType)?.[1] ?? f.indexType}</td>
                      <td className="mono">{exampleFor(f)}</td>
                      <td className="end"><IconButton label={`Delete the filter for ${f.propertyName}`} danger disabled={remove.isPending} onClick={() => drop(f.propertyName)}><Trash2 size={15} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      <p className="small muted">A filter covers only vectors that are put in after it was added. Texts are compared by their first 64 bytes.</p>
      {adding && <Add fields={list} stored={stored} onSave={(field) => add.mutateAsync(field)} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Add({ fields, stored, onSave, onClose }: { fields: FilterField[]; stored: number; onSave: (field: FilterField) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(''), [type, setType] = useState<FilterField['indexType']>('string');
  const save = async () => {
    const wrong = filterNameProblem(name.trim(), fields);
    if (wrong) throw new Error(wrong);
    await onSave({ propertyName: name.trim(), indexType: type });
  };
  return (
    <SaveDialog title="Add filter" action="Add filter" needs={NEEDS} onSave={save} onClose={onClose}>
      <div className="cols">
        <Field label="Field in the metadata" hint="For a nested one: shop.category"><input value={name} spellCheck={false} placeholder="category" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Holds"><select value={type} onChange={(e) => setType(e.target.value as FilterField['indexType'])}>{FILTER_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      </div>
      {stored > 0 && <p className="note-box gw-note"><span>The {num(stored)} vectors that are stored now are not covered, until an app puts them in again.</span></p>}
    </SaveDialog>
  );
}
