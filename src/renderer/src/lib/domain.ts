import type { ApiRequest, ApiResponse } from '../../../shared/types';
import { readSource } from './worker';

/* ---------- Snippets ---------- */

export interface Snippet {
  snippet_name: string;
  created_on?: string;
  modified_on?: string;
}
export interface SnippetRule {
  id?: string;
  snippet_name: string;
  expression: string;
  description?: string | null;
  enabled?: boolean;
  last_updated?: string;
}

/** Cloudflare accepts 32 KB for all files of one snippet. */
export const SNIPPET_LIMIT = 32 * 1024;

export function snippetNameProblem(name: string, taken: string[] = []): string | null {
  if (!name) return 'Enter a name.';
  if (!/^[a-z0-9_]+$/.test(name)) return 'Use lowercase letters, numbers and underscores only.';
  // The rules of all snippets live under this name.
  if (name === 'snippet_rules') return 'Cloudflare uses this name itself. Choose another one.';
  if (taken.some((t) => t.toLowerCase() === name)) return `This domain already has a snippet called ${name}.`;
  return null;
}

export const SNIPPET_STARTERS = {
  headers: {
    label: 'Set response headers',
    code: `export default {
  async fetch(request) {
    // The answer of your server, or of the cache
    const response = await fetch(request);

    // Headers can only be changed in a copy
    const changed = new Response(response.body, response);
    changed.headers.set('x-example', 'hello');
    changed.headers.delete('x-powered-by');
    return changed;
  },
};
`,
  },
  redirect: {
    label: 'Redirect to another domain',
    code: `export default {
  async fetch(request) {
    const url = new URL(request.url);
    url.hostname = 'www.example.com';
    return Response.redirect(url.href, 301);
  },
};
`,
  },
  nothing: {
    label: 'Change nothing yet',
    code: `export default {
  async fetch(request) {
    return fetch(request);
  },
};
`,
  },
};

export interface SnippetCode {
  /** Name of the file, which Cloudflare calls the main module. */
  file: string;
  text: string;
  /** Why the code can only be read here. */
  locked?: string;
}

/** Reads the answer of GET …/content. Null if it cannot be shown as text at all. */
export function readSnippet(res: Pick<ApiResponse, 'modules' | 'entrypoint' | 'text'>): SnippetCode | null {
  const source = readSource(res, true);
  if (!source) return null;
  if (source.modules.length === 1) {
    const [only] = source.modules;
    // The part of the answer can be called "files", as in a request, instead of having the name of the file.
    return only.text === undefined ? null : { file: res.entrypoint ?? (only.name === 'files' ? 'main.js' : only.name), text: only.text };
  }
  const main = source.modules.find((m) => m.name === source.entry && m.text !== undefined) ?? source.modules.find((m) => m.text !== undefined);
  return main ? { file: main.name, text: main.text!, locked: `This snippet has ${source.modules.length} files. Slopflare can change snippets with one file only, so you can only read the first one here.` } : null;
}

/** The body of PUT …/snippets/{name}, as Cloudflare documents it: the file as "files", and which one runs in "metadata". */
export function snippetUpload({ file, text }: Pick<SnippetCode, 'file' | 'text'>, boundary = `slopflare-${crypto.randomUUID()}`): Pick<ApiRequest, 'text' | 'contentType'> {
  const quoted = file.replace(/"/g, '%22').replace(/[\r\n]/g, '');
  const part = (head: string, content: string) => `--${boundary}\r\n${head}\r\n\r\n${content}\r\n`;
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    text: `${part('Content-Disposition: form-data; name="metadata"', JSON.stringify({ main_module: file }))}${part(`Content-Disposition: form-data; name="files"; filename="${quoted}"\r\nContent-Type: application/javascript+module`, text)}--${boundary}--\r\n`,
  };
}

