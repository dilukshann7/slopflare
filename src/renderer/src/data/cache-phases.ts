import { DIRECTIVES, kindOfDirective, queryKey, readQueryKey, statusLines, statusProblem, statusTimes, varyHeaders, varyLines, varyProblem, type QueryKey } from '../lib/cache-rules.ts';
import type { Field, Form, Row } from '../lib/resource.ts';
import type { Phase } from './phases.ts';

/** Cache rules, which look at a request, and cache response rules, which look at what the server answered. */

const P = 'action_parameters.';
const text = String as never, isTrue = ((v: string) => v === 'true') as never;
const params = (rule: Row): Row => (rule.action_parameters ??= {});
const cached = (f: Form) => f[`${P}cache`] !== 'false';
/** Left empty, the setting of the domain counts. */
const pick = (path: string, label: string, options: [string, string][], more: Partial<Field> = {}): Field => ({ path: P + path, label, type: 'select', options, optional: true, placeholder: 'Leave as it is', ...more });
const onOff = (path: string, label: string, hint?: string, [on, off] = ['On', 'Off']): Field => pick(path, label, [['true', on], ['false', off]], { to: isTrue, back: text, hint, when: cached });
const names = (path: string, label: string, placeholder: string, hint?: string): Field => ({ path: P + path, label, type: 'lines', placeholder, hint, optional: true, when: cached });

const STATUS = `${P}edge_ttl.status_code_ttl`, VARY = `${P}vary.default.action`, VARY_HEADERS = `${P}vary.headers`, PORTS = `${P}additional_cacheable_ports`;
/** What only makes sense for answers that are cached. It goes when a rule is changed to "never". */
const FOR_COPIES = ['edge_ttl', 'cache_key', 'serve_stale', 'vary', 'cache_reserve', 'origin_range_requests', 'additional_cacheable_ports'];
const KNOWN = ['cache', 'browser_ttl', 'respect_strong_etags', 'origin_error_page_passthru', 'origin_cache_control', 'read_timeout', ...FOR_COPIES];

