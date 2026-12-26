import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { toForm, type Form } from '../../src/renderer/src/lib/resource';
import { AS_SET, changeBody, changedElsewhere, differing, endReason, errorKinds, every, fileProblem, filesOf, gbMonths, hasSource, health, hostsProblem, isBuiltin, itemStatus, limitOf, limitText, lineTime, monthStart, optionProblem, publicHost, readAsked, rulesProblem, searchCost, searchOptions, summary, UPLOADS, waysOf, type Hit, type Instance } from '../../src/renderer/src/lib/ai-search';
import { CfError, explain } from '../../src/renderer/src/lib/errors';
import { fieldsFrom, fieldsProblem, FORMS, ownFields, type FormName } from '../../src/renderer/src/lib/ai-search-forms';

const instance = (extra: Partial<Instance> = {}): Instance => ({ id: 'help', type: 'web-crawler', source: 'https://help.example.com/', paused: false, ...extra });
const hit = (key: string, score: number): Hit => ({ id: `${key}-${score}`, text: 'words', score, item: { key } });

describe('what an instance is', () => {
  it('says what it reads', () => {
    expect(summary(instance())).toBe('Website, help.example.com');
    expect(summary(instance({ type: 'r2', source: 'media', paused: true }))).toBe('R2 bucket, media, paused');
    expect(summary(instance({ type: 'd1', source: '1111-2222' }))).toBe('D1 database');
    // Uploaded files have no runs, so they cannot be paused either.
    expect(summary(instance({ type: null, source: null, paused: true }))).toBe('Uploaded files');
    expect(hasSource(instance({ type: null, source: null }))).toBe(false);
  });
  it('puts the most important thing into one sentence', () => {
    expect(health(instance(), { completed: 0 })).toMatchObject({ tone: 'none', files: 0 });
    expect(health(instance(), { completed: 61, error: 0, skipped: 2 })).toMatchObject({ tone: 'good', files: 63, text: expect.stringContaining('2 files are left out') });
    expect(health(instance(), { completed: 1, queued: 1, error: 3 })).toMatchObject({ tone: 'busy', title: 'Indexing 1 file', text: '1 file can already be found.' });
    expect(health(instance(), { completed: 60, error: 3 }).tone).toBe('warn');
    expect(health(instance(), { completed: 2, error: 6 }).tone).toBe('bad');
    expect(health(instance({ paused: true }), { completed: 5 }).title).toContain('not picked up');
    expect(health(instance({ type: null, source: null, paused: true }), { completed: 5 })).toMatchObject({ tone: 'warn', title: 'This instance takes no new files', text: 'It is paused. 5 files can still be found.' });
    expect(health(instance(), { completed: 5, outdated: 1 }).title).toBe('1 file changed since the last run');
    // No figures is not zero files.
    expect(health(instance(), { degraded: true }).files).toBeNull();
  });
  it('lists reasons for errors, whatever Cloudflare sends as their value', () => {
    expect(errorKinds({ index_source_errors: { page_not_found: 2 }, file_embed_errors: { file_too_large: ['a', 'b', 'c'], other: {}, none: 0 } })).toEqual([{ name: 'Page not found', count: 2 }, { name: 'File too large', count: 3 }, { name: 'Other', count: null }]);
    expect(errorKinds({})).toEqual([]);
  });
  it('knows the states of a file, and those that it was never told about', () => {
    expect(itemStatus('error')).toEqual({ label: 'Failed', badge: 'error' });
    expect(itemStatus('frozen').label).toBe('frozen');
    expect([isBuiltin({ source_id: 'builtin' }), isBuiltin({ source_id: 'r2:media' }), isBuiltin({ source_id: null })]).toEqual([true, false, false]);
  });
  it('reads runs', () => {
    expect(endReason({ id: '1', source: 'user' })).toBe('Waiting');
    expect(endReason({ id: '1', source: 'user', started_at: '2026-12-01T00:00:00Z' })).toBe('Running');
    expect(endReason({ id: '1', source: 'user', started_at: 'x', ended_at: 'y', end_reason: 'sync_in_cooldown' })).toBe('Sync in cooldown');
    expect([lineTime(1_790_000_000), lineTime(1_790_000_000_000)]).toEqual([1_790_000_000_000, 1_790_000_000_000]);
  });
});