/** What the list of rules may contain in a request. `id` and `last_updated` are set by Cloudflare. */
const toSend = ({ snippet_name, expression, description, enabled }: SnippetRule): SnippetRule => ({
  snippet_name, expression, ...(typeof description === 'string' ? { description } : {}), ...(typeof enabled === 'boolean' ? { enabled } : {}),
});
export const sameRule = (a: SnippetRule, b: SnippetRule) => a.snippet_name === b.snippet_name && a.expression === b.expression && (a.description ?? '') === (b.description ?? '') && !!a.enabled === !!b.enabled;

/**
 * The whole list for PUT …/snippet_rules after one change, because Cloudflare deletes every rule
 * that is not in it. `now` has to be the newest list. Without `old` the rule is added, and without
 * `next` it is taken out.
 */
export function changeRules(now: SnippetRule[], old: SnippetRule | null, next: SnippetRule | null): SnippetRule[] {
  const rules = now.map(toSend);
  if (!old) {
    if (!next) return rules;
    if (rules.some((r) => r.snippet_name === next.snippet_name)) throw new Error('This snippet has a rule already, which was added elsewhere. Nothing was saved. Open that rule instead.');
    return [...rules, toSend(next)];
  }
  const at = rules.findIndex((r) => sameRule(r, old));
  if (at < 0) throw new Error(rules.some((r) => r.snippet_name === old.snippet_name) ? 'This rule was changed elsewhere in the meantime, so nothing was saved. Look at it again before you change it.' : 'This rule is no longer in the list. It may have been deleted elsewhere.');
  return rules.flatMap((r, i) => (i !== at ? [r] : next ? [toSend({ ...r, ...next })] : []));
}

/* ---------- security.txt ---------- */

type Lists = 'contact' | 'encryption' | 'acknowledgments' | 'canonical' | 'hiring' | 'policy';
export type SecurityFile = { [name in Lists]?: string[] | null } & { enabled?: boolean; expires?: string | null; preferred_languages?: string | null };
export type SecurityForm = Record<Lists | 'expires' | 'preferred_languages', string>;

export const SECURITY_LISTS: { name: Lists; label: string; hint: string; placeholder: string }[] = [
  { name: 'contact', label: 'Contact', hint: 'Email addresses, phone numbers or pages for reports, one per line, the best one first.', placeholder: 'security@example.com' },
  { name: 'policy', label: 'Your rules for reports', hint: 'Page that says how you handle reports.', placeholder: 'https://example.com/security-policy' },
  { name: 'encryption', label: 'Key for encrypted mail', hint: 'Address of the key, not the key itself.', placeholder: 'https://example.com/pgp-key.txt' },
  { name: 'acknowledgments', label: 'Thanks', hint: 'Page that names people who reported something.', placeholder: 'https://example.com/hall-of-fame' },
  { name: 'canonical', label: 'Address of this file', hint: 'Every address where the file can be found.', placeholder: 'https://example.com/.well-known/security.txt' },
  { name: 'hiring', label: 'Jobs', hint: 'Page with your open jobs in security.', placeholder: 'https://example.com/jobs' },
];
/** Cloudflare refuses larger requests. */
const SECURITY_LIMIT = 2048;

const rows = (text: string) => [...new Set(text.split('\n').map((s) => s.trim()).filter(Boolean))];
/** An empty file is what Cloudflare has before one was saved. */
export const hasSecurityFile = (file: SecurityFile | null | undefined): file is SecurityFile => !!file?.contact?.length;

/** The file as PUT takes it back, without what is empty. */
export function sameFile(file: SecurityFile): SecurityFile {
  const { enabled, expires, preferred_languages } = file;
  return {
    enabled: enabled === true, ...(expires ? { expires } : {}), ...(preferred_languages ? { preferred_languages } : {}),
    ...Object.fromEntries(SECURITY_LISTS.flatMap(({ name }) => (file[name]?.length ? [[name, file[name]]] : []))),
  };
}

export function toSecurityForm(file?: SecurityFile | null): SecurityForm {
  const lists = Object.fromEntries(SECURITY_LISTS.map(({ name }) => [name, (file?.[name] ?? []).join('\n')])) as Record<Lists, string>;
  return { ...lists, expires: file?.expires?.slice(0, 10) ?? '', preferred_languages: file?.preferred_languages ?? '' };
}

