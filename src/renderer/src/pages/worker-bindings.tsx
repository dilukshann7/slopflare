import { useState } from 'react';
import { classId, draftProblem, fromDraft, toDraft, type Draft } from '../lib/bindings';
import { useAccount } from '../lib/account';
import { call, get, getAll, useApi } from '../lib/api';
import { dash } from '../lib/format';
import { JURISDICTIONS } from '../lib/storage';
import { same } from '../lib/tunnel';
import type { Bucket, D1Database, KvNamespace, Queue, WorkerScript } from '../lib/types';
import { bindingDetail, BINDINGS, bindingLabel, bindingTarget, type Binding } from '../lib/worker';
import { Button, Dialog, ErrorBox, Field, FormError } from '../ui/kit';

const VARIABLE = /^[A-Za-z_$][\w$]*$/;
export const nameHint = (name: string, taken: string[]) => (!name ? 'Your code reads it as env.NAME' : !VARIABLE.test(name) ? 'Use letters, numbers and underscores, and do not start with a number.' : taken.includes(name) ? `${name} already exists.` : `Your code reads it as env.${name}`);
export const nameOk = (name: string, taken: string[]) => VARIABLE.test(name) && !taken.includes(name);
export const REDEPLOYS = 'Saving deploys the Worker again.';

type Choices = (base: string) => Promise<[value: string, label: string][]>;
interface Objects { id: string; name?: string; class?: string; script?: string }
const objects = async (base: string) => (await getAll<Objects>(`${base}/workers/durable_objects/namespaces`, {}, 100)).filter((o) => o.class && o.script);

/** Loads what a binding can point to, as value and label. The value is what the form keeps as its target. */
const CHOICES: Record<string, Choices> = {
  kv_namespace: async (base) => (await getAll<KvNamespace>(`${base}/storage/kv/namespaces`, {}, 100)).map((n) => [n.id, n.title]),
  r2_bucket: async (base) => {
    const list = async (jurisdiction?: string) => (await call<{ buckets: Bucket[] }>({ path: `${base}/r2/buckets`, query: { per_page: 1000 }, jurisdiction })).result!.buckets;
    // Buckets in a jurisdiction are in lists of their own, and most accounts cannot open all of those.
    const [usual, ...others] = await Promise.all([list(), ...Object.keys(JURISDICTIONS).map((id) => list(id).then((all) => all.map((b): [string, string] => [`${b.name}/${id}`, `${b.name}, ${JURISDICTIONS[id]}`]), () => []))]);
    return [...usual.map((b): [string, string] => [b.name, b.name]), ...others.flat()];
  },
  d1: async (base) => (await getAll<D1Database>(`${base}/d1/database`, {}, 1000)).map((d) => [d.uuid, d.name]),
  queue: async (base) => (await getAll<Queue>(`${base}/queues`, {}, 100)).map((q) => [q.queue_name, q.queue_name]),
  service: async (base) => (await get<WorkerScript[]>(`${base}/workers/scripts`)).map((w) => [w.id, w.id]),
  hyperdrive: async (base) => (await getAll<{ id: string; name: string }>(`${base}/hyperdrive/configs`, {}, 100)).map((h) => [h.id, h.name]),
  vectorize: async (base) => (await get<{ name: string }[]>(`${base}/vectorize/v2/indexes`)).map((v) => [v.name, v.name]),
  durable_object_namespace: async (base) => (await objects(base)).map((o) => [classId(o.script!, o.class!), `${o.class} of ${o.script}`]),
  durable_object_ids: async (base) => (await objects(base)).map((o) => [o.id, `${o.class} of ${o.script}`]),
  workflow: async (base) => (await getAll<{ name: string; script_name: string; script_deleted?: boolean }>(`${base}/workflows`, {}, 100)).filter((w) => !w.script_deleted).map((w) => [classId(w.script_name, w.name), `${w.name} of ${w.script_name}`]),
  mtls_certificate: async (base) => (await getAll<{ id: string; name?: string; ca: boolean; expires_on?: string }>(`${base}/mtls_certificates`, {}, 50)).filter((c) => !c.ca).map((c) => [c.id, `${c.name || c.id}${c.expires_on ? `, valid until ${c.expires_on.slice(0, 10)}` : ''}`]),
  dispatch_namespace: async (base) => (await get<{ namespace_name: string }[]>(`${base}/workers/dispatch/namespaces`)).map((n) => [n.namespace_name, n.namespace_name]),
  pipelines: async (base) => (await getAll<{ id: string; name: string; worker_binding?: { enabled?: boolean } }>(`${base}/pipelines/v1/streams`, {}, 50)).map((s) => [s.id, s.worker_binding?.enabled === false ? `${s.name}, not open to Workers yet` : s.name]),
  ai_search: async (base) => (await getAll<{ id: string; namespace?: string }>(`${base}/ai-search/instances`, {}, 100)).map((i) => [classId(i.namespace || 'default', i.id), i.namespace && i.namespace !== 'default' ? `${i.id} in ${i.namespace}` : i.id]),
  ai_search_namespace: async (base) => (await getAll<{ name: string }>(`${base}/ai-search/namespaces`, {}, 100)).map((n) => [n.name, n.name]),
  stores: async (base) => (await getAll<{ id: string; name: string }>(`${base}/secrets_store/stores`, {}, 100)).map((s) => [s.id, s.name]),
};
/** A typed value would not do for these, because it stands for two things. */
const ONLY_CHOICE: Record<string, string> = { durable_object_namespace: 'Workers Scripts', durable_object_ids: 'Workers Scripts', workflow: 'Workers Scripts', ai_search: 'AI Search' };
const NOTHING: Record<string, string> = {
  durable_object_namespace: 'There is none yet. A Worker that defines a class of Durable Objects has to be deployed first.', durable_object_ids: 'There is none yet. A Worker that defines a class of Durable Objects has to be deployed first.',
  mtls_certificate: 'There is no client certificate with a key yet. Upload one with Wrangler first.',
};
const BY_ID = ['kv_namespace', 'd1', 'hyperdrive', 'mtls_certificate', 'pipelines'];