describe('files to upload', () => {
  it('know what is lost with the old file', () => expect([ownFields({ filename: 'a.md', folder: '', timestamp: 1, customer: 'acme' }), ownFields(null)]).toEqual([['customer'], []]));
  const MIB = 1024 * 1024;
  it.each([['notes.MD', false, 10], ['app.ts', false, 10], ['offer.pdf', false, 4], ['offer.pdf', true, 10], ['photo.png', true, 4], ['table.xlsx', false, 4], ['noending', false, 4]])('%s may have (OCR: %s) %i MiB', (name, ocr, most) => {
    expect(limitOf(name, ocr)).toBe(most * MIB);
    expect(fileProblem({ name, size: most * MIB }, ocr)).toBeNull();
    expect(fileProblem({ name, size: most * MIB + 1 }, ocr)).toContain(`${most} MiB`);
  });
  it('says what would help with a scan', () => expect(fileProblem({ name: 'scan.pdf', size: 6 * MIB }, false)).toContain('With text recognition'));
  it('refuses empty files and very long names', () => {
    expect(fileProblem({ name: 'a.txt', size: 0 }, false)).toContain('empty');
    expect(fileProblem({ name: `${'a'.repeat(130)}.txt`, size: 5 }, false)).toContain('128');
  });
  it('offers every kind once', () => expect(new Set(UPLOADS).size).toBe(UPLOADS.length));
});

describe('trying it', () => {
  it('sends only what differs from the settings', () => {
    expect(searchOptions(AS_SET)).toEqual({});
    expect(searchOptions({ ...AS_SET, way: 'keyword', results: '5', score: '0', rerank: 'off', rewrite: 'on' })).toEqual({ retrieval: { retrieval_type: 'keyword', max_num_results: 5, match_threshold: 0 }, reranking: { enabled: false }, query_rewrite: { enabled: true } });
  });
  it.each([['results', '0'], ['results', '51'], ['results', '2.5'], ['results', 'x'], ['score', '1.1'], ['score', '-1'], ['score', 'a']])('refuses %s = %s', (name, value) => expect(optionProblem({ ...AS_SET, [name]: value })).not.toBeNull());
  it('offers the ways that the index has', () => {
    expect(waysOf({})).toEqual(['vector']);
    expect(waysOf({ index_method: { vector: true, keyword: true } })).toEqual(['hybrid', 'vector', 'keyword']);
    expect(waysOf({ index_method: { vector: false, keyword: true } })).toEqual(['keyword']);
  });
  it('reads an answer, with and without an envelope', () => {
    const answer = { model: '@cf/a/b', choices: [{ message: { content: 'Hello' } }], chunks: [hit('a.md', 0.9)] };
    expect(readAsked(answer)).toMatchObject({ answer: 'Hello', model: '@cf/a/b', chunks: [{ score: 0.9 }] });
    expect(readAsked({ result: answer }).answer).toBe('Hello');
    expect(readAsked(null)).toEqual({ answer: '', model: undefined, chunks: [] });
  });
  it('names each file once, the best first', () => expect(filesOf([hit('a.md', 0.5), hit('b.md', 0.7), hit('a.md', 0.9)])).toEqual([{ key: 'a.md', score: 0.9, pieces: 2 }, { key: 'b.md', score: 0.7, pieces: 1 }]));
});

