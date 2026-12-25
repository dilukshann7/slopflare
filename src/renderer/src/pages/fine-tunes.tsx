import { useMutationState } from '@tanstack/react-query';
import { CircleAlert, Info, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ChosenFile } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { modelPath, readAnswer, shortName, type Model } from '../lib/ai';
import { bridge, call, CfError, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ASSETS, assetProblem, baseModels, fineTuneProblem, MOST_FINE_TUNES, readFineTunes, type AssetName, type FineTune, type NewFineTune } from '../lib/fine-tunes';
import { ago, bytes, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, ErrorBox, Field, FormError, Page, Segmented } from '../ui/kit';
import { LongText } from './compute-parts';
import './lookup.css';

const NEEDS = 'Workers AI';
const PAGE = 'fine-tunes';
const GUIDE = 'https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/';

const keyOf = (account: string) => ['fine-tunes', account];

function useOwn() {
  const account = useAccount();
  return useApi(keyOf(account.id), async () => readFineTunes(await get(`/accounts/${account.id}/ai/finetunes`)));
}

export function FineTunes({ id }: { id?: string }) {
  return id ? <One key={id} id={id} /> : <All />;
}

/* ---------- Lists ---------- */

function All() {
  const [whose, setWhose] = useState<'own' | 'public'>('own');
  const [creating, setCreating] = useState(false);
  const own = useOwn();
  return (
    <Page title="Fine-tuned models" sub="Give a model of Workers AI a style or a task of your own with a LoRA adapter." actions={<Button kind="primary" disabled={!own.data} onClick={() => setCreating(true)}><Plus size={14} /> Create fine-tuned model</Button>}>
      <div className="note-box"><Info size={16} /><div>This is an open beta at Cloudflare, and free during that time. The training happens somewhere else. Here you upload what came out of it. <button type="button" className="link go" onClick={() => bridge.openExternal(GUIDE)}>Read the guide</button></div></div>
      <Segmented label="Show" value={whose} onChange={setWhose} options={[['own', 'Yours'], ['public', 'From Cloudflare']]} />
      {whose === 'public' ? <Public /> : (
        <Card title={<><h2>Your fine-tuned models</h2>{!!own.data?.length && <span className="count">{num(own.data.length)} of {MOST_FINE_TUNES}</span>}</>}>
          <Async query={own} needs={`${NEEDS} Read`}>
            {(list) => !list.length ? <Empty title="No fine-tuned model yet" action={<Button kind="primary" onClick={() => setCreating(true)}><Plus size={14} /> Create fine-tuned model</Button>}>You need the two files of a LoRA adapter: adapter_config.json and adapter_model.safetensors.</Empty> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Name</th><th>Made for</th><th>Description</th><th>Created</th></tr></thead>
                <tbody>{list.map((f) => (
                  <tr key={f.id}><td><div className="cell"><button type="button" className="link" onClick={() => go(PAGE, f.id)}>{f.name}</button></div></td><td><div className="cell mono" title={f.model}>{shortName(f.model)}</div></td><td><div className="cell" title={f.description}>{f.description ?? '\u2013'}</div></td><td><span title={dateTime(f.created)}>{ago(f.created)}</span></td></tr>
                ))}</tbody>
              </table></div>
            )}
          </Async>
        </Card>
      )}
      {creating && own.data && <Create existing={own.data} onClose={() => setCreating(false)} />}
    </Page>
  );
}

