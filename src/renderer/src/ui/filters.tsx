import { ListFilter, Plus, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { FILTER_OPS, IS_OR_NOT, withFilter, type Filter, type FilterField, type FilterOp } from '../lib/filters';
import { Button, Dialog, Field, FormError } from './kit';
import './filters.css';

/** Filters in a row. All of them have to match. */
export function Filters({ fields, value, onChange }: { fields: FilterField[]; value: Filter[]; onChange: (filters: Filter[]) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="filters" role="group" aria-label="Filters">
      {value.map((f) => {
        const field = fields.find((x) => x.id === f.field);
        const name = `${field?.label ?? f.field} ${FILTER_OPS[f.op]} ${field?.options?.find(([id]) => id === f.value)?.[1] ?? f.value}`;
        return <button key={`${f.field} ${f.op} ${f.value}`} type="button" className="filter" aria-label={`Remove the filter: ${name}`} title={name} onClick={() => onChange(value.filter((x) => x !== f))}><span>{name}</span><X size={13} /></button>;
      })}
      <Button onClick={() => setAdding(true)}>{value.length ? <Plus size={14} /> : <ListFilter size={14} />} Add filter</Button>
      {value.length > 1 && <Button onClick={() => onChange([])}>Clear all</Button>}
      {adding && <AddFilter fields={fields} onClose={() => setAdding(false)} onAdd={(filter) => { onChange(withFilter(value, filter)); setAdding(false); }} />}
    </div>
  );
}

/** Asked for after the typing stops. Nobody has to choose one, so an error is no reason for a message. */
function useSuggestions(field: FilterField, text: string) {
  const [found, setFound] = useState<{ of: string; values: string[] }>({ of: '', values: [] });
  useEffect(() => {
    if (!field.suggest) return;
    let left = false;
    const timer = setTimeout(() => field.suggest!(text.trim()).then((values) => { if (!left) setFound({ of: field.id, values }); }, () => {}), text ? 400 : 0);
    return () => { left = true; clearTimeout(timer); };
  }, [field.id, text]);
  return found.of === field.id ? found.values : [];
}

function AddFilter({ fields, onAdd, onClose }: { fields: FilterField[]; onAdd: (filter: Filter) => void; onClose: () => void }) {
  const [id, setId] = useState(fields[0].id);
  const field = fields.find((f) => f.id === id)!, ops = field.ops ?? IS_OR_NOT;
  const [op, setOp] = useState(ops[0]);
  const [text, setText] = useState(field.options?.[0]?.[0] ?? '');
  const [tried, setTried] = useState(0);
  const listId = useId(), known = useSuggestions(field, text);
  const value = text.trim(), wrong = !value ? 'Enter a value.' : field.check?.(value);
  const choose = (next: string) => {
    const to = fields.find((f) => f.id === next)!;
    setId(next);
    setOp((to.ops ?? IS_OR_NOT)[0]);
    setText(to.options?.[0]?.[0] ?? '');
    setTried(0);
  };
  return (
    <Dialog title="Add filter" loose onClose={onClose} onSubmit={() => (wrong ? setTried(tried + 1) : onAdd({ field: id, op, value }))} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit">Add filter</Button></>}>
      <Field label="Field"><select value={id} onChange={(e) => choose(e.target.value)}>{fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></Field>
      <Field label="Condition"><select value={op} onChange={(e) => setOp(e.target.value as FilterOp)}>{ops.map((o) => <option key={o} value={o}>{FILTER_OPS[o]}</option>)}</select></Field>
      <Field label="Value" hint={field.hint}>
        {field.options ? <select value={text} onChange={(e) => setText(e.target.value)}>{field.options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select> : <input value={text} list={known.length ? listId : undefined} onChange={(e) => setText(e.target.value)} placeholder={field.placeholder} spellCheck={false} />}
      </Field>
      {known.length > 0 && <datalist id={listId}>{known.map((v) => <option key={v} value={v} />)}</datalist>}
      {tried > 0 && wrong && <FormError error={wrong} attempt={tried} />}
    </Dialog>
  );
}
