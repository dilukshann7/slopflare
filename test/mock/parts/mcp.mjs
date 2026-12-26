// MCP portals and servers: lists, changes, reading the tools again, and how often tools were called.
// A test can set db.mcp.refuse to an expression for paths that the token may not use.
import { chance } from '../figures.mjs';
import { MCP_PORTALS, MCP_SERVERS, portalAnswer, TRACKER_TOOLS } from '../mcp.mjs';

const DAY = 86_400_000;
const OWN = ['alias', 'description', 'enabled', 'name'], LINK = ['default_disabled', 'on_behalf', 'server_id', 'updated_prompts', 'updated_tools'];
const PORTAL = ['allow_code_mode', 'code_mode', 'description', 'hostname', 'name', 'secure_web_gateway', 'servers'], SERVER = ['auth_credentials', 'automatic_xaa_enabled', 'client_secret', 'description', 'is_shared_oauth_callback_enabled', 'name', 'secure_web_gateway', 'updated_prompts', 'updated_tools', 'xaa_mode'];
const ID = /^[a-z0-9_]+(?:-[a-z0-9_]+)*$/, ALIAS = /^[a-zA-Z0-9]+([_-][a-zA-Z0-9]+)*$/;
const strange = (o, known) => Object.keys(o ?? {}).find((k) => !known.includes(k));
const wrongTools = (list) => { for (const t of list ?? []) { if (strange(t, OWN)) return `unknown field ${strange(t, OWN)}`; if (t.alias !== undefined && !(ALIAS.test(t.alias) && t.alias.length <= 40)) return 'invalid alias'; if ('enabled' in t && typeof t.enabled !== 'boolean') return 'enabled: expected a boolean'; } };
const wrongLinks = (links) => { for (const l of links ?? []) { const bad = strange(l, LINK); if (bad) return `unknown field ${bad}`; const tools = wrongTools(l.updated_tools) ?? wrongTools(l.updated_prompts); if (tools) return tools; } };