function Public() {
  const account = useAccount();
  const query = useApi(['public-fine-tunes', account.id], async () => readFineTunes(await get(`/accounts/${account.id}/ai/finetunes/public`, { limit: 100 })));
  const [trying, setTrying] = useState<FineTune>();
  return (
    <Card title="Made by Cloudflare">
      <Async query={query} needs={`${NEEDS} Read`}>
        {(list) => !list.length ? <Empty title="Cloudflare offers none at the moment" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Made for</th><th>Description</th><th><span className="sr">Try</span></th></tr></thead>
            <tbody>{list.map((f) => (
              <tr key={f.id}><td><div className="row"><span className="mono break">{f.name}</span><CopyButton text={f.name} label={`Copy the name ${f.name}`} /></div></td><td><div className="cell mono" title={f.model}>{shortName(f.model)}</div></td><td className="break">{f.description ?? '\u2013'}</td><td className="end"><Button aria-label={`Try ${f.name}`} onClick={() => setTrying(f)}>Try</Button></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Async>
      {trying && <Dialog title={`Try ${trying.name}`} wide onClose={() => setTrying(undefined)} footer={<Button onClick={() => setTrying(undefined)}>Close</Button>}><Try tune={trying} /></Dialog>}
    </Card>
  );
}

export function Create({ existing, onClose }: { existing: FineTune[]; onClose: () => void }) {
  const account = useAccount();
  const models = useApi(['ai-models', account.id], () => getAll<Model>(`/accounts/${account.id}/ai/models/search`, {}, 100));
  const [form, setForm] = useState<NewFineTune>({ name: '', model: '', description: '' });
  const [attempt, setAttempt] = useState(0);
  const made = useRef<string>(undefined);
  const create = useAction(async () => {
    const { result } = await call<{ id?: string }>({ method: 'POST', path: `/accounts/${account.id}/ai/finetunes`, body: { name: form.name.trim(), model: form.model, ...(form.description.trim() && { description: form.description.trim() }) } });
    made.current = result?.id;
  }, { success: 'Fine-tuned model created. Now upload its two files', refresh: [keyOf(account.id)], needs: NEEDS, inline: true, onDone: () => { onClose(); if (made.current) leave([PAGE], PAGE, made.current); } });
  const problem = fineTuneProblem(form, existing);
  const options = models.data && baseModels(models.data);
  return (
    <Dialog title="Create fine-tuned model" stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }} onSubmit={() => { setAttempt(attempt + 1); if (!problem && !create.isPending) create.mutate(); }} footer={<><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending} disabled={!options?.length}>Create</Button></>}>
      <Field label="Name" hint="Programs use this name to ask for the model."><input value={form.name} placeholder="support-answers" spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <Async query={models} rows={1} bare needs={`${NEEDS} Read`}>
        {() => options?.length ? (
          <Field label="Model that it was trained for" hint="These models of Workers AI take an adapter. It has to be the one that you trained with."><select value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}><option value="" disabled>Choose a model</option>{options.map((m) => <option key={m}>{m}</option>)}</select></Field>
        ) : <p className="form-error">Cloudflare lists no model that takes an adapter at the moment.</p>}
      </Async>
      <Field label="Description (optional)"><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
      <FormError error={create.error ?? (attempt ? problem : null)} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- One fine-tuned model ---------- */

function One({ id }: { id: string }) {
  const account = useAccount();
  const query = useOwn();
  const tune = query.data?.find((f) => f.id === id);
  // A list from before does not have a new model yet, so only a fresh one can say that this one is gone.
  const found = tune || (!query.isFetching && !query.error) ? query : { data: undefined, error: query.error, refetch: query.refetch };
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/ai/finetunes/${enc(id)}` }), { success: 'Fine-tuned model deleted', refresh: [keyOf(account.id)], needs: NEEDS, onDone: () => leave([PAGE, id], PAGE) });
  const askRemove = async (f: FineTune) => {
    if (await ask({ title: `Delete ${f.name}?`, body: 'Its files are deleted at Cloudflare. Every program that asks for it gets an error from then on. This cannot be undone.', action: 'Delete fine-tuned model', typeToConfirm: f.name })) remove.mutate();
  };
  return (
    <Page title={tune?.name ?? '\u00a0'} back={{ label: 'Fine-tuned models', onClick: () => go(PAGE) }} sub={tune?.description && <span className="break">{tune.description}</span>}>
      <Async query={found} bare needs={`${NEEDS} Read`}>
        {() => !tune ? <Card><Empty title="This fine-tuned model no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            <Files tune={tune} />
            <Card title="Try it" pad><Try tune={tune} /></Card>
            <Card title="Use it in a Worker" pad><LongText text={example(tune)} label="Code for a Worker" file={`${tune.name}-example`} /></Card>
            <Card title="Details">
              <div className="setting"><div className="grow"><h3>Made for</h3></div><span className="mono break">{tune.model}</span></div>
              <div className="setting"><div className="grow"><h3>ID</h3></div><span className="row"><span className="mono break">{tune.id}</span><CopyButton text={tune.id} label="Copy ID" /></span></div>
              <div className="setting"><div className="grow"><h3>Created</h3></div><span>{dateTime(tune.created)}</span></div>
              <div className="setting"><div className="grow"><h3>Delete this fine-tuned model</h3><p>Programs that ask for it stop working</p></div><Button kind="danger" busy={remove.isPending} onClick={() => askRemove(tune)}><Trash2 size={14} /> Delete model</Button></div>
            </Card>
          </div>
        )}
      </Async>
    </Page>
  );
}

const example = (f: FineTune) => `const answer = await env.AI.run(${JSON.stringify(f.model)}, {\n  messages: [{ role: 'user', content: 'Hello' }],\n  lora: ${JSON.stringify(f.name)},\n});`;

const assetKey = (account: string, id: string) => ['fine-tune-files', account, id];

function Files({ tune }: { tune: FineTune }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/ai/finetunes/${enc(tune.id)}/finetune-assets`;
  const [problem, setProblem] = useState<string>();
  const tag = ['fine-tune-upload', tune.id];
  // An upload goes on when this page is left, so coming back must not start it a second time.
  const sending = useMutationState({ filters: { mutationKey: tag, status: 'pending' }, select: (m) => (m.state.variables as { name: AssetName }).name });
  const upload = useAction(async ({ file }: { file: ChosenFile; name: AssetName }) => {
    const res = await bridge.uploadFile(file.id, path);
    if (!res.ok) throw new CfError(res.errors, res.status);
  }, { success: ({ name }) => `${name} uploaded`, refresh: [assetKey(account.id, tune.id)], needs: NEEDS, inline: true, tag });
  const choose = async (asset: (typeof ASSETS)[number]) => {
    setProblem(undefined);
    upload.reset();
    try {
      const file = await bridge.chooseFile([asset.ending]);
      if (!file) return;
      const wrong = assetProblem(asset, file);
      if (wrong) return setProblem(wrong);
      if (await ask({ title: `Upload ${file.name}?`, body: <>It has {bytes(file.size)}. You cannot replace it later. To use another file, you have to create a new fine-tuned model.</>, action: 'Upload file', safe: true })) upload.mutate({ file, name: asset.name });
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <Card title="Files">
      {problem && <div className="error-box" role="alert"><CircleAlert size={17} /><div className="grow">{problem}</div></div>}
      {upload.error && <ErrorBox error={upload.error} />}
      {ASSETS.map((asset) => <FileRow key={asset.name} tune={tune} asset={asset} path={path} busy={sending.includes(asset.name)} blocked={sending.length > 0} onChoose={() => choose(asset)} />)}
    </Card>
  );
}

function FileRow({ tune, asset, path, busy, blocked, onChoose }: { tune: FineTune; asset: (typeof ASSETS)[number]; path: string; busy: boolean; blocked: boolean; onChoose: () => void }) {
  const account = useAccount();
  // Cloudflare has no list of the files. It answers with a secret address for each that exists, which is dropped at once.
  const there = useApi([...assetKey(account.id, tune.id), asset.name], async () => {
    const res = await bridge.request({ path: `${path}/${asset.name}` });
    if (!res.ok && res.status !== 404) throw new CfError(res.errors, res.status);
    return res.ok;
  });
  return (
    <div className="setting">
      <div className="grow"><h3 className="mono">{asset.name}</h3><p>{asset.about}</p>{there.error && <p>Could not check whether this file is uploaded. {there.error.message}</p>}</div>
      <span className="row">{there.data !== undefined && <Badge status={there.data ? 'ready' : 'missing'} label={there.data ? 'Uploaded' : 'Missing'} />}{!there.data && !there.isLoading && <Button busy={busy} disabled={blocked} aria-label={`Upload ${asset.name}`} onClick={onChoose}>{!busy && <Upload size={14} />} Upload</Button>}</span>
    </div>
  );
}

/* ---------- Trying ---------- */

function Try({ tune }: { tune: FineTune }) {
  const account = useAccount();
  const [text, setText] = useState('');
  const [raw, setRaw] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; error?: Error; answer?: string }>({});
  const run = async () => {
    setState((s) => ({ ...s, busy: true, error: undefined }));
    try {
      const { result } = await call<never>({ method: 'POST', path: `/accounts/${account.id}/ai/run/${modelPath(tune.model)}`, body: { messages: [{ role: 'user', content: text.trim() }], lora: tune.name, ...(raw && { raw: true }) } });
      setState({ answer: readAnswer(result as never)?.text ?? JSON.stringify(result, null, 2) });
    } catch (error) {
      setState((s) => ({ ...s, busy: false, error: error as Error }));
    }
  };
  return (
    <div className="stack">
      <Field label="Your text"><textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <label className="check run-check"><input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} /> My text already has the form that the adapter was trained with</label>
      <div className="row wrap"><Button kind="primary" busy={state.busy} disabled={!text.trim()} onClick={run}>Run</Button><span className="muted small grow">Every run counts towards the free daily allowance of this account. What goes beyond it costs money on a paid plan.</span></div>
      {state.error && <ErrorBox error={state.error} bare needs={NEEDS} />}
      {state.answer !== undefined && (state.answer ? <LongText text={state.answer} label="Answer" file={`${tune.name}-answer`} /> : <p className="muted">The model gave no answer.</p>)}
    </div>
  );
}
