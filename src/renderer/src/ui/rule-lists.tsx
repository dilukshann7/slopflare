import { Plus, X } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { span } from '../data/phases';
import { readStatusLine, readVaryLine, statusLine, VARY_LISTS, varyLine, type StatusTime, type VaryHeader } from '../lib/cache-rules';
import type { Field, Form } from '../lib/resource';
import { Button, IconButton } from './kit';

/** Rows for fields of a rule that hold a list. The form keeps them as text, one line for each row. */
export interface RowsProps { field: Field; value: Form[string]; onChange: (value: string) => void }

/** Rows that are not finished yet stay on screen, although they are the same in the text. */
function useRows<T>(value: Form[string], read: (line: string) => T, write: (row: T) => string, onChange: (value: string) => void) {
  const [rows, setRows] = useState<T[]>(() => String(value ?? '').split('\n').filter(Boolean).map(read));
  const change = (next: T[]) => { setRows(next); onChange(next.map(write).join('\n')); };
  return { rows, add: (row: T) => change([...rows, row]), set: (at: number, patch: Partial<T>) => change(rows.map((r, i) => (i === at ? { ...r, ...patch } : r))), remove: (at: number) => change(rows.filter((_, i) => i !== at)) };
}

const TIMES: [string, string][] = [['-1', 'Not kept'], ['0', 'Checked with your server each time'], ...[10, 60, 300, 1800, 3600, 14_400, 86_400, 604_800, 2_592_000, 31_536_000].map((s): [string, string] => [String(s), span(s)])];

function StatusRows({ field, value, onChange }: RowsProps) {
  const { rows, add, set, remove } = useRows<StatusTime>(value, readStatusLine, statusLine, onChange);
  return (
    <div className="wide rule-rows" role="group" aria-label={field.label}>
      {rows.map((r, i) => (
        <div key={i} className="rule-row">
          <input aria-label="Status code or range" value={r.codes} placeholder="404 or 500-599" spellCheck={false} onChange={(e) => set(i, { codes: e.target.value })} />
          <select aria-label={`How long ${r.codes || 'this'} is kept`} value={r.seconds} onChange={(e) => set(i, { seconds: e.target.value })}>
            {!TIMES.some(([s]) => s === r.seconds) && <option value={r.seconds}>{span(Number(r.seconds))}</option>}
            {TIMES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
          <IconButton label={`Remove the time for ${r.codes || 'this status code'}`} onClick={() => remove(i)}><X size={15} /></IconButton>
        </div>
      ))}
      <Button className="rule-add" onClick={() => add({ codes: '', seconds: '60' })}><Plus size={14} /> Add a status code</Button>
    </div>
  );
}

const VARY_ACTIONS: [string, string][] = [['normalize', 'Own copies by meaning'], ['passthrough', 'Own copies by exact value'], ['bypass', 'Do not cache']];
const VARY_HINTS: Record<string, string> = { media_types: 'text/html application/json', languages: 'en fr de' };

function VaryRows({ field, value, onChange }: RowsProps) {
  const { rows, add, set, remove } = useRows<VaryHeader>(value, readVaryLine, varyLine, onChange);
  return (
    <div className="wide rule-rows" role="group" aria-label={field.label}>
      <span>{field.label}</span>
      {rows.map((r, i) => {
        const list = r.action === 'normalize' ? VARY_LISTS[r.name.trim().toLowerCase()] : undefined;
        return (
          <div key={i} className="rule-row three">
            <input aria-label="Header" value={r.name} placeholder="accept-language" spellCheck={false} onChange={(e) => set(i, { name: e.target.value })} />
            <select aria-label={`What happens with ${r.name || 'this header'}`} value={r.action} onChange={(e) => set(i, { action: e.target.value })}>{VARY_ACTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
            {list ? <Words label={`Only these values of ${r.name}`} start={r.only} placeholder={VARY_HINTS[list]} onChange={(only) => set(i, { only })} /> : <span />}
            <IconButton label={`Remove ${r.name || 'this header'}`} onClick={() => remove(i)}><X size={15} /></IconButton>
          </div>
        );
      })}
      <Button className="rule-add" onClick={() => add({ name: rows.some((r) => r.name === 'accept-language') ? '' : 'accept-language', action: 'normalize', only: [] })}><Plus size={14} /> Add a header</Button>
    </div>
  );
}

/** Words with spaces or commas between them. A space at the end is kept while somebody types. */
function Words({ label, start, placeholder, onChange }: { label: string; start: string[]; placeholder: string; onChange: (words: string[]) => void }) {
  const [text, setText] = useState(start.join(' '));
  return <input aria-label={label} title="Empty: all values" value={text} placeholder={placeholder} spellCheck={false} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(/[\s,;|]+/).filter(Boolean)); }} />;
}

export const ROWS: Record<string, ComponentType<RowsProps>> = { 'action_parameters.edge_ttl.status_code_ttl': StatusRows, 'action_parameters.vary.headers': VaryRows };
