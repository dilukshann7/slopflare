/** Brand Protection: other people's domains and pages that look like yours. Their addresses are shown as text and never opened. */
import type { Resource, Row } from '../lib/resource.ts';

const API = 'cloudforce-one/v2/brand-protection';
const NEEDS = 'Intel';
const COMMON = { needs: NEEDS, dashboard: 'security-center/brand-protection' };
const OFFER = { title: 'Your account has no Brand Protection', text: 'Brand Protection looks for websites that copy your brand. It is part of the Enterprise plan.' };
export const LOGOS = `${API}/logo/queries`;

const nameMatches = (watch: Row): Resource => ({
  id: 'domains', title: 'Similar domains', noun: 'domain', about: 'Cloudflare has not seen a domain that looks like these words.', ...COMMON,
  path: `${API}/queries/${encodeURIComponent(watch.query_id ?? watch.id)}/matches`, listPath: `${API}/domain/matches`, query: { query_id: watch.query_id ?? watch.id, include_domain_id: 'true' }, at: 'matches', paging: 'offset', perPage: 50, max: 500, key: 'domain_id', name: 'domain',
  columns: [{ label: 'Domain', path: 'domain', as: 'mono' }, { label: 'Similarity', path: 'quality', labels: { high: 'High', low: 'Low' } }, { label: 'Registrar', path: 'registrar' }, { label: 'Found', path: 'first_seen', as: 'date' }, { label: 'State', path: 'dismissed', labels: { true: 'Dismissed', false: 'Open' } }],
  actions: [
    { label: 'Dismiss', icon: 'dismiss', path: '{domain_id}/dismiss', done: 'Dismissed', when: (r) => r.dismissed !== true },
    { label: 'Open again', icon: 'refresh', path: '{domain_id}/undismiss', done: 'Opened again', when: (r) => r.dismissed === true },
  ],
});

const words = (body: Row) => JSON.stringify((body.string_matches ?? []).map((m: Row) => m.pattern));
function namesBody(body: Row): Row {
  const list: Row[] = body.string_matches ?? [];
  if (list.length > 100) throw new Error('Cloudflare takes up to 100 words. Add another watched name for more.');
  if (list.some((m) => m.pattern.length > 200)) throw new Error('A word can have up to 200 characters.');
  return body;
}
const names: Resource = {
  id: 'watched', title: 'Watched names', noun: 'watched name', about: 'Cloudflare tells you about new domains that look like the name of your brand. You may only watch brands that are yours.', ...COMMON, offer: OFFER,
  path: `${API}/domain/queries`, paging: 'none', key: 'query_id', name: 'query_tag',
  // Answers name these three differently than requests.
  tidy: (r) => { r.tag = r.query_tag; r.string_matches = r.parameters?.string_matches; r.scan_matches = r.scan; },
  columns: [{ label: 'Name', path: 'query_tag' }, { label: 'Words', path: 'parameters.string_matches.*.pattern', as: 'list' }, { label: 'Added', path: 'created', as: 'date' }, { label: 'Changed', path: 'updated', as: 'date' }],
  fields: [
    { path: 'tag', label: 'Name', placeholder: 'My shop', hint: 'Only for you. Each one can be used once.' },
    { path: 'string_matches', label: 'Words to look for, one per line', type: 'lines', placeholder: 'myshop\nmy-shop', hint: 'Cloudflare also finds typos and letters that look alike.', to: (list: string[]) => list.map((pattern) => ({ pattern })), back: (list: Row[]) => list.map((m) => m.pattern).join('\n') },
  ],
  create: { prepare: namesBody, note: 'Cloudflare also searches the last seven days. The first results can take a while.' },
  // Without the last one, Cloudflare sets it back to its default.
  edit: { method: 'PATCH', keep: ['tag', 'string_matches', 'scan_matches'], prepare: namesBody, confirm: (body, row) => (row && words(body) !== words(row) ? 'With other words, Cloudflare starts a new list of similar domains. The list of now is lost.' : undefined) },
  remove: { warning: 'Cloudflare stops looking for these words. The list of similar domains is lost.' },
  child: nameMatches,
};

const percent = (share: unknown) => (typeof share === 'number' ? `${Math.round(share * 100)}%` : share);
const logoMatches = (logo: Row): Resource => ({
  id: 'pages', title: 'Similar pictures', noun: 'match', about: 'Cloudflare has not seen a picture that looks like this logo.', ...COMMON, path: `${API}/logo/matches`, query: { query_id: logo.id }, at: 'matches', paging: 'offset', perPage: 50, max: 500, key: 'id', name: 'domain',
  tidy: (r) => { r.similarity_score = percent(r.similarity_score); },
  columns: [{ label: 'Domain', path: 'domain', as: 'mono' }, { label: 'Similarity', path: 'similarity_score' }, { label: 'Registrar', path: 'registrar' }, { label: 'Found', path: 'matched_at', as: 'date' }],
});
const logos: Resource = {
  id: 'logos', title: 'Watched logos', noun: 'watched logo', about: 'Cloudflare looks for this picture on other websites. You may only watch logos that are yours.', ...COMMON, offer: OFFER, path: LOGOS, paging: 'none', key: 'id', name: 'tag',
  hide: ['r2_path'],
  tidy: (r) => { r.similarity_threshold = percent(r.similarity_threshold); },
  columns: [{ label: 'Name', path: 'tag' }, { label: 'Least similarity', path: 'similarity_threshold' }, { label: 'Added', path: 'uploaded_at', as: 'date' }],
  remove: { warning: 'Cloudflare stops looking for this logo, and deletes everything that it found.' },
  child: logoMatches,
};

export const brand: Resource[] = [names, logos];