export default async function ({ is, A, Z, q, body, method, path, db, ok, fail, paged }) {
  // Only the record of a portal. Others have answers elsewhere.
  const gone = is(`DELETE ${Z}/dns_records/(\\w+)`), record = gone && db.records?.find((r) => r.id === gone[2] && r.content === 'gateway.agents.cloudflare.com');
  if (record) { db.records = db.records.filter((r) => r !== record); return ok({ id: record.id }), true; }
  if (!path.includes('/access/ai-controls/mcp/')) return false;
  const s = (db.mcp ??= { portals: structuredClone(MCP_PORTALS), servers: structuredClone(MCP_SERVERS) }), now = () => new Date().toISOString(), yes = (value) => (ok(value), true), no = (status, message) => (fail(status, 12130, message), true);
  if (s.refuse?.test(path)) return no(403, 'Authentication error');
  const send = (server) => { const { auth_credentials: _, client_secret: __, ...rest } = server; return rest; }, shown = (p) => portalAnswer(p, s.servers.map(send));
  let m;
  if (is(`GET ${A}/access/ai-controls/mcp/portals`)) return paged(s.portals.map(shown)), true;
  if (is(`GET ${A}/access/ai-controls/mcp/servers`)) return paged(s.servers.map(send)), true;
  if (is(`POST ${A}/access/ai-controls/mcp/portals`)) {
    const bad = strange(body, [...PORTAL, 'id']) ?? wrongLinks(body.servers);
    if (bad || !ID.test(body.id ?? '') || !body.name || !body.hostname) return no(400, bad ? `Invalid request: ${bad}` : 'Invalid request: id, name and hostname are needed');
    if (s.portals.some((p) => p.id === body.id || p.hostname === body.hostname)) return no(409, 'A portal with this ID or hostname already exists');
    const made = { code_mode: 'opt_in', secure_web_gateway: false, servers: [], ...structuredClone(body), created_at: now(), created_by: 'sam@example.net', modified_at: now(), modified_by: 'sam@example.net' };
    s.portals.unshift(made);
    return yes(shown(made));
  }
  if (is(`POST ${A}/access/ai-controls/mcp/servers`)) {
    const bad = strange(body, [...SERVER, 'auth_type', 'hostname', 'id']);
    if (bad || !ID.test(body.id ?? '') || !body.name || !body.hostname || !body.auth_type) return no(400, bad ? `Invalid request: unknown field ${bad}` : 'Invalid request: id, name, hostname and auth_type are needed');
    if (s.servers.some((x) => x.id === body.id)) return no(409, 'A server with this ID already exists');
    if (body.auth_type === 'bearer' && !body.auth_credentials) return no(400, 'Invalid request: auth_credentials are needed');
    const manual = body.auth_type === 'oauth' && !!body.auth_credentials;
    if (manual && (JSON.parse(body.auth_credentials).client_secret || !body.client_secret)) return no(400, 'Invalid request: client_secret has to stand beside auth_credentials');
    s.servers.unshift({ updated_tools: [], updated_prompts: [], tools: [], prompts: [], secure_web_gateway: false, ...structuredClone(body), status: 'waiting', authentication_status: manual ? 'manual' : body.auth_type === 'oauth' ? 'required' : 'not_required', ...(manual ? { auth_config_summary: { ...JSON.parse(body.auth_credentials), has_client_secret: true, client_secret_version: 1 } } : {}), created_at: now(), created_by: 'sam@example.net', modified_at: now(), modified_by: 'sam@example.net' });
    return yes(send(s.servers[0]));
  }
  if ((m = is(`POST ${A}/access/ai-controls/mcp/servers/([\\w-]+)/sync`))) {
    const server = s.servers.find((x) => x.id === m[2]);
    if (!server) return no(404, 'MCP server not found');
    server.last_synced = now();
    // The warehouse goes on refusing until it gets new credentials.
    if (server.status !== 'error' && server.authentication_status !== 'required' && server.authentication_status !== 'manual') { server.status = 'ready'; server.last_successful_sync = now(); if (!server.tools.length) server.tools = structuredClone(TRACKER_TOOLS.slice(0, 3)); }
    return yes({ status: server.status, ...(server.error ? { error: server.error, error_details: server.error_details } : {}) });
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/access/ai-controls/mcp/(portals|servers)/([\\w-]+)`))) {
    const kind = m[3], list = s[kind], at = list.findIndex((x) => x.id === m[4]), item = list[at], portal = kind === 'portals';
    if (!item) return no(404, portal ? 'MCP portal not found' : 'MCP server not found');
    if (method === 'DELETE') { list.splice(at, 1); if (!portal) for (const p of s.portals) p.servers = p.servers.filter((l) => l.server_id !== item.id); return yes(portal ? shown(item) : send(item)); }
    if (method === 'PUT') {
      const bad = strange(body, portal ? PORTAL : SERVER) ?? (portal ? wrongLinks(body.servers) : wrongTools(body.updated_tools) ?? wrongTools(body.updated_prompts));
      if (bad) return no(400, `Invalid request: ${bad}`);
      if (portal && Object.values(body).includes(null)) return no(400, 'Invalid request: null is not allowed');
      const { servers, ...rest } = body;
      Object.assign(item, structuredClone(rest), { modified_at: now(), modified_by: 'sam@example.net' });
      // The whole list is replaced, and so is each entry in it.
      if (servers) item.servers = structuredClone(servers);
      if (body.auth_credentials && !body.client_secret) Object.assign(item, { status: 'ready', error: undefined, error_details: undefined });
    }
    return yes(portal ? shown(item) : send(item));
  }
  if ((m = is(`GET ${A}/access/ai-controls/mcp/analytics(?:/(portals|servers)/([\\w-]+))?/tool-calls/timeseries`))) {
    const days = Number(q.get('days') ?? 7), status = q.get('response_status') ?? 'success', tz = q.get('tz') ?? 'utc';
    if (!/^(utc|Z|\+(?:(?:0\d|1[0-3]):[0-5]\d|14:00)|-(?:(?:0\d|1[01]):[0-5]\d|12:00))$/.test(tz) || !(days >= 1 && days <= 179) || !['success', 'error', 'cached', 'all'].includes(status)) return no(400, 'Invalid query');
    const [, sign, h, min] = /^([+-])(\d\d):(\d\d)$/.exec(tz) ?? [], shift = sign ? (sign === '+' ? 1 : -1) * (Number(h) * 60 + Number(min)) * 60_000 : 0;
    const size = { docs: 0.45, tracker: 0.5, warehouse: 0.05, calendar: 0, design: 0, engineering: 0.8, support: 0.2 }[m[3]] ?? (m[2] ? 0 : 1), born = m[3] === 'support' ? 2 : 80;
    const of = (day, what) => { const n = 340 * size * (0.7 + 0.6 * chance(`mcp ${day}`)) * ([0, 6].includes(new Date(day).getUTCDay()) ? 0.25 : 1); return Math.round(n * { success: 0.86, cached: 0.1, error: 0.04 }[what]); };
    const series = Array.from({ length: days }, (_, i) => days - 1 - i).filter((i) => i <= born).map((i) => new Date(Date.now() + shift - i * DAY).toISOString().slice(0, 10)).map((day) => ({ day, count: status === 'all' ? of(day, 'success') + of(day, 'cached') + of(day, 'error') : of(day, status) })).filter((x) => x.count);
    return yes({ granularity: 'daily', aggregate: false, tz, response_status: status, start: Date.now() - days * DAY, end: Date.now(), series, total: series.reduce((n, x) => n + x.count, 0) });
  }
  return false;
}