describe('changing settings', () => {
  const now = instance({ paused: true, source_params: { include_items: ['a/**'], prefix: 'x/', d1: undefined }, indexing_options: { use_ocr: true, keyword_tokenizer: 'trigram' }, public_endpoint_params: { enabled: true, custom_domains: ['search.example.com'], default_domain_enabled: false, authorized_hosts: null, rate_limit: { requests: 5, period_ms: 60_000, technique: 'sliding' } } });
  it('sends back what Cloudflare would otherwise forget', () => {
    expect(changeBody(now, { indexing_options: { file_summary: true } })).toEqual({ indexing_options: { use_ocr: true, keyword_tokenizer: 'trigram', file_summary: true } });
    expect(changeBody(now, { source_params: { exclude_items: ['b/**'] } })).toEqual({ source_params: { include_items: ['a/**'], prefix: 'x/', exclude_items: ['b/**'] } });
    // Domains are kept by not naming them, and an empty value would be refused.
    expect(changeBody(now, { public_endpoint_params: { search_endpoint: { disabled: true } } })).toEqual({ public_endpoint_params: { enabled: true, default_domain_enabled: false, rate_limit: { requests: 5, period_ms: 60_000, technique: 'sliding' }, search_endpoint: { disabled: true } } });
  });
  it('leaves single settings alone, and can empty one', () => expect(changeBody(now, { ai_gateway_id: null, max_num_results: 5 })).toEqual({ ai_gateway_id: null, max_num_results: 5 }));
  it('never writes over headers that it does not know', () => {
    const secret = instance({ source_params: { web_crawler: { parse_options: { include_headers: { Authorization: '' } } } } });
    expect(() => changeBody(secret, { source_params: { include_items: [] } })).toThrow('headers');
    expect(changeBody(secret, { paused: true })).toEqual({ paused: true });
  });
  it('notices a change by somebody else, but only where it matters', () => {
    const seen = instance({ max_num_results: 10, indexing_options: { use_ocr: false } });
    expect(changedElsewhere(seen, { ...seen, max_num_results: 20 }, { max_num_results: 5 })).toBe(true);
    expect(changedElsewhere(seen, { ...seen, max_num_results: 20 }, { paused: true })).toBe(false);
    expect(changedElsewhere(seen, { ...seen, indexing_options: { use_ocr: false, file_summary: true } }, { indexing_options: { use_ocr: true } })).toBe(false);
    expect(changedElsewhere(seen, { ...seen, indexing_options: { use_ocr: true } }, { indexing_options: { use_ocr: true } })).toBe(true);
  });
  it('sends nothing if nothing differs', () => {
    expect(differing(instance({ ai_search_model: null }), { ai_search_model: '', system_prompt_ai_search: '' })).toEqual({});
    expect(differing(instance(), { source_params: { include_items: [], exclude_items: [] }, custom_metadata: [] })).toEqual({});
    expect(differing(instance({ indexing_options: { use_ocr: true } }), { indexing_options: { use_ocr: true, keyword_tokenizer: 'trigram' }, paused: true })).toEqual({ indexing_options: { keyword_tokenizer: 'trigram' }, paused: true });
  });

  /** The form as it opens, with some of its fields changed. */
  const filled = (name: FormName, i: Instance, change: Form = {}) => ({ ...toForm(FORMS[name].fields, FORMS[name].start(i)), ...change });
  const settings = instance({ type: 'd1', source: 'id', source_params: { d1: { query: 'SELECT id FROM a' } }, sync_interval: 3600, chunk_size: 256, chunk_overlap: 10, index_method: { vector: true, keyword: true }, indexing_options: { keyword_tokenizer: 'porter' }, max_num_results: 10, score_threshold: 0.4, cache: true, cache_threshold: 'close_enough', cache_ttl: 172_800, ai_search_model: 'openai/gpt-5-mini', system_prompt_ai_search: 'Be short.', rewrite_query: true, rewrite_model: '', ai_gateway_id: 'shop' });
  it.each(Object.keys(FORMS) as FormName[])('the form “%s” changes nothing by itself', (name) => expect(differing(settings, FORMS[name].change(filled(name, settings), settings))).toEqual({}));
  const change = (name: FormName, form: Form) => differing(settings, FORMS[name].change(filled(name, settings, form), settings));
  it('turns forms into settings', () => {
    expect(change('interval', { every: '900' })).toEqual({ sync_interval: 900 });
    expect(change('rules', { only: '**/docs/**\n\n /blog/* ', not: '' })).toEqual({ source_params: { include_items: ['**/docs/**', '/blog/*'] } });
    expect(change('query', { query: 'select id, title from a' })).toEqual({ source_params: { d1: { query: 'select id, title from a' } } });
    expect(change('ways', { way: 'vector' })).toEqual({ index_method: { vector: true, keyword: false } });
    expect(change('ways', { cut: 'trigram' })).toEqual({ indexing_options: { keyword_tokenizer: 'trigram' } });
    expect(change('pieces', { size: '512' })).toEqual({ chunk_size: 512 });
    expect(change('results', { most: '50', score: '0' })).toEqual({ max_num_results: 50, score_threshold: 0 });
    expect(change('answer', { model: '' })).toEqual({ ai_search_model: '' });
    expect(change('answer', { model: 'own', model_own: 'anthropic/claude-x ' })).toEqual({ ai_search_model: 'anthropic/claude-x' });
    expect(change('rewrite', { on: false })).toEqual({ rewrite_query: false });
    expect(change('cache', { time: '600', like: 'anything_goes' })).toEqual({ cache_threshold: 'anything_goes', cache_ttl: 600 });
    expect(change('gateway', { gateway: '' })).toEqual({ ai_gateway_id: null });
  });
  it.each([['rules', { only: 'a b' }], ['rules', { not: 'a b c d e f g h i j k'.replace(/ /g, '\n') }], ['query', { query: 'DROP TABLE a' }], ['pieces', { size: '63' }], ['pieces', { overlap: '31' }], ['results', { most: '0' }], ['results', { score: '' }], ['answer', { model: 'own', model_own: 'gpt' }]] as [FormName, Form][])('refuses “%s” with %j', (name, form) => expect(() => change(name, form)).toThrow());
  it('checks the fields of files', () => {
    const field = (field_name: string) => ({ field_name, data_type: 'text' as const });
    expect(fieldsProblem([field('category'), field('version')])).toBeNull();
    for (const list of [[field('')], [field('Folder')], [field('a'), field('A')], [field('x'.repeat(65))]]) expect(fieldsProblem(list)).not.toBeNull();
    expect(fieldsFrom('d1')).toContain('meta_');
    expect(fieldsFrom(null)).toContain('uploads');
  });
  it('checks rules and says how often it looks', () => {
    expect(rulesProblem(['**/docs/**', '/a?b=1&c=%20'])).toBeNull();
    expect(rulesProblem(['*.{md,txt}'])).toContain('*.{md,txt}');
    expect([every(3600), every(), every(900), every(5)]).toEqual(['Every hour', 'Every 24 hours', 'Every 15 minutes', 'Every 5 seconds']);
  });
});