const COUNTS: [string, string] = ['Counts', 'Does not count'];
const KEY_FIELDS: Field[] = [
  onOff('cache_key.ignore_query_strings_order', 'Order in the query string', '?a=1&b=2 and ?b=2&a=1 are the same page', ['Does not matter', 'Matters']),
  onOff('cache_key.cache_by_device_type', 'Phones, tablets and computers', 'For sites that send them different pages', ['Get copies of their own', 'Share a copy']),
  onOff('cache_key.cache_deception_armor', 'Cache deception armor', 'Stores nothing if the content does not fit the file extension in the address. This stops a trick to steal private pages.'),
  { path: 'query', label: 'Query string', type: 'select', options: [['none', 'Is ignored'], ['only', 'Only some parameters count'], ['except', 'Some parameters are ignored'], ['all', 'Every parameter counts']], optional: true, placeholder: 'Leave as it is', hint: 'Ignoring all of it needs a paid plan, the others Enterprise', when: cached },
  { path: 'queryList', label: 'Parameters', type: 'lines', placeholder: 'page', hint: 'Commas separate them', when: (f) => cached(f) && (f.query === 'only' || f.query === 'except') },
];
const OWN_KEY_FIELDS: Field[] = [
  names('cache_key.custom_key.header.include', 'Headers', 'x-shop-version', 'Each value gets its own copy'), names('cache_key.custom_key.header.check_presence', 'Headers, if sent', 'x-preview', 'With or without, not which value'),
  names('cache_key.custom_key.cookie.include', 'Cookies', 'currency', 'Each value gets its own copy'), names('cache_key.custom_key.cookie.check_presence', 'Cookies, if sent', 'signed_in', 'With or without, not which value'),
  onOff('cache_key.custom_key.user.device_type', 'Type of device', undefined, COUNTS), onOff('cache_key.custom_key.user.geo', 'Country', undefined, COUNTS), onOff('cache_key.custom_key.user.lang', 'Language', undefined, COUNTS),
  onOff('cache_key.custom_key.header.exclude_origin', 'Header “Origin”', undefined, ['Does not count', 'Counts']),
  pick('cache_key.custom_key.host.resolved', 'Hostname', [['false', 'That of the visitor'], ['true', 'That of your server']], { to: isTrue, back: text, when: cached }),
];
const VARY_FIELDS: Field[] = [
  pick('vary.default.action', 'If your server sends Vary', [['bypass', 'Do not cache'], ['normalize', 'Own copies by meaning'], ['passthrough', 'Own copies by exact value']], { placeholder: 'Leave as it is', when: cached }),
  { path: VARY_HEADERS, label: 'Headers with a choice of their own', type: 'lines', optional: true, to: varyHeaders as never, back: ((v: Record<string, Row>) => varyLines(v).join('\n')) as never, when: (f) => cached(f) && !!f[VARY] },
];
const FRESH_FIELDS: Field[] = [
  onOff('serve_stale.disable_stale_while_updating', 'While a new copy loads', undefined, ['Visitors wait for it', 'Visitors get the old one']),
  pick('respect_strong_etags', 'ETags of your server', [['true', 'Stay strong'], ['false', 'Become weak']], { to: isTrue, back: text, hint: 'Strong ones promise that a copy is the same to the last byte' }),
  pick('origin_error_page_passthru', 'Error pages of your server', [['true', 'Are shown'], ['false', 'Are replaced by those of Cloudflare']], { to: isTrue, back: text }),
  pick('origin_cache_control', 'Cache-Control of your server', [['true', 'Is followed strictly'], ['false', 'Is followed loosely']], { to: isTrue, back: text, hint: 'Only Enterprise can change this' }),
  { path: `${P}read_timeout`, label: 'Wait for your server, in seconds', type: 'number', optional: true, placeholder: '100', hint: 'From 100 to 6000. Enterprise plan' },
];
const SIZE_FIELDS: Field[] = [
  onOff('cache_reserve.eligible', 'Cache Reserve', 'Works only while Cache Reserve is on, which costs extra', ['Stores these files', 'Does not store them']),
  { path: `${P}cache_reserve.minimum_file_size`, label: 'Only files from this size, in bytes', type: 'number', optional: true, placeholder: '100000', when: (f) => cached(f) && f[`${P}cache_reserve.eligible`] === 'true' },
  pick('origin_range_requests.mode', 'Large files from your server', [['on', 'In parts'], ['off', 'In one piece'], ['default', 'As Cloudflare chooses']], { hint: 'Your server has to support range requests', when: cached }),
  { path: PORTS, label: 'Also cache on these ports', type: 'lines', optional: true, placeholder: '8443', hint: 'One per line. The usual ports need no rule.', to: ((v: string[]) => v.map(Number)) as never, when: cached },
];
const paths = (fields: Field[]) => fields.map((f) => f.path);

const word = (value: unknown, on: string, off = '') => (value === true ? on : value === false ? off : '');
/** What a cache rule sets besides whether and how long. */
function extras(p: Row): string[] {
  const key = p.cache_key ?? {}, custom = key.custom_key ?? {}, times = p.edge_ttl?.status_code_ttl?.length ?? 0;
  const by = [readQueryKey(custom.query_string).query && 'query string', custom.header && 'headers', custom.cookie && 'cookies', custom.user && 'visitor', custom.host && 'hostname'].filter(Boolean);
  return [
    times && `${times} ${times === 1 ? 'time' : 'times'} by status code`, word(key.ignore_query_strings_order, 'any order of the query string'), word(key.cache_by_device_type, 'own copy for each kind of device'), word(key.cache_deception_armor, 'cache deception armor'), by.length && `own copies by ${by.join(', ')}`,
    p.vary && 'own copies by Vary', word(p.serve_stale?.disable_stale_while_updating, 'no old copies while updating'), word(p.respect_strong_etags, 'strong ETags', 'weak ETags'), word(p.origin_error_page_passthru, 'error pages of your server', 'error pages of Cloudflare'), word(p.origin_cache_control, 'strict Cache-Control', 'loose Cache-Control'),
    p.read_timeout && `waits ${p.read_timeout} seconds`, word(p.cache_reserve?.eligible, 'Cache Reserve', 'not in Cache Reserve'), p.origin_range_requests?.mode === 'on' && 'large files in parts', p.origin_range_requests?.mode === 'off' && 'large files in one piece', p.additional_cacheable_ports?.length && `also on port ${p.additional_cacheable_ports.join(', ')}`,
  ].filter((t): t is string => !!t);
}

