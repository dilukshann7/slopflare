// Made-up MCP servers and portals, for seeds.mjs and parts/mcp.mjs.
const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const tool = (name, description, takes, hints) => ({ name, description, inputSchema: { type: 'object', properties: Object.fromEntries(takes.map((t) => [t, { type: 'string' }])) }, ...(hints ? { annotations: hints } : {}) });
const READS = { readOnlyHint: true }, CHANGES = { readOnlyHint: false, destructiveHint: false }, DELETES = { readOnlyHint: false, destructiveHint: true };

export const TRACKER_TOOLS = [
  tool('search_issues', 'Searches the issues of all projects by words, state and person.', ['query', 'state', 'assignee'], READS), tool('get_issue', 'Reads one issue with its comments.', ['id'], READS), tool('list_projects', 'Lists the projects that the person can see.', [], READS), tool('list_labels', 'Lists the labels of a project.', ['project'], READS),
  tool('create_issue', 'Creates an issue in a project.', ['project', 'title', 'text'], CHANGES), tool('add_comment', 'Writes a comment below an issue, in the name of the person who asks. Mentions in the text send a mail to the people who are named there.', ['id', 'text'], CHANGES), tool('close_issue', 'Closes an issue.', ['id'], CHANGES), tool('delete_issue', 'Deletes an issue with all of its comments.', ['id'], DELETES),
];
const server = (id, name, hostname, more) => ({ id, name, hostname, auth_type: 'unauthenticated', authentication_status: 'not_required', status: 'ready', secure_web_gateway: false, tools: [], prompts: [], updated_tools: [], updated_prompts: [], last_synced: ago(0.05), last_successful_sync: ago(0.05), created_at: ago(90), created_by: 'sam@example.net', modified_at: ago(4), modified_by: 'sam@example.net', ...more });

export const MCP_SERVERS = [
  server('docs', 'Product documentation', 'https://docs.example.com/mcp', { description: 'Everything that is written about our products', tools: [tool('search', 'Finds pages of the documentation for a question.', ['question'], READS), tool('read_page', 'Returns one page as text.', ['path'], READS)], prompts: [{ name: 'summarize_page', description: 'Sums up a page in five sentences.', arguments: [{ name: 'path', required: true }] }] }),
  server('tracker', 'Issue tracker', 'https://mcp.tracker.example.net/mcp', { auth_type: 'oauth', authentication_status: 'connected', auth_config_summary: { auth_mode: 'dcr' }, tools: TRACKER_TOOLS, updated_tools: [{ name: 'delete_issue', enabled: false }, { name: 'list_labels', enabled: true, alias: 'labels' }] }),
  server('warehouse', 'Data warehouse', 'https://warehouse.example.org/mcp', { auth_type: 'bearer', authentication_status: 'not_required', status: 'error', error: 'Upstream request failed', error_details: { cause: 'Unauthorized: the token has expired', is_upstream: true, status_code: 401, retryable: false }, tools: [tool('run_query', 'Runs a query that only reads and returns up to 100 rows.', ['sql'])], last_synced: ago(0.1), last_successful_sync: ago(6) }),
  server('calendar', 'Shared calendar', 'https://calendar.example.net/sse', { auth_type: 'oauth', authentication_status: 'required', status: 'waiting', last_synced: undefined, last_successful_sync: undefined, created_at: ago(1) }),
  server('design', 'Design files', 'https://design.example.org/mcp', { auth_type: 'oauth', authentication_status: 'manual', auth_config_summary: { auth_mode: 'manual', has_client_secret: true, client_secret_version: 2, config: { authorization_endpoint: 'https://design.example.org/authorize', token_endpoint: 'https://design.example.org/token' }, registration_info: { client_id: 'made-up-client', scope: 'files:read', token_endpoint_auth_method: 'client_secret_post' } }, is_shared_oauth_callback_enabled: true, tools: [tool('get_file', 'Reads a design file.', ['id'], READS), tool('export_picture', 'Exports a frame as a picture.', ['id', 'frame'])] }),
];
/** What Cloudflare stores of a portal. Its answers also have the facts of each server. */
export const MCP_PORTALS = [
  { id: 'engineering', name: 'Engineering', hostname: 'mcp.example.com', description: 'For everybody who builds the product', code_mode: 'opt_in', secure_web_gateway: false, created_at: ago(80), created_by: 'sam@example.net', modified_at: ago(4), modified_by: 'sam@example.net', servers: [{ server_id: 'docs' }, { server_id: 'tracker', on_behalf: true, updated_tools: [{ name: 'close_issue', enabled: false }, { name: 'add_comment', alias: 'comment', description: 'Writes a comment below an issue. Ask before you use it.' }] }, { server_id: 'warehouse', on_behalf: false, default_disabled: true, updated_tools: [{ name: 'run_query', enabled: true }] }] },
  { id: 'support', name: 'Support team', hostname: 'help-tools.example.net', code_mode: 'off', secure_web_gateway: true, created_at: ago(2), created_by: 'kit@example.net', modified_at: ago(2), modified_by: 'kit@example.net', servers: [{ server_id: 'docs' }] },
];

/** The answer for one portal: each server with what was set here and at the server itself. */
export function portalAnswer(portal, servers) {
  const level = (kind, link, s) => {
    const names = [...new Set([...(link[kind] ?? []), ...(s[kind] ?? [])].map((t) => t.name))];
    return names.map((name) => {
      const here = link[kind]?.find((t) => t.name === name) ?? {}, there = s[kind]?.find((t) => t.name === name) ?? {}, put = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
      return put({ name, enabled: here.enabled ?? there.enabled ?? !link.default_disabled, portal_enabled: here.enabled, portal_alias: here.alias, portal_description: here.description, server_enabled: there.enabled, server_alias: there.alias, server_description: there.description });
    });
  };
  return { ...portal, servers: portal.servers.flatMap((link) => { const s = servers.find((x) => x.id === link.server_id); return s ? [{ ...s, ...link, updated_tools: level('updated_tools', link, s), updated_prompts: level('updated_prompts', link, s) }] : []; }) };
}