describe('the public address', () => {
  it('uses the own domain first', () => {
    expect(publicHost(instance({ public_endpoint_id: 'abc', public_endpoint_params: { enabled: true, custom_domains: null } }))).toBe('abc.search.ai.cloudflare.com');
    expect(publicHost(instance({ public_endpoint_id: 'abc', public_endpoint_params: { enabled: true, custom_domains: ['search.example.com'] } }))).toBe('search.example.com');
    expect(publicHost(instance())).toBeNull();
  });
  it('writes the limit', () => {
    expect(limitText()).toBe('120 requests in a minute');
    expect(limitText({ requests: 1000, period_ms: 3_600_000 })).toBe('1,000 requests in an hour');
    expect(limitText({ requests: 7, period_ms: 300_000 })).toBe('7 requests in 5 minutes');
  });
  it('takes only names of hosts', () => {
    expect(hostsProblem(['www.example.com', '*.example.com', 'localhost:3000', 'example.com:8443'])).toBeNull();
    for (const wrong of ['https://example.com', 'example.com/a', 'example', 'a b.com', '*.com*']) expect(hostsProblem([wrong]), wrong).toContain(wrong);
  });
});

describe('what it costs', () => {
  const none = { tokens: 0, images: 0, storage: 0, semantic: 0, words: 0 };
  it('is free up to the monthly part', () => expect(searchCost({ tokens: 5e6, images: 0, storage: 10, semantic: 1000, words: 1000 })).toBe(0));
  it('adds what is beyond', () => {
    expect(searchCost({ ...none, semantic: 3000 })).toBeCloseTo(1.5);
    expect(searchCost({ ...none, words: 11_000 })).toBeCloseTo(1);
    expect(searchCost({ ...none, storage: 12 })).toBeCloseTo(4);
    expect(searchCost({ ...none, tokens: 7e6 })).toBeCloseTo(1.5);
    // Text uses up the free tokens first, then images.
    expect(searchCost({ ...none, tokens: 4e6, images: 3e6 })).toBeCloseTo(1);
  });
  it('counts storage by the month, and months by UTC', () => {
    expect(gbMonths(10e9 * 24 * 30)).toBeCloseTo(10);
    expect(monthStart(Date.parse('2026-12-31T23:59:00Z'))).toBe('2026-12-01');
  });
});

describe('errors of AI Search', () => {
  it('says in a sentence what a word of Cloudflare means', () => {
    expect(explain(new CfError([{ code: 7020, message: 'sync_in_cooldown' }], 429))).toContain('less than 30 seconds ago');
    expect(explain(new CfError([{ code: 7013, message: 'max_instances_reached' }], 429))).toContain('Delete one');
  });
  it('leaves everything else as it is, and keeps the word for the app', () => {
    expect(new CfError([{ code: 1, message: 'internal_error' }], 500).message).toBe('internal_error');
    expect(new CfError([{ code: 7042, message: 'item_key_already_exist' }], 409).errors[0].message).toBe('item_key_already_exist');
  });
});

describe('namespaces', () => {
  it('can be deleted, apart from the default one', () => {
    const { remove } = SECTIONS['ai-search'][0];
    expect([remove!.when!({ name: 'default' }), remove!.when!({ name: 'help-centre' })]).toEqual([false, true]);
    // Cloudflare refuses it as long as something is inside.
    expect(remove!.warning).toContain('delete its instances first');
  });
});
