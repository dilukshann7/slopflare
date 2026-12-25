import { sql as sqlLanguage, SQLite } from '@codemirror/lang-sql';
import { Compartment, Prec } from '@codemirror/state';
import { keymap, placeholder } from '@codemirror/view';
import { basicSetup, EditorView } from 'codemirror';
import { Eye } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { copy } from '../lib/api';
import { codeColours } from './code';
import { Button, Dialog, IconButton } from './kit';
import '../pages/storage.css';

const cellText = (v: unknown) => (v === null ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Result rows. Long values are cut, so a click shows the whole row. */
export function Grid({ columns, rows }: { columns: string[]; rows: unknown[][] }) {
  const [open, setOpen] = useState<number | null>(null);
  const row = open === null ? undefined : rows[open];
  return (
    <>
      <div className="table-wrap s-grid">
        <table>
          <thead><tr>{columns.map((c, i) => <th key={i} className={rows.some((r) => typeof r[i] === 'number') ? 'num' : ''}>{c}</th>)}<th><span className="sr">Actions</span></th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i} onClick={() => { if (!getSelection()?.toString()) setOpen(i); }}>
              {r.map((v, j) => <td key={j} className={`mono ${v === null ? 'faint' : ''} ${typeof v === 'number' ? 'num' : ''}`}><div className="cell">{cellText(v)}</div></td>)}
              <td className="end"><IconButton label={`Show row ${i + 1}`} onClick={(e) => { e.stopPropagation(); setOpen(i); }}><Eye size={14} /></IconButton></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {row && (
        <Dialog wide title="Row" onClose={() => setOpen(null)} footer={<><Button className="left" onClick={() => copy(JSON.stringify(Object.fromEntries(columns.map((c, i) => [c, row[i]])), null, 2), 'Row copied')}>Copy as JSON</Button><Button kind="primary" onClick={() => setOpen(null)}>Close</Button></>}>
          <dl className="kv-list s-row">{columns.map((c, i) => <div key={i} style={{ display: 'contents' }}><dt className="mono">{c}</dt><dd className={`mono ${row[i] === null ? 'faint' : ''}`}>{cellText(row[i])}</dd></div>)}</dl>
        </Dialog>
      )}
    </>
  );
}

/** A field for SQL with colours, and with the names of the tables as suggestions. Ctrl Enter runs it. */
export function SqlEditor({ value, onChange, onRun, tables }: { value: string; onChange: (value: string) => void; onRun: () => void; tables: string[] }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  const live = useRef({ onChange, onRun });
  live.current = { onChange, onRun };
  const withTables = () => sqlLanguage({ dialect: SQLite, upperCaseKeywords: true, schema: Object.fromEntries(tables.map((t) => [t, []])) });
  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      doc: value,
      extensions: [
        Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => { live.current.onRun(); return true; } }])),
        basicSetup, codeColours, language.current.of(withTables()), EditorView.lineWrapping, placeholder('SELECT * FROM users LIMIT 100'),
        EditorView.contentAttributes.of({ 'aria-label': 'SQL' }),
        EditorView.updateListener.of((u) => { if (u.docChanged) live.current.onChange(u.state.doc.toString()); }),
      ],
    });
    view.current = editor;
    editor.focus();
    return () => editor.destroy();
  }, []);
  useEffect(() => {
    const editor = view.current!;
    if (editor.state.doc.toString() !== value) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);
  useEffect(() => { view.current!.dispatch({ effects: language.current.reconfigure(withTables()) }); }, [tables.join('\n')]);
  return <div ref={host} className="s-editor-box" />;
}
