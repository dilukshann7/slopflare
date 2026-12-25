// Block pages, tags, the look of the login page, signing keys and sessions of Zero Trust.
import { KEYS, ORGANIZATION, PAGES, TAGS } from '../access.mjs';
import { SEEDS } from '../seeds.mjs';

export default async function ({ is, A, body, db, ok, fail, paged, hex, daysAgo }) {
  const s = (db.access ??= { organization: structuredClone(ORGANIZATION), keys: { ...KEYS }, ended: [], made: 0 });
  if (db.ai?.zeroTrust === false || !db.products) return false;
  const rows = (path, seeds) => { if (!db.products.has(path)) db.products.set(path, structuredClone(seeds)); return db.products.get(path); };
  const apps = () => rows('access/apps', SEEDS['access/apps']);
  const done = (value) => { ok(value); return true; };
  const no = (status, code, message) => { fail(status, code, message); return true; };
  let m;

  if (is(`GET ${A}/access/organizations`)) return done(s.organization);
  if (is(`PATCH ${A}/access/organizations`)) { Object.assign(s.organization, body); return done(s.organization); }
  if (is(`POST ${A}/access/organizations/revoke_user`)) {
    if (!body.email) return no(400, 12130, 'access.api.error.invalid_request: email is required');
    s.ended.push(body.email);
    return done(true);
  }
  if ((m = is(`GET ${A}/access/users/([\\w-]+)/active_sessions`))) {
    const person = rows('access/users', SEEDS['access/users']).find((u) => u.id === m[2]), now = Math.floor(Date.now() / 1000);
    if (!person?.access_seat || s.ended.includes(person.email)) return done([]);
    const entry = (n, hours, names) => ({ name: `${person.id}|${hex(`nonce ${n}`).slice(0, 16)}`, expiration: now + (24 - hours) * 3600, metadata: { iat: now - hours * 3600, expires: now + (24 - hours) * 3600, ttl: 86_400, nonce: hex(`nonce ${n}`).slice(0, 16), apps: Object.fromEntries(names.map((name) => [hex(`aud ${name}`), { name, hostname: `${name.toLowerCase().replace(/\W+/g, '-')}.example.com`, type: 'self_hosted', uid: hex(name) }])) } });
    return done([entry(1, 2, ['Admin panel', 'Internal wiki']), entry(2, 20, ['Internal wiki'])]);
  }
  if (is(`GET ${A}/access/keys`)) return done(s.keys);
  if (is(`PUT ${A}/access/keys`)) {
    if (!(body.key_rotation_interval_days >= 21 && body.key_rotation_interval_days <= 365)) return no(400, 12130, 'access.api.error.invalid_request: key_rotation_interval_days must be between 21 and 365');
    return done(Object.assign(s.keys, body, { days_until_next_rotation: Math.max(0, body.key_rotation_interval_days - 25) }));
  }
  if (is(`POST ${A}/access/keys/rotate`)) return done(Object.assign(s.keys, { last_key_rotation_at: daysAgo(0), days_until_next_rotation: s.keys.key_rotation_interval_days }));

  const pages = () => rows('access/custom_pages', PAGES);
  const counted = (p) => ({ ...p, app_count: apps().filter((app) => app.custom_pages?.includes(p.uid)).length });
  if (is(`GET ${A}/access/custom_pages`)) {
    if (s.free) return no(403, 12500, 'access.api.error.feature_not_available: custom pages are not available on your plan');
    paged(pages().map(({ custom_html, ...p }) => counted(p)));
    return true;
  }
  if (is(`POST ${A}/access/custom_pages/validate`)) {
    const find = (message, tier = 'html') => ({ tier, message });
    const errors = [...(/\{%-?\s*if\b/.test(body.template) && !/\{%-?\s*endif\b/.test(body.template) ? [find('tag {% if %} is not closed', 'liquid')] : []), ...(/<script/i.test(body.template) ? [find('<script> elements are not allowed')] : [])];
    return done({ errors, warnings: /<title>/i.test(body.template) ? [] : [find('The page has no <title>.')], page_type: body.type, version: body.version ?? 2 });
  }
  const refused = (own) => (pages().some((p) => p !== own && p.name === body.name) ? no(409, 12132, 'access.api.error.conflict: a custom page with this name already exists') : undefined);
  if (is(`POST ${A}/access/custom_pages`)) {
    if (refused()) return true;
    const made = { uid: `00000000-0000-4000-8000-${String(++s.made).padStart(12, '0')}`, ...body, created_at: daysAgo(0), updated_at: daysAgo(0) };
    pages().unshift(made);
    return done(counted(made));
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/access/custom_pages/([\\w-]+)`))) {
    const at = pages().findIndex((p) => p.uid === m[3]), found = pages()[at];
    if (!found) return no(404, 12135, 'access.api.error.not_found: custom page not found');
    if (m[1] === 'GET') return done(counted(found));
    if (m[1] === 'DELETE') { if (counted(found).app_count) return no(400, 12130, 'access.api.error.invalid_request: custom page is in use'); pages().splice(at, 1); return done({ id: found.uid }); }
    if (body.type !== found.type) return no(400, 12130, 'access.api.error.invalid_request: the type of a custom page cannot be changed');
    if (refused(found)) return true;
    const { contract_version, ...rest } = found;
    pages()[at] = { ...rest, ...body, updated_at: daysAgo(0) };
    return done(counted(pages()[at]));
  }

  const tags = () => rows('access/tags', TAGS);
  if (is(`GET ${A}/access/tags`)) { paged(tags().map((t) => ({ ...t, app_count: apps().filter((app) => app.tags?.includes(t.name)).length }))); return true; }
  if (is(`POST ${A}/access/tags`)) {
    if (tags().some((t) => t.name === body.name)) return no(409, 12132, 'access.api.error.conflict: tag already exists');
    tags().unshift({ name: body.name, created_at: daysAgo(0), updated_at: daysAgo(0) });
    return done(tags()[0]);
  }
  if ((m = is(`DELETE ${A}/access/tags/([^/]+)`))) {
    const name = decodeURIComponent(m[2]);
    db.products.set('access/tags', tags().filter((t) => t.name !== name));
    for (const app of apps()) if (app.tags) app.tags = app.tags.filter((t) => t !== name);
    return done({ name });
  }
  return false;
}
