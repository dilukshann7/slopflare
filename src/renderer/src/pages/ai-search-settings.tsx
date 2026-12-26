import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { CACHE_TIMES, CLOSENESS, differing, every, hasSource, kindOf, nameIn, placeOf, type Instance } from '../lib/ai-search';
import { FIELD_TYPES, fieldsFrom, fieldsProblem, FORMS, MOST_FIELDS, wayText, type FieldType, type FileField, type FormName } from '../lib/ai-search-forms';
import { shortName } from '../lib/ai';
import { bridge, call, useAction } from '../lib/api';
import { dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Button, Card, Field, IconButton, Switch } from '../ui/kit';
import { FormDialog } from '../ui/resource';
import { NEEDS, useInstance, useSave, type SearchTabProps } from './ai-search-data';
import { Line, SaveDialog } from './gateway-parts';

/** These make Cloudflare read every file again. */
const AGAIN = ['index_method', 'indexing_options', 'custom_metadata'];
const modelName = (id?: unknown) => (id ? shortName(String(id)) : 'a model that Cloudflare chooses');

export function SearchSettings({ instance: i, space }: SearchTabProps) {
  const save = useSave(space, i.id), form = useSave(space, i.id, true), { path } = useInstance(space, i.id);
  /** The form that is open, and the instance as it was then. */
  const [open, setOpen] = useState<{ form: FormName | 'fields'; was: Instance } | null>(null);
  const source = hasSource(i), fields = (i.custom_metadata ?? []) as FileField[], rules = [...(i.source_params?.include_items ?? []), ...(i.source_params?.exclude_items ?? [])].length;
  const edit = (name: FormName | 'fields', title = name === 'fields' ? 'Own fields' : FORMS[name].title) => <Button disabled={save.isPending} aria-label={`Change: ${title}`} onClick={() => setOpen({ form: name, was: i })}><Pencil size={13} /> Change</Button>;
  const set = (change: Row, done: string) => save.mutate({ change, done, seen: i });
  /** Reading all files again costs tokens, so it is asked every time. */
  const reread = (what: string) => ask({ title: what, body: 'Cloudflare then reads all files again, which counts towards the 5 million free tokens a month. Until it is done, some files may be missing in searches.', action: 'Change and index again', safe: true });
  const option = async (name: 'use_ocr' | 'file_summary', on: boolean, question: string, done: string) => { if (await reread(question)) set({ indexing_options: { [name]: on } }, done); };
  const clear = useAction(() => call({ method: 'POST', path: `${path}/purge_cache` }), { success: 'Stored answers are deleted', needs: NEEDS });

  const send = async (was: Instance, change: Row) => {
    const real = differing(was, change);
    if (Object.keys(real).some((name) => AGAIN.includes(name)) && !(await reread('Index all files again?'))) return false;
    if (Object.keys(real).length) await form.mutateAsync({ change: real, seen: was });
    setOpen(null);
    return true;
  };

  return (
    <div className="stack">
      {source && (
        <Card title="Keeping it up to date">
          <Line title="Pick up changes by itself" control={<Switch label="Pick up changes by itself" checked={!i.paused} disabled={save.isPending} onChange={(on) => set({ paused: !on }, on ? 'Changes are picked up again' : 'Runs are paused')} />}>
            {i.paused ? 'Paused. New and changed files are not read until you start a run.' : 'New, changed and deleted files are found without you.'}
          </Line>
          {!i.paused && <Line title="How often" control={edit('interval')}>{every(i.sync_interval)}.</Line>}
          <Line title="Source">{kindOf(i)}{placeOf(i) && `: ${placeOf(i)}`}. {i.type === 'd1' ? 'The database cannot be changed.' : 'To read from somewhere else, make another instance.'}</Line>
          {i.type === 'd1' && <Line title="Query" control={edit('query')}><span className="mono break">{i.source_params?.d1?.query}</span></Line>}
          <Line title="Which files" control={edit('rules')}>{rules ? <Rules instance={i} /> : 'All files of the source are read.'}</Line>
        </Card>
      )}

      <Card title="Reading files">
        <Line title="Find by" control={edit('ways', 'Find by')}>Searches look at {wayText(i)}.</Line>
        <Line title="Pieces" control={edit('pieces')}>{i.chunk_size ? `About ${num(i.chunk_size)} tokens each, and ` : 'Cut by Cloudflare, and '}{num(i.chunk_overlap ?? 10)}% shared with the next one.</Line>
        <Line title="Read text in pictures and scans" control={<Switch label="Read text in pictures and scans" checked={!!i.indexing_options?.use_ocr} disabled={save.isPending} onChange={(on) => option('use_ocr', on, on ? 'Read text in pictures and scans?' : 'Stop reading text in pictures and scans?', on ? 'Pictures and scans are read' : 'Pictures and scans are not read any more')} />}>For PDF files that were scanned, and for pictures.</Line>
        <Line title="Add a summary to each file" control={<Switch label="Add a summary to each file" checked={!!i.indexing_options?.file_summary} disabled={save.isPending} onChange={(on) => option('file_summary', on, on ? 'Write a summary of each file?' : 'Stop writing summaries?', on ? 'Every file gets a summary' : 'No more summaries')} />}>A model writes it while indexing, and is billed. It helps with questions about a whole file.</Line>
        <Line title="Own fields" control={edit('fields')}>{fields.length ? `${fields.map((f) => f.field_name).join(', ')}. Apps can filter by them.` : 'None. With fields such as category or version, apps can filter results.'}</Line>
      </Card>

      <Card title="Searches and answers">
        <Line title="Results" control={edit('results')}>At most {num(i.max_num_results ?? 10)}, with a score of {i.score_threshold ?? 0.4} or more.</Line>
        <Line title="Sort by a second model" control={<Switch label="Sort by a second model" checked={!!i.reranking} disabled={save.isPending} onChange={(on) => set({ reranking: on }, on ? 'Results are sorted by a second model' : 'Results are sorted by their score')} />}>Puts the best results first. It is slower, and costs nothing more.</Line>
        <Line title="Answers" control={edit('answer')}>Written by {modelName(i.ai_search_model)}, {i.system_prompt_ai_search ? 'with your instructions' : 'with the instructions of Cloudflare'}.</Line>
        <Line title="Rewrite follow-up questions" control={edit('rewrite')}>{i.rewrite_query ? `By ${modelName(i.rewrite_model)}, which is billed.` : 'Off. Follow-up questions are searched as they were written.'}</Line>
        <Line title="Use answers again" control={edit('cache')}>{i.cache === false ? 'Off. Every question gets a new answer.' : `For ${nameIn(CACHE_TIMES, i.cache_ttl ?? 172_800)}, if it is: ${nameIn(CLOSENESS, i.cache_threshold ?? 'close_enough').toLowerCase()}.`}</Line>
        <Line title="Stored answers" control={<Button busy={clear.isPending} onClick={async () => { if (await ask({ title: 'Delete the stored answers?', body: 'The next question is answered by the model again. The files stay indexed.', action: 'Delete answers', safe: true })) clear.mutate(); }}>Delete answers</Button>}>Delete them if they are wrong or out of date.</Line>
        <Line title="AI Gateway" control={edit('gateway')}>{i.ai_gateway_id ? <>Models are asked through <button type="button" className="link go" onClick={() => go('ai-gateway', 'ai-gateway', String(i.ai_gateway_id))}>{i.ai_gateway_id}</button>, where you see each request.</> : 'None. Through a gateway, you see each request with its cost.'}</Line>
      </Card>

      <Remove instance={i} space={space} />

      {open?.form === 'fields' && <Fields instance={open.was} onSave={(custom_metadata) => send(open.was, { custom_metadata })} onClose={() => setOpen(null)} />}
      {open && open.form !== 'fields' && <Form name={open.form} was={open.was} send={(change) => send(open.was, change)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Rules({ instance: i }: { instance: Instance }): ReactNode {
  const only = i.source_params?.include_items ?? [], not = i.source_params?.exclude_items ?? [];
  return <>{only.length > 0 && <>Only <span className="mono break">{only.join(', ')}</span>. </>}{not.length > 0 && <>Not <span className="mono break">{not.join(', ')}</span>.</>}</>;
}

function Form({ name, was, send, onClose }: { name: FormName; was: Instance; send: (change: Row) => Promise<unknown>; onClose: () => void }) {
  const { title, note, fields, start, change } = FORMS[name];
  return <FormDialog title={title} note={note} action="Save" mode="edit" json={false} fields={fields} row={start(was)} body={(values) => change(values, was)} send={(next) => send(next as Row)} onClose={onClose} />;
}

function Fields({ instance: i, onSave, onClose }: { instance: Instance; onSave: (fields: FileField[]) => Promise<unknown>; onClose: () => void }) {
  const fields = (i.custom_metadata ?? []) as FileField[];
  const [list, setList] = useState<FileField[]>(fields.length ? fields : [{ field_name: '', data_type: 'text' }]);
  const set = (at: number, next: Partial<FileField>) => setList(list.map((f, n) => (n === at ? { ...f, ...next } : f)));
  const save = async () => {
    const clean = list.map((f) => ({ ...f, field_name: f.field_name.trim() })).filter((f, _, all) => f.field_name || all.length > 1), wrong = fieldsProblem(clean);
    if (wrong) throw new Error(wrong);
    return onSave(clean);
  };
  return (
    <SaveDialog title="Own fields" needs={NEEDS} onSave={save} onClose={onClose} left={<Button disabled={list.length >= MOST_FIELDS} onClick={() => setList([...list, { field_name: '', data_type: 'text' }])}><Plus size={14} /> Add field</Button>}>
      <p className="muted">Up to {MOST_FIELDS} values that belong to a file, for filters. {fieldsFrom(i.type)} All files are read again after a change.</p>
      {list.map((f, at) => (
        <div key={at} className="am-field-row">
          <Field label="Name"><input value={f.field_name} placeholder="category" spellCheck={false} onChange={(e) => set(at, { field_name: e.target.value })} /></Field>
          <Field label="Holds"><select value={f.data_type} onChange={(e) => set(at, { data_type: e.target.value as FieldType })}>{FIELD_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          <IconButton label={`Take away the field ${f.field_name || at + 1}`} onClick={() => setList(list.filter((_, n) => n !== at))}><Trash2 size={15} /></IconButton>
        </div>
      ))}
      {!list.length && <p className="muted">No fields. After saving, filters by them find nothing.</p>}
    </SaveDialog>
  );
}

function Remove({ instance: i, space }: { instance: Instance; space: string }) {
  const { path, listKey } = useInstance(space, i.id);
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${i.id} deleted`, refresh: [listKey], needs: NEEDS, onDone: () => (space === 'default' ? leave(['ai-search', 'ai-search', space, i.id], 'ai-search') : leave(['ai-search', 'ai-search', space, i.id], 'ai-search', 'ai-search', space)) });
  const start = async () => {
    const kept = i.type === 'r2' ? 'The files in the bucket stay. ' : i.type === 'web-crawler' ? 'The website stays. ' : i.type === 'd1' ? 'The database stays. ' : '';
    if (await ask({ title: `Delete ${i.id}?`, body: `Its index and all files that were uploaded here are deleted. ${kept}Apps that search here get errors${i.public_endpoint_params?.enabled ? ', and its public address stops working' : ''}. This cannot be undone.`, action: 'Delete instance', typeToConfirm: i.id })) remove.mutate(undefined);
  };
  return (
    <Card>
      <Line title="Delete this instance" control={<Button kind="danger" busy={remove.isPending} onClick={start}>Delete instance</Button>}>
        {i.created_at ? `Created ${dateTime(String(i.created_at))}. ` : ''}Apps that search here stop working. <button type="button" className="link go" onClick={() => bridge.openExternal('https://developers.cloudflare.com/ai-search/platform/limits-pricing/')}>Prices and limits</button>
      </Line>
    </Card>
  );
}
