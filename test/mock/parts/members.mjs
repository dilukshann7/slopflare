// People of the account: what they may do, groups of people, and groups of domains.
import { ACCOUNT, ME, PEOPLE, PERMISSION_GROUPS, PLACES, rolesOf } from '../members.mjs';
import { SEEDS } from '../seeds.mjs';

export default async function ({ is, A, body, db, ok, fail, paged, hex, daysAgo }) {
  if (!db.products) return false;
  const rows = (path, id) => { if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[id])); return db.products.get(path); };
  const s = (db.iam ??= { places: structuredClone(PLACES), people: structuredClone(PEOPLE), made: 0 });
  const done = (value) => { ok(value); return true; };
  const no = (status, code, message) => { fail(status, code, message); return true; };
  let m;

  if (is('GET /user')) return s.anonymous ? no(403, 9109, 'Unauthorized to access requested resource') : done(ME);

  const members = () => rows('members', 'members/members'), teams = () => rows('iam/user_groups', 'members/groups');
  const short = ({ id, email, status }) => ({ id, email, status });
  /** Checks policies as strictly as Cloudflare documents them, and fills in the names. */
  const take = (policies, inline) => policies.map((p) => {
    if (p.access !== 'allow' && p.access !== 'deny') throw new Error('policies: access must be allow or deny');
    if (!p.permission_groups?.length || !p.resource_groups?.length) throw new Error('policies: permission_groups and resource_groups must not be empty');
    const permission_groups = p.permission_groups.map((g) => PERMISSION_GROUPS.find((x) => x.id === g.id) ?? (() => { throw new Error('Permission group not found'); })());
    const resource_groups = p.resource_groups.map((g) => s.places.find((x) => x.id === g.id) ?? (inline && g.scope ? { scope: g.scope } : (() => { throw new Error('Resource group not found'); })()));
    if (permission_groups.some((g) => g.meta.scopes === 'com.cloudflare.api.account') && resource_groups.some((g) => !g.scope.objects.some((o) => o.key === '*'))) throw new Error('Account scoped roles cannot be used for domains');
    return { id: p.id ?? hex(`policy ${++s.made}`), access: p.access, permission_groups, resource_groups };
  });
  const everywhere = (roles) => roles.map((r) => ({ access: 'allow', permission_groups: [{ id: r.id ?? r }], resource_groups: [{ id: s.places[0].id }] }));
  /** A test can let Cloudflare save too much, to see whether the app notices. */
  const store = (item, policies) => { item.policies = s.widen ? policies.map((p) => ({ ...p, resource_groups: [s.places[0]] })) : policies; if ('roles' in item) item.roles = rolesOf(item.policies); return done(item); };

  if (is(`GET ${A}/members`)) { paged(members()); return true; }
  if (is(`POST ${A}/members`)) {
    if (members().some((x) => x.email === body.email)) return no(400, 1005, 'This user is already a member of this account.');
    if (s.refuse) return no(400, 1001, 'Invalid request: this is a made-up refusal.');
    try {
      const policies = take(body.policies ?? everywhere(body.roles));
      const made = { id: hex(`member ${body.email} ${++s.made}`), email: body.email, status: 'pending', roles: [], user: { email: body.email } };
      members().push(made);
      return store(made, policies);
    } catch (e) { return no(400, 1001, e.message); }
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/members/(\\w+)`))) {
    const at = members().findIndex((x) => x.id === m[3]);
    if (at < 0) return no(404, 1003, 'Member not found for account');
    if (m[1] === 'GET') return done(members()[at]);
    if (m[1] === 'DELETE') {
      const [gone] = members().splice(at, 1);
      // Groups hold the ID of a membership. The same person gets another one later, and is in no group then.
      for (const [id, people] of Object.entries(s.people)) s.people[id] = people.filter((x) => x !== gone.email);
      return done({ id: m[3] });
    }
    if (s.refuse) return no(400, 1001, 'Invalid request: this is a made-up refusal.');
    // Roles without policies count for the whole account.
    try { return store(members()[at], take(body.policies ?? everywhere(body.roles))); } catch (e) { return no(400, 1001, e.message); }
  }

  if (is(`GET ${A}/iam/permission_groups`)) { paged(PERMISSION_GROUPS); return true; }
  if (is(`GET ${A}/iam/resource_groups`)) return done(s.places);
  const scoped = () => body.scope?.key === `com.cloudflare.api.account.${ACCOUNT}` && body.scope.objects?.length;
  if (is(`POST ${A}/iam/resource_groups`)) {
    if (!body.name || !scoped()) return no(400, 1001, 'Invalid resource group');
    const made = { id: hex(`place ${++s.made}`), name: body.name, meta: { editable: 'true' }, scope: body.scope };
    s.places.push(made);
    return done(made);
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/iam/resource_groups/(\\w+)`))) {
    const at = s.places.findIndex((x) => x.id === m[3]), group = s.places[at];
    if (!group) return no(404, 1003, 'Resource group not found');
    if (m[1] === 'GET') return done(group);
    if (group.meta.editable === 'false') return no(403, 1004, 'This resource group cannot be changed');
    if (m[1] === 'DELETE') { s.places.splice(at, 1); return done({ id: m[3] }); }
    if (!scoped()) return no(400, 1001, 'Invalid resource group');
    Object.assign(group, { name: body.name, scope: body.scope });
    for (const p of [...members(), ...teams()].flatMap((x) => x.policies ?? [])) p.resource_groups = p.resource_groups.map((g) => (g.id === group.id ? structuredClone(group) : g));
    return done(group);
  }

  if (is(`GET ${A}/iam/user_groups`)) { paged(teams()); return true; }
  if (is(`POST ${A}/iam/user_groups`)) { const made = { id: hex(`team ${body.name}`), name: body.name, created_on: daysAgo(0), modified_on: daysAgo(0) }; teams().unshift(made); s.people[made.id] = []; return done(made); }
  if ((m = is(`(GET|PUT) ${A}/iam/user_groups/(\\w+)`))) {
    const group = teams().find((x) => x.id === m[3]);
    if (!group) return no(404, 1003, 'User group not found');
    if (m[1] === 'GET') return done(group);
    if (s.refuse) return no(400, 1001, 'Invalid request: this is a made-up refusal.');
    try { group.modified_on = daysAgo(0); if (body.name) group.name = body.name; return body.policies ? store(group, take(body.policies, true)) : done(group); } catch (e) { return no(400, 1001, e.message); }
  }
  if ((m = is(`(GET|POST) ${A}/iam/user_groups/(\\w+)/members`))) {
    // Reading a group can be refused, although the list of groups is allowed.
    if (s.noPeople) return no(403, 10000, 'Authentication error');
    if (!teams().some((x) => x.id === m[3])) return no(404, 1003, 'User group not found');
    const people = (s.people[m[3]] ??= []);
    if (m[1] === 'POST' && s.closed === m[3]) return no(403, 10000, 'Authentication error');
    if (m[1] === 'POST') for (const { id } of body) { const found = members().find((x) => x.id === id); if (found && !people.includes(found.email)) people.push(found.email); }
    paged(members().filter((x) => people.includes(x.email)).map(short));
    return true;
  }
  if ((m = is(`DELETE ${A}/iam/user_groups/(\\w+)/members/(\\w+)`))) { const gone = members().find((x) => x.id === m[3])?.email; s.people[m[2]] = (s.people[m[2]] ?? []).filter((x) => x !== gone); return done({ id: m[3] }); }
  return false;
}
