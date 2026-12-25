/** Other services that get the logs and traces of Workers. Cloudflare sends them as OpenTelemetry. */

export type Kind = 'logs' | 'traces';
export const KINDS: [Kind, string][] = [['logs', 'Logs'], ['traces', 'Traces']];
export const datasetOf = (kind: Kind) => `opentelemetry-${kind}`;
export const kindLabel = (dataset: string) => KINDS.find(([kind]) => datasetOf(kind) === dataset)?.[1] ?? dataset.replace('opentelemetry-', '');

export interface Header { name: string; value: string }

interface Provider {
  id: string;
  label: string;
  /** Without the end, which differs between logs and traces. */
  base: string;
  headers: Header[];
  /** What has to be put in, in words. */
  hint: string;
}
/** Addresses and headers as Cloudflare's documentation names them. */
export const PROVIDERS: Provider[] = [
  { id: 'other', label: 'Other service', base: '', headers: [{ name: 'Authorization', value: '' }], hint: 'The service must take OpenTelemetry over HTTPS as JSON.' },
  { id: 'axiom', label: 'Axiom', base: 'https://api.axiom.co', headers: [{ name: 'Authorization', value: 'Bearer ' }, { name: 'X-Axiom-Dataset', value: '' }], hint: 'Put your API token behind “Bearer”, and the name of your dataset below it.' },
  { id: 'grafana', label: 'Grafana Cloud', base: 'https://otlp-gateway-REGION.grafana.net/otlp', headers: [{ name: 'Authorization', value: 'Basic ' }], hint: 'Grafana shows the region and the header under OpenTelemetry in your stack.' },
  { id: 'honeycomb', label: 'Honeycomb', base: 'https://api.honeycomb.io', headers: [{ name: 'x-honeycomb-team', value: '' }], hint: 'The value is the API key of your environment.' },
  { id: 'sentry', label: 'Sentry', base: 'https://HOST/api/PROJECT/integration/otlp', headers: [{ name: 'x-sentry-auth', value: 'sentry sentry_key=' }], hint: 'Sentry shows the address and the key under Client Keys in the settings of your project.' },
];
export const urlOf = (provider: string, kind: Kind) => {
  const base = PROVIDERS.find((p) => p.id === provider)?.base;
  return base ? `${base}/v1/${kind}` : '';
};

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ''; } };
/** Another server must not get the keys of the old one. */
export const movesAway = (from: string, to: string) => hostOf(from) !== hostOf(to);

export function nameProblem(name: string, taken: string[]) {
  if (!name) return 'Enter a name.';
  if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(name)) return 'The name needs at least two characters: small letters, digits and hyphens, with a letter or digit at both ends.';
  return taken.includes(name) ? 'There is already a destination with this name.' : null;
}

export function urlProblem(url: string) {
  if (!url) return 'Enter the address.';
  if (/REGION|HOST|PROJECT/.test(url)) return 'Replace the words in capital letters in the address with your own.';
  try {
    const { protocol, username, password } = new URL(url);
    if (protocol !== 'https:') return 'The address must start with https://.';
    return username || password ? 'Put the login into a header and not into the address, because everybody with access to this account can read the address.' : null;
  } catch { return 'This is not a complete address. An example is https://otel.example.com/v1/logs.'; }
}

/** The headers for Cloudflare, or what is wrong with them. Empty rows do not count. */
export function headersOf(rows: Header[]): { headers: Record<string, string>; problem: string | null } {
  const headers: Record<string, string> = {}, seen = new Set<string>();
  const fail = (problem: string) => ({ headers: {}, problem });
  for (const { name: typed, value } of rows) {
    const name = typed.trim(), text = value.trim();
    if (!name && !text) continue;
    if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name)) return fail(name ? `“${name}” cannot be the name of a header.` : 'Enter the name of each header.');
    if (seen.has(name.toLowerCase())) return fail(`The header ${name} is there twice.`);
    // The beginning that a provider asks for is not a key yet.
    if (!text || /^(bearer|basic|sentry sentry_key=)$/i.test(text)) return fail(`Enter the value for ${name}, or remove the header.`);
    if (/[^\t\x20-\x7e]/.test(text)) return fail(`The value for ${name} has characters that a header cannot have.`);
    seen.add(name.toLowerCase());
    headers[name] = text;
  }
  return { headers, problem: null };
}