/** A contact as the file needs it: "mailto:" and "tel:" may be left out in the form. */
const contact = (value: string) => (/^[^\s:/@]+@[^\s:/@]+\.[^\s:/@]+$/.test(value) ? `mailto:${value}` : /^\+[\d\s().-]{5,}$/.test(value) ? `tel:${value.replace(/[^\d+-]/g, '')}` : value);

/** The body for PUT, which replaces the whole file. Throws an explanation if something is wrong with the form. */
export function securityBody(form: SecurityForm, old: SecurityFile | null | undefined, now = Date.now()): SecurityFile {
  const body: SecurityFile = { enabled: old?.enabled === true };
  for (const { name, label } of SECURITY_LISTS) {
    const values = rows(form[name]).map(name === 'contact' ? contact : (v) => v);
    const allowed = name === 'contact' ? /^(mailto:[^\s@]+@[^\s@]+|tel:\+?[\d-]+|https:\/\/[^\s/]+\.\S+)$/i : name === 'encryption' ? /^(https:\/\/[^\s/]+\.\S+|dns:\S+|openpgp4fpr:\w+)$/i : /^https:\/\/[^\s/]+\.\S+$/i;
    // Values that are there already may be of a kind that this form does not know.
    const wrong = values.find((v) => !allowed.test(v) && !old?.[name]?.includes(v));
    if (wrong) throw new Error(name === 'contact' ? `“${wrong}” is not an email address, a phone number that starts with +, or an address that starts with https://.` : `${label}: “${wrong}” must start with https://.`);
    if (values.length) body[name] = values;
  }
  if (!body.contact) throw new Error('Enter at least one contact.');
  if (!form.expires) throw new Error('Choose the day on which the file expires.');
  // The day of the form is a UTC day, so an unchanged one keeps the exact time.
  body.expires = old?.expires?.slice(0, 10) === form.expires ? old.expires : `${form.expires}T23:59:59Z`;
  if (!(Date.parse(body.expires!) > now)) throw new Error('The day on which the file expires must be in the future.');
  const languages = form.preferred_languages.split(',').map((s) => s.trim()).filter(Boolean);
  const wrong = languages.find((l) => !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(l));
  if (wrong) throw new Error(`“${wrong}” is not the short code of a language, such as en or de.`);
  if (languages.length) body.preferred_languages = languages.join(', ');
  if (new TextEncoder().encode(JSON.stringify(body)).length > SECURITY_LIMIT) throw new Error('This is too long. Cloudflare accepts 2 kB for the whole file.');
  return body;
}

/** Whether researchers may still trust the file. */
export function expiry(expires: string | null | undefined, now = Date.now()): 'expired' | 'soon' | 'later' {
  const left = Date.parse(expires ?? '') - now;
  return !(left > 0) ? 'expired' : left < 30 * 86_400_000 ? 'soon' : 'later';
}

/* ---------- Automatic Platform Optimization ---------- */

export interface Apo {
  enabled: boolean;
  cf?: boolean;
  wordpress?: boolean;
  wp_plugin?: boolean;
  hostnames?: string[];
  cache_by_device_type?: boolean;
}
/** The setting is either the word "off" or an object. */
export const readApo = (value: unknown): Apo | null => (value !== null && typeof value === 'object' ? (value as Apo) : null);

/* ---------- DNS settings ---------- */

export interface Soa {
  mname?: string | null;
  rname?: string;
  refresh?: number;
  retry?: number;
  expire?: number;
  min_ttl?: number;
  ttl?: number;
}
export interface DnsSettings {
  flatten_all_cnames?: boolean;
  multi_provider?: boolean;
  secondary_overrides?: boolean;
  ns_ttl?: number;
  nameservers?: { type?: string; ns_set?: number };
  soa?: Soa;
}
type SoaNumber = 'refresh' | 'retry' | 'expire' | 'min_ttl' | 'ttl';
export type SoaForm = Record<'mname' | 'rname' | SoaNumber, string>;