const useChoices = (kind: string, enabled = true) => {
  const account = useAccount();
  return useApi(['worker-choices', account.id, kind], () => CHOICES[kind](`/accounts/${account.id}`), { enabled: enabled && !!CHOICES[kind] });
};

/** The name of what a binding points to. Cloudflare only stores an ID for some types. */
export function Target({ binding }: { binding: Binding }) {
  const target = bindingTarget(binding);
  // Only a Worker knows the name of the class. A Pages project has just the ID.
  const kind = binding.type === 'durable_object_namespace' ? 'durable_object_ids' : binding.type;
  const choices = useChoices(kind, BY_ID.includes(kind) || (kind === 'durable_object_ids' && !binding.class_name));
  const label = choices.data?.find(([id]) => id === target)?.[1];
  const detail = bindingDetail(binding);
  const words = binding.type === 'ratelimit' || (binding.type === 'send_email' && !target.includes('@'));
  return <div className="cell wk-value" title={[target, detail].filter(Boolean).join(', ')}><span className={label || words ? '' : 'mono'}>{label ?? (target || <span className="faint">{dash}</span>)}</span>{detail && <span className="muted">, {detail}</span>}</div>;
}

function Choice({ kind, label, value, note, onChange }: { kind: string; label: string; value: string; note?: string; onChange: (value: string) => void }) {
  const choices = useChoices(kind);
  if (choices.error && ONLY_CHOICE[kind]) return <ErrorBox bare error={choices.error} needs={ONLY_CHOICE[kind]} retry={() => choices.refetch()} />;
  if (choices.error || !CHOICES[kind]) return <Field label={label} hint={choices.error ? `Could not load the choices: ${choices.error.message}` : note}><input className="mono" value={value} spellCheck={false} onChange={(e) => onChange(e.target.value.trim())} /></Field>;
  return (
    <Field label={label} hint={choices.data && !choices.data.length ? (NOTHING[kind] ?? 'There is nothing to choose yet. Create one first.') : note}>
      <select value={value} disabled={!choices.data} onChange={(e) => onChange(e.target.value)}>
        {!choices.data?.some(([id]) => id === value) && <option value={value}>{!choices.data ? 'Loading' : value || 'Choose one'}</option>}
        {choices.data?.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </Field>
  );
}

interface FieldsProps {
  type: string;
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  /** Written like the bindings of a Pages project, which knows Durable Objects by ID. */
  pages?: boolean;
  note?: string;
}

function StoreSecret({ draft, set, note }: FieldsProps) {
  const account = useAccount();
  const stores = useChoices('stores');
  // Almost every account has exactly one store.
  const store = draft.store || (stores.data?.length === 1 ? stores.data[0][0] : '');
  const secrets = useApi(['store-secrets', account.id, store], () => getAll<{ name: string; scopes?: string[] }>(`/accounts/${account.id}/secrets_store/stores/${encodeURIComponent(store)}/secrets`, {}, 100), { enabled: !!store });
  const usable = secrets.data?.filter((s) => !s.scopes || s.scopes.includes('workers'));
  const error = stores.error ?? secrets.error;
  if (error) return <ErrorBox bare error={error} needs="Secrets Store" />;
  return (
    <>
      {(stores.data?.length ?? 0) > 1 && <Choice kind="stores" label="Store" value={store} onChange={(next) => set({ store: next, target: '' })} />}
      <Field label="Secret" hint={stores.data && !stores.data.length ? 'This account has no store yet. Create one under Secrets Store first.' : usable && !usable.length ? 'No secret of this store is open to Workers yet.' : note}>
        <select value={draft.target} disabled={!usable} onChange={(e) => set({ store, target: e.target.value })}>
          {!usable?.some((s) => s.name === draft.target) && <option value={draft.target}>{!usable && (store || !stores.data) ? 'Loading' : draft.target || 'Choose one'}</option>}
          {usable?.map((s) => <option key={s.name}>{s.name}</option>)}
        </select>
      </Field>
    </>
  );
}

function Service({ draft, set, note }: FieldsProps) {
  const account = useAccount();
  const workers = useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`));
  // The list also names classes of Durable Objects, which have no handlers of an entrypoint.
  const named = workers.data?.find((w) => w.id === draft.target)?.named_handlers?.filter((h) => h.name && h.name !== 'default') ?? [];
  return (
    <>
      <Choice kind="service" label={BINDINGS.service.label} value={draft.target} onChange={(target) => set({ target, entrypoint: '' })} />
      <Field label="Entrypoint" hint={named.length ? `Optional. This Worker exports ${named.slice(0, 5).map((h) => h.name).join(', ')}.` : 'Optional. The name of a class that the other Worker exports. Leave it empty for the usual one.'}>
        <input className="mono" list="wk-entrypoints" value={draft.entrypoint} spellCheck={false} onChange={(e) => set({ entrypoint: e.target.value.trim() })} />
      </Field>
      <datalist id="wk-entrypoints">{named.map((h) => <option key={h.name} value={h.name!} />)}</datalist>
      <p className="muted small">{note}</p>
    </>
  );
}

function Fields(props: FieldsProps) {
  const { type, draft, set, pages, note } = props;
  if (type === 'service') return <Service {...props} />;
  if (type === 'secrets_store_secret') return <StoreSecret {...props} />;
  if (type === 'send_email') {
    return (
      <>
        <Field label="Allowed recipients" hint="One per line. Leave it empty for every address that the account may write to: on the free plan, that is every verified address of Email routing."><textarea rows={3} value={draft.recipients} spellCheck={false} onChange={(e) => set({ recipients: e.target.value })} /></Field>
        <Field label="Allowed senders" hint="One per line. Leave it empty for every address of your email domains."><textarea rows={2} value={draft.senders} spellCheck={false} onChange={(e) => set({ senders: e.target.value })} /></Field>
        <p className="muted small">With this, the code can send real emails. {note}</p>
      </>
    );
  }
  if (type === 'ratelimit') {
    return (
      <>
        <div className="cols">
          <Field label="Calls allowed"><input inputMode="numeric" value={draft.limit} onChange={(e) => set({ limit: e.target.value.trim() })} /></Field>
          <Field label="In"><select value={draft.period} onChange={(e) => set({ period: e.target.value })}><option value="10">10 seconds</option><option value="60">60 seconds</option></select></Field>
        </div>
        <Field label="Number of the counter" hint="Bindings with the same number share one count, also in other Workers of this account."><input className="mono" inputMode="numeric" value={draft.target} onChange={(e) => set({ target: e.target.value.trim() })} /></Field>
        <p className="muted small">Your code asks for each visitor whether the limit is reached. Cloudflare counts in each of its locations separately, so the limit is not exact. {note}</p>
      </>
    );
  }
  const label = bindingLabel(type);
  const kind = pages && type === 'durable_object_namespace' ? 'durable_object_ids' : type;
  if (BINDINGS[type] && !BINDINGS[type].key) return <p className="muted small">{note}</p>;
  return <Choice kind={kind} label={BINDINGS[type]?.label ?? label} value={draft.target} note={note} onChange={(target) => set({ target })} />;
}

interface DialogProps {
  old?: Binding;
  taken: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (binding: Binding) => void;
  kinds?: string[];
  /** When the change takes effect. */
  note?: string;
  /** Name of the Worker that the binding belongs to. */
  self?: string;
  pages?: boolean;
  error?: Error | null;
  attempt?: number;
}

export function BindingDialog({ old, taken, busy, onClose, onSave, kinds = Object.keys(BINDINGS), note = REDEPLOYS, self, pages, error, attempt }: DialogProps) {
  const [type, setType] = useState(old?.type ?? 'kv_namespace');
  const [key, setKey] = useState(old?.name ?? '');
  const [draft, setDraft] = useState(() => toDraft(type, old, self));
  const problem = draftProblem(type, draft);
  const next = problem === null ? fromDraft(type, key, draft, old, self) : undefined;
  const ok = !!next && (old ? !same(next, old) : nameOk(key, taken));
  return (
    <Dialog title={old ? `Edit ${old.name}` : 'Add binding'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => ok && onSave(next)} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ok}>Save binding</Button></>}>
      {!old && (
        <>
          <Field label="Name" hint={nameHint(key, taken)}><input className="mono" value={key} placeholder="MY_BINDING" spellCheck={false} onChange={(e) => setKey(e.target.value.trim())} /></Field>
          <Field label="Type"><select value={type} onChange={(e) => { setType(e.target.value); setDraft(toDraft(e.target.value, undefined, self)); }}>{kinds.map((id) => <option key={id} value={id}>{bindingLabel(id)}</option>)}</select></Field>
        </>
      )}
      <Fields key={type} type={type} draft={draft} set={(change) => setDraft((now) => ({ ...now, ...change }))} pages={pages} note={note} />
      {problem && <p className="small wk-bad">{problem}</p>}
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}
