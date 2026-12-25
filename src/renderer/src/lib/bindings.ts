/** Bindings that need more than a name and one target, each with a form of its own. */
import { lines } from './format';
import { BINDINGS, bindingLabel, pointTo, targetId, type Binding } from './worker';

export const MORE = ['durable_object_namespace', 'workflow', 'secrets_store_secret', 'send_email', 'ratelimit', 'mtls_certificate', 'dispatch_namespace', 'pipelines', 'ai_search', 'ai_search_namespace'];
/** The kinds that can be added to a Worker. */
export const WORKER_KINDS = [...Object.keys(BINDINGS), ...MORE].sort((a, b) => bindingLabel(a).localeCompare(bindingLabel(b)));
/** Kinds of a Pages project besides those of `PAGES_KINDS`. */
export const PAGES_MORE = ['durable_object_namespace', 'mtls_certificate'];
/** Whether the dialog has something to change besides the name. */
export const canEdit = (b: Binding) => !!BINDINGS[b.type]?.key || MORE.includes(b.type);

/** What the form holds. Which fields count depends on the type. */
export interface Draft {
  /** What the binding points to, in the form that the list of choices uses. */
  target: string;
  /** Named entrypoint of another Worker. */
  entrypoint: string;
  store: string;
  recipients: string;
  senders: string;
  limit: string;
  period: string;
}

/** A number that no other counter of the account is likely to have. */
const freshCounter = () => String(1 + Math.floor(Math.random() * 999_999_999));
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const list = (v: unknown) => (Array.isArray(v) ? v.join('\n') : '');

/** Two scripts can have a class or Workflow of the same name, so the script is a part of the choice. */
export const classId = (script: string, name: string) => `${script}/${name}`;
const splitId = (id: string): [first: string, rest: string] => [id.slice(0, Math.max(id.indexOf('/'), 0)), id.slice(id.indexOf('/') + 1)];

/** Fills the form. `self` is the Worker that the binding belongs to. */
export function toDraft(type: string, old: Binding | undefined, self = ''): Draft {
  const draft: Draft = { target: '', entrypoint: '', store: '', recipients: '', senders: '', limit: '100', period: '60' };
  if (!old) return type === 'ratelimit' ? { ...draft, target: freshCounter() } : draft;
  switch (type) {
    case 'service': return { ...draft, target: targetId(old), entrypoint: old.entrypoint === 'default' ? '' : text(old.entrypoint) };
    case 'durable_object_namespace': return { ...draft, target: old.class_name ? classId(text(old.script_name) || self, text(old.class_name)) : text(old.namespace_id) };
    case 'workflow': return { ...draft, target: classId(text(old.script_name) || self, text(old.workflow_name)) };
    case 'secrets_store_secret': return { ...draft, store: text(old.store_id), target: text(old.secret_name) };
    case 'send_email': return { ...draft, recipients: list(old.allowed_destination_addresses) || text(old.destination_address), senders: list(old.allowed_sender_addresses) };
    case 'ratelimit': {
      const simple = (old.simple ?? {}) as { limit?: number; period?: number };
      return { ...draft, target: text(old.namespace_id), limit: text(simple.limit), period: text(simple.period) };
    }
    case 'mtls_certificate': return { ...draft, target: text(old.certificate_id) };
    case 'dispatch_namespace': case 'ai_search_namespace': return { ...draft, target: text(old.namespace) };
    case 'pipelines': return { ...draft, target: text(old.pipeline) };
    case 'ai_search': return { ...draft, target: classId(text(old.namespace) || 'default', text(old.instance_name)) };
    default: return { ...draft, target: targetId(old) };
  }
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ENTRYPOINT = /^[A-Za-z_$][\w$]*$/;

/** What is wrong with the form, or null. An empty text means that something is still missing. */
export function draftProblem(type: string, draft: Draft): string | null {
  if (type === 'send_email') {
    const wrong = [...lines(draft.recipients), ...lines(draft.senders)].find((a) => !EMAIL.test(a));
    return wrong ? `“${wrong}” is not an email address.` : null;
  }
  if (type === 'ratelimit') {
    if (!/^[1-9]\d{0,17}$/.test(draft.target)) return 'The number of the counter has to be a whole number above 0.';
    if (!/^[1-9]\d{0,11}$/.test(draft.limit)) return 'The limit has to be a whole number above 0.';
    return ['10', '60'].includes(draft.period) ? null : 'Cloudflare counts over 10 or 60 seconds only.';
  }
  if (type === 'service' && draft.entrypoint && !ENTRYPOINT.test(draft.entrypoint)) return 'An entrypoint is the name of a class, such as AdminApi.';
  if (!BINDINGS[type]?.key && !MORE.includes(type)) return null;
  return !draft.target || (type === 'secrets_store_secret' && !draft.store) ? '' : null;
}

/** The binding as Cloudflare wants it. What the old one has besides stays, unless it belongs to the old target. */
export function fromDraft(type: string, name: string, draft: Draft, old?: Binding, self = ''): Binding {
  const base: Binding = { ...old, type, name };
  const without = (...keys: string[]) => Object.fromEntries(Object.entries(base).filter(([k]) => !keys.includes(k))) as Binding;
  const { target } = draft;
  switch (type) {
    case 'service': {
      // An environment belongs to the old Worker.
      const next: Binding = { ...(old?.service === target ? without('entrypoint') : without('entrypoint', 'environment')), service: target };
      return draft.entrypoint ? { ...next, entrypoint: draft.entrypoint } : next;
    }
    case 'durable_object_namespace': {
      // A Pages project knows these by ID only.
      if (!target.includes('/')) return { ...without('class_name', 'script_name', 'environment'), namespace_id: target };
      const [script, class_name] = splitId(target);
      return { ...without('namespace_id', 'script_name', 'environment'), class_name, ...(script && script !== self ? { script_name: script } : {}) };
    }
    case 'workflow': {
      const [script, workflow_name] = splitId(target);
      // The class is only for a Workflow of the same Worker, and then Cloudflare knows it already.
      const same = old && old.workflow_name === workflow_name && (text(old.script_name) || self) === script;
      return same ? base : { ...without('class_name', 'script_name'), workflow_name, ...(script && script !== self ? { script_name: script } : {}) };
    }
    case 'secrets_store_secret': return { ...base, store_id: draft.store, secret_name: target };
    case 'send_email': {
      const to = lines(draft.recipients), from = lines(draft.senders);
      // One fixed recipient is another setting than a list with one entry: the code need not name it.
      const fixed = to.length === 1 && old?.destination_address === to[0];
      return { ...without('destination_address', 'allowed_destination_addresses', 'allowed_sender_addresses'), ...(fixed ? { destination_address: to[0] } : to.length ? { allowed_destination_addresses: to } : {}), ...(from.length ? { allowed_sender_addresses: from } : {}) };
    }
    case 'ratelimit': return { ...base, namespace_id: target, simple: { ...(old?.simple as object | undefined), limit: Number(draft.limit), period: Number(draft.period) } };
    case 'mtls_certificate': return { ...base, certificate_id: target };
    case 'dispatch_namespace': case 'ai_search_namespace': return { ...base, namespace: target };
    case 'pipelines': return { ...base, pipeline: target };
    case 'ai_search': {
      const [namespace, instance_name] = splitId(target);
      return { ...without('namespace'), instance_name, ...(namespace && namespace !== 'default' ? { namespace } : {}) };
    }
    default: return pointTo(old, type, name, target);
  }
}