export const SOA_NUMBERS: { name: SoaNumber; label: string; hint: string; from: number; to: number }[] = [
  { name: 'refresh', label: 'Refresh', hint: 'How often other nameservers look for changes', from: 600, to: 86_400 },
  { name: 'retry', label: 'Retry', hint: 'When they try again after a failure', from: 600, to: 86_400 },
  { name: 'expire', label: 'Expire', hint: 'When they stop answering without Cloudflare', from: 86_400, to: 2_419_200 },
  { name: 'min_ttl', label: 'Minimum TTL', hint: 'How long “no such name” is remembered', from: 60, to: 86_400 },
  { name: 'ttl', label: 'TTL of this record', hint: 'How long this record is remembered', from: 300, to: 86_400 },
];

/** An SOA record writes an email address with dots only: john.doe@example.com is john\.doe.example.com. */
export function toRname(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? email : `${email.slice(0, at).replace(/(?<!\\)\./g, '\\.')}.${email.slice(at + 1)}`;
}
export function fromRname(rname: string): string {
  const [, name, domain] = /^((?:[^.\\]|\\.)+)\.(.+)$/.exec(rname) ?? [];
  return name ? `${name.replace(/\\(.)/g, '$1')}@${domain.replace(/\.$/, '')}` : rname;
}

export const toSoaForm = (soa: Soa): SoaForm => ({
  mname: soa.mname ?? '', rname: fromRname(soa.rname ?? ''),
  ...(Object.fromEntries(SOA_NUMBERS.map(({ name }) => [name, String(soa[name] ?? '')])) as Record<SoaNumber, string>),
});

/** The whole SOA record for PATCH. Throws an explanation if something is wrong with the form. */
export function soaBody(form: SoaForm, old: Soa): Soa {
  const before = toSoaForm(old), email = form.rname.trim(), mname = form.mname.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter an email address for the contact.');
  if (mname && !/^([\w-]+\.)+[\w-]+\.?$/.test(mname)) throw new Error(`“${mname}” is not the name of a nameserver.`);
  const numbers = Object.fromEntries(SOA_NUMBERS.map(({ name, label, from, to }) => {
    const value = form[name].trim(), n = Number(value);
    if (!/^\d+$/.test(value) || n < from || n > to) throw new Error(`${label} must be a whole number from ${from.toLocaleString('en-US')} to ${to.toLocaleString('en-US')}.`);
    return [name, n];
  })) as Record<SoaNumber, number>;
  if (numbers.retry > numbers.refresh) throw new Error('Retry must not be longer than Refresh.');
  if (numbers.expire < numbers.refresh) throw new Error('Expire must not be shorter than Refresh.');
  return { ...old, ...numbers, rname: email === before.rname ? old.rname : toRname(email), mname: mname || null };
}

/* ---------- Zone transfers ---------- */

export interface Peer {
  id: string;
  name: string;
  ip?: string | null;
  port?: number | null;
  ixfr_enable?: boolean | null;
  tsig_id?: string | null;
}
export interface Incoming {
  name: string;
  peers: string[];
  auto_refresh_seconds?: number;
  checked_time?: string | null;
  modified_time?: string | null;
  soa_serial?: number;
}
export interface Outgoing {
  name: string;
  peers: string[];
  checked_time?: string | null;
  last_transferred_time?: string | null;
  soa_serial?: number;
}

/** Zone transfers name a domain with a dot at the end. */
export const zoneName = (name: string) => `${name.replace(/\.$/, '')}.`;

/** Why these peers cannot be used together, or null. */
export function peersProblem(chosen: string[], peers: Peer[], direction: 'in' | 'out'): string | null {
  if (!chosen.length) return 'Choose at least one peer.';
  if (chosen.length > 30) return 'Choose at most 30 peers.';
  const list = peers.filter((p) => chosen.includes(p.id));
  if (new Set(list.map((p) => p.tsig_id || '')).size > 1) return 'The chosen peers do not all use the same TSIG key. If one peer of a domain uses a key, all of them have to use that key.';
  const without = direction === 'in' && list.find((p) => !p.ip);
  return without ? `The peer ${without.name} has no IP address yet, so Cloudflare cannot get records from it.` : null;
}
