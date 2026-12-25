import type { Model, ModelSchema } from './ai';
import { providerName } from './gateway';

/** Models of all providers, as Cloudflare lists them for one account. */

interface Rate { key: string; label: string; unit: string | null; value: number }
interface Provider {
  provider: string;
  /** Runs only with a key of one's own, and Cloudflare bills nothing. */
  byok_only: boolean;
  rates: { key: string | null; label: string | null; description: string | null; rates: Rate[] }[] | null;
}
export interface Snippet { label: string; code: string; language?: string }
interface Example { name?: string; description?: string; input?: Record<string, unknown>; code_snippets?: Snippet[] }
export interface Listed {
  model_id: string;
  name: string;
  author?: string | null;
  description: string;
  modality: string;
  task: string;
  context_length?: number | null;
  max_output_tokens?: number | null;
  model_providers?: Provider[] | null;
  tags?: string[];
  terms?: string | null;
  external_info?: string | null;
  zdr?: boolean;
  zdr_comment?: string | null;
  banner?: { severity: string; text: string; title?: string; link?: { label?: string; url: string } } | null;
  examples?: Example[];
  schema?: ModelSchema | null;
}

/** Runs on Cloudflare's own network, and is paid with neurons. */
export const isHosted = (id: string) => id.startsWith('@');
export const inWords = (code: string) => code.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const authorName = (author?: string | null) => { if (!author) return 'Other'; const name = providerName(author); return name === author ? inWords(author) : name; };

/** Prices for single tokens are tiny, so they keep every digit. */
export const price = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 10 }).format(value);
const perUnit = ({ value, unit, label }: Rate) => ({ amount: price(value), unit: unit ? `${label.toLowerCase()}, per ${unit.replace(/^(per|one|1) /i, '')}` : label.toLowerCase() });

export interface Priced {
  id: string;
  name: string;
  byok: boolean;
  /** Prices that hold under a condition, such as a long prompt, stand in a group of their own. */
  groups: { label?: string; rates: { amount: string; unit: string }[] }[];
}
/** Who runs the model for how much, in the order in which Cloudflare tries them. */
export const pricesOf = (m: Pick<Listed, 'model_providers'>): Priced[] => (m.model_providers ?? []).map((p) => ({
  id: p.provider, name: authorName(p.provider), byok: p.byok_only,
  groups: (p.rates ?? []).map((g) => ({ label: g.label ?? g.description ?? undefined, rates: g.rates.map(perUnit) })),
}));
/** The first prices, for a card. */
export const leadPrices = (m: Pick<Listed, 'model_providers'>) => (pricesOf(m).find((p) => p.groups.length)?.groups[0].rates ?? []).filter((r) => !/cache/.test(r.unit)).slice(0, 2);
/** True if nobody runs it without a key of one's own. */
export const onlyOwnKey = (m: Pick<Listed, 'model_providers'>) => !!m.model_providers?.length && m.model_providers.every((p) => p.byok_only);

const counted = (values: string[]): [value: string, count: number][] => {
  const count = new Map<string, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
export const authorsOf = (models: Listed[]) => counted(models.map((m) => m.author ?? ''));
export const kindsOf = (models: Listed[]) => counted(models.map((m) => m.modality));

export function findListed(models: Listed[], { text, author, kind }: { text: string; author: string; kind: string }): Listed[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter((m) => {
    if ((author && m.author !== author) || (kind && m.modality !== kind)) return false;
    const all = [m.model_id, m.name, authorName(m.author), m.description, inWords(m.modality), ...(m.tags ?? [])].join(' ').toLowerCase();
    return words.every((w) => all.includes(w));
  });
}

/** The same model in the form that the forms for models of Workers AI read. */
export const asModel = (m: Listed): Model => ({ name: m.model_id, description: m.description, task: { name: m.task || inWords(m.modality) }, properties: [] });

/* ---------- Code ---------- */

/** Cloudflare's examples leave a gap for the account. The token stays a variable, because nobody should paste one into code. */
export const fillAccount = (code: string, account: string) => code.replace(/\$\{?(CLOUDFLARE_)?ACCOUNT_ID\}?(?![A-Z_])|<(CLOUDFLARE_)?ACCOUNT_ID>|\{account_id\}/g, account);

/** One example in several languages. */
export interface Sample { name: string; about?: string; snippets: Snippet[] }
export const samplesOf = (m: Pick<Listed, 'examples'> | null | undefined, account: string): Sample[] =>
  (m?.examples ?? []).filter((e) => e.code_snippets?.some((s) => s.code)).map((e, i) => ({
    name: e.name || `Example ${i + 1}`, about: e.description || undefined,
    snippets: e.code_snippets!.filter((s) => s.code).map((s) => ({ ...s, code: fillAccount(s.code, account) })),
  }));

/** Code for a model without examples. `input` is what the model accepts at least. */
export function ownSamples(id: string, input: unknown, account: string): Sample[] {
  // Models of other providers go through a gateway, and stand in the request instead of in the address.
  const hosted = isHosted(id), json = JSON.stringify(hosted ? input : { model: id, input }, null, 2), inside = JSON.stringify(input, null, 2).replace(/\n/g, '\n    ');
  return [{ name: 'Example', snippets: [
    { label: 'Worker', language: 'js', code: `export default {\n  async fetch(request, env) {\n    const answer = await env.AI.run('${id}', ${inside}${hosted ? '' : `, { gateway: { id: 'default' } }`});\n    return Response.json(answer);\n  },\n};` },
    { label: 'cURL', language: 'bash', code: `curl https://api.cloudflare.com/client/v4/accounts/${account}/ai/run${hosted ? `/${id}` : ''} \\\n  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\\n  --header "Content-Type: application/json" \\\n  --data '${json.replace(/'/g, `'\\''`)}'` },
  ] }];
}