export const cacheRules = (span: (seconds: number) => string, actionName: (rule: Row) => string): Phase => ({
  id: 'cache', phase: 'http_request_cache_settings', title: 'Cache rules', about: 'Decide what is cached and for how long.', where: 'rules', action: 'set_cache_settings', needs: 'Cache Settings',
  fields: [
    { path: `${P}cache`, label: 'Matching requests', type: 'select', options: [['true', 'Can be cached'], ['false', 'Are never cached']], value: 'true', optional: true, to: isTrue, back: text },
    { path: `${P}edge_ttl.mode`, label: 'Keep at Cloudflare', type: 'select', options: [['respect_origin', 'As long as your server says, or the default'], ['bypass_by_default', 'Only if your server says how long'], ['override_origin', 'For a fixed time']], optional: true, when: cached },
    { path: `${P}edge_ttl.default`, label: 'Time at Cloudflare, in seconds', type: 'number', placeholder: '86400', when: (f) => cached(f) && f[`${P}edge_ttl.mode`] === 'override_origin' },
    { path: `${P}browser_ttl.mode`, label: 'Keep in browsers', type: 'select', options: [['respect_origin', 'As long as your server says'], ['bypass_by_default', 'Only if your server says how long'], ['override_origin', 'For a fixed time'], ['bypass', 'Never']], optional: true },
    { path: `${P}browser_ttl.default`, label: 'Time in browsers, in seconds', type: 'number', placeholder: '14400', when: (f) => f[`${P}browser_ttl.mode`] === 'override_origin' },
    { path: STATUS, label: 'Times by status code', type: 'lines', optional: true, to: ((lines: string[]) => statusTimes(lines)) as never, back: ((v: Row[]) => statusLines(v).join('\n')) as never, when: cached },
    ...KEY_FIELDS, ...OWN_KEY_FIELDS, ...VARY_FIELDS, ...FRESH_FIELDS, ...SIZE_FIELDS,
  ],
  groups: [
    { title: 'Other times for some status codes', about: 'For example, keep “404 Not found” for a minute, and errors of your server not at all.', paths: [STATUS] },
    { title: 'Who gets the same copy', about: 'Requests that differ only in something that does not count get the same copy. This is the cache key.', paths: paths(KEY_FIELDS) },
    { title: 'More that makes a copy of its own (Enterprise)', about: 'Only the Enterprise plan can use this part of the cache key. Commas separate several names.', paths: paths(OWN_KEY_FIELDS) },
    { title: 'Pages that depend on a header (Vary)', about: 'For addresses with several versions, such as languages. Your server has to name the header in its Vary header. A header in the list below has its own choice.', paths: paths(VARY_FIELDS) },
    { title: 'Old copies, errors and your server', paths: paths(FRESH_FIELDS) },
    { title: 'Large files and ports', paths: paths(SIZE_FIELDS) },
  ],
  read: (rule) => [{ ...rule, ...readQueryKey(rule.action_parameters?.cache_key?.custom_key?.query_string) }],
  write: (rule, [form], old) => {
    const to = params(rule);
    if (to.cache === false && old?.action_parameters?.cache !== false) for (const name of FOR_COPIES) delete to[name];
    if (cached(form)) {
      const list = String(form.queryList ?? '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean), before = readQueryKey(to.cache_key?.custom_key?.query_string);
      if (form.query !== before.query || (['only', 'except'].includes(before.query) && list.join('\n') !== before.queryList.join('\n'))) {
        const next = queryKey(form.query as QueryKey, list), key = (to.cache_key ??= {}), custom = (key.custom_key ??= {});
        if (next) custom.query_string = next;
        else delete custom.query_string;
        if (!Object.keys(custom).length) delete key.custom_key;
        if (!Object.keys(key).length) delete to.cache_key;
      }
      // Cloudflare needs the general choice as soon as one header has its own.
      if (!to.vary?.default) delete to.vary;
      if (to.cache_reserve?.eligible === undefined) delete to.cache_reserve;
    }
    for (const name of ['edge_ttl', 'browser_ttl']) {
      if (!to[name]) continue;
      if (to[name].mode !== 'override_origin') delete to[name].default;
      // The mode is required as soon as anything else is set, such as times per status code.
      if (!to[name].mode) { if (Object.keys(to[name]).length) to[name].mode = 'respect_origin'; else delete to[name]; }
    }
  },
  check: ([f]) => {
    if (Object.values(f).every((v) => !v)) return 'Change at least one setting.';
    const split = (path: string) => String(f[path] ?? '').split('\n').filter(Boolean), ports = split(PORTS).flatMap((l) => l.split(',')).map((p) => p.trim()).filter(Boolean), wait = String(f[`${P}read_timeout`]).trim();
    if (ports.some((p) => !/^\d+$/.test(p) || Number(p) < 1 || Number(p) > 65_535)) return 'A port is a whole number from 1 to 65535.';
    if (wait && !(/^\d+$/.test(wait) && Number(wait) >= 100 && Number(wait) <= 6000)) return 'The time to wait for your server must be from 100 to 6000 seconds.';
    return cached(f) ? statusProblem(split(STATUS)) ?? (f[VARY] ? varyProblem(split(VARY_HEADERS)) : null) : null;
  },
  fits: (rule) => KNOWN.some((k) => rule.action_parameters?.[k] !== undefined),
  tell: (rule) => {
    const p = rule.action_parameters ?? {}, { cache, edge_ttl: edge, browser_ttl: browser } = p;
    const parts = [cache === false ? 'Never cached' : cache ? 'Can be cached' : '', edge?.mode === 'override_origin' ? `${span(edge.default ?? 0)} at Cloudflare` : '', browser?.mode === 'override_origin' ? `${span(browser.default ?? 0)} in browsers` : '', ...extras(p)].filter(Boolean).join(', ');
    return parts ? parts[0].toUpperCase() + parts.slice(1) : actionName(rule);
  },
});

/* ---------- After the server has answered ---------- */

const STRIP: [string, string][] = [['strip_set_cookie', 'Set-Cookie, which keeps pages out of the cache'], ['strip_etags', 'ETag'], ['strip_last_modified', 'Last-Modified']];
const STRIP_NAMES: Record<string, string> = { strip_set_cookie: 'Set-Cookie', strip_etags: 'ETag', strip_last_modified: 'Last-Modified' };
const strips = (f: Form) => f.action === 'set_cache_settings', tags = (f: Form) => f.action === 'set_cache_tags', directs = (f: Form) => f.action === 'set_cache_control', sets = (f: Form) => directs(f) && f.change === 'set';
const lines = (value: Form[string]) => String(value ?? '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
const OPERATIONS: Record<string, string> = { add: 'Add', remove: 'Remove', set: 'Replace with' };

export const cacheResponseRules = (span: (seconds: number) => string, actionName: (rule: Row) => string): Phase => ({
  id: 'cache-responses', phase: 'http_response_cache_settings', title: 'Cache response rules', about: 'Change what your server answered before Cloudflare caches it, for example remove a cookie that keeps pages out of the cache.', where: 'rules', needs: 'Cache Settings',
  hint: 'These rules win over cache rules and over what your server says.',
  fields: [
    { path: 'action', label: 'Change', type: 'select', options: [['set_cache_settings', 'Remove headers'], ['set_cache_control', 'How long it is kept'], ['set_cache_tags', 'Cache tags']], value: 'set_cache_settings' },
    { path: 'strip', label: 'Headers to remove before caching', type: 'checks', options: STRIP, value: ['strip_set_cookie'], when: strips },
    { path: `${P}operation`, label: 'Tags', type: 'select', options: [['add', 'Add these'], ['remove', 'Remove these'], ['set', 'Replace all with these']], value: 'add', when: tags },
    { path: 'by', label: 'Tags are', type: 'select', options: [['values', 'Written here'], ['expression', 'Built from the answer']], value: 'values', when: tags },
    { path: `${P}values`, label: 'Cache tags', type: 'lines', placeholder: 'product-42', hint: 'One per line, without spaces. At most 25.', when: (f) => tags(f) && f.by === 'values' },
    { path: `${P}expression`, label: 'Expression', type: 'area', placeholder: 'split(http.response.headers["surrogate-keys"][0], ",", 128)', when: (f) => tags(f) && f.by === 'expression' },
    { path: 'directive', label: 'Rule for copies', type: 'select', options: DIRECTIVES.map(([id, label]) => [id, label]), value: 's-maxage', when: directs },
    { path: 'change', label: 'Change', type: 'select', options: [['set', 'Set'], ['remove', 'Remove']], value: 'set', when: directs },
    { path: 'seconds', label: 'Seconds', type: 'number', value: '3600', when: (f) => sets(f) && kindOfDirective(f.directive) === 'time' },
    { path: 'qualifiers', label: 'Only these headers', type: 'lines', placeholder: 'x-user-id', optional: true, when: (f) => sets(f) && kindOfDirective(f.directive) === 'names' },
    { path: 'quiet', label: 'Only for Cloudflare. Browsers still get what your server said.', type: 'switch', when: directs },
  ],
  head: ['action'],
  many: (first) => (directs(first) ? 'Another change' : undefined),
  read: (rule) => {
    const p = rule.action_parameters ?? {};
    if (rule.action === 'set_cache_control' && Object.keys(p).length) return Object.entries(p as Record<string, Row>).map(([directive, d]) => ({ action: rule.action, directive, change: d.operation, seconds: d.value, qualifiers: d.qualifiers, quiet: d.cloudflare_only === true }));
    return [{ ...rule, strip: STRIP.map(([id]) => id).filter((id) => p[id] === true), by: p.expression !== undefined ? 'expression' : 'values' }];
  },
  write: (rule, forms, old) => {
    const [form] = forms, to = params(rule), before: Row = (old?.action === rule.action && old?.action_parameters) || {};
    if (strips(form)) for (const [id] of STRIP) { if ((form.strip as string[]).includes(id)) to[id] = true; else if (before[id] === false) to[id] = false; else delete to[id]; }
    if (tags(form)) delete to[form.by === 'values' ? 'expression' : 'values'];
    if (!directs(form)) return;
    rule.action_parameters = Object.fromEntries(forms.map((f) => {
      const id = String(f.directive), kind = kindOfDirective(id), same: Row | undefined = before[id]?.operation === f.change ? before[id] : undefined, names = lines(f.qualifiers);
      const next: Row = { ...same, operation: f.change };
      if (sets(f) && kind === 'time') next.value = Number(f.seconds);
      if (sets(f) && kind === 'names') { if (names.length) next.qualifiers = names; else if (next.qualifiers?.length) delete next.qualifiers; }
      if (f.quiet || same?.cloudflare_only !== undefined) next.cloudflare_only = f.quiet === true;
      return [id, next];
    }));
  },
  check: (forms) => {
    const [form] = forms;
    if (tags(form) && form.by === 'values') {
      const list = lines(form[`${P}values`]), bad = list.find((t) => !/^[\x21-\x7e]{1,100}$/.test(t));
      return bad ? `“${bad}” cannot be a cache tag. Use at most 100 letters, numbers and signs, without spaces.` : list.length > 25 ? 'Cloudflare takes at most 25 tags in one rule.' : null;
    }
    if (!directs(form)) return null;
    const used = forms.map((f) => String(f.directive)), twice = used.find((d, i) => used.indexOf(d) !== i), wrong = forms.find((f) => sets(f) && kindOfDirective(f.directive) === 'time' && !/^\d+$/.test(String(f.seconds).trim()));
    return twice ? `“${twice}” is listed twice.` : wrong ? 'Seconds must be a whole number.' : null;
  },
  fits: (rule) => {
    const p = rule.action_parameters ?? {};
    return rule.action === 'set_cache_control' ? Object.keys(p).length > 0 && Object.keys(p).every(kindOfDirective) : rule.action === 'set_cache_tags' ? !!p.operation : STRIP.some(([id]) => p[id] !== undefined);
  },
  tell: (rule) => {
    const p = rule.action_parameters ?? {};
    if (rule.action === 'set_cache_control') return Object.entries(p as Record<string, Row>).map(([id, d]) => `${d.operation === 'remove' ? 'Remove' : 'Set'} ${id}${d.value === undefined ? '' : ` to ${span(d.value)}`}`).join(', ') || actionName(rule);
    if (rule.action === 'set_cache_tags') return p.operation ? `${OPERATIONS[p.operation] ?? p.operation} ${p.values ? `the tags ${p.values.join(', ')}` : 'tags from the answer'}` : actionName(rule);
    const gone = STRIP.filter(([id]) => p[id] === true).map(([id]) => STRIP_NAMES[id]);
    return gone.length ? `Remove ${gone.join(', ')}` : actionName(rule);
  },
});
