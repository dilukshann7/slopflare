import { describe, expect, it } from 'vitest';
import {
  aliasProblem, appOfPortal, appOfServer, basesOf, capabilities, clientSecret, credentials, exposed, idFrom, idProblem, lastDays, linkOf, linksOf, newLink, newPortalProblem, newServerBody, newServerProblem, NEW_SERVER, onDays, ownOf, portalBody, readHeaders, serverBody, serverState, troubleOf, turned, withHidden, withOwn, zoneText,
  type McpPortal, type McpServer, type PortalServer,
} from '../../src/renderer/src/lib/mcp';
import { MCP_PORTALS, MCP_SERVERS, portalAnswer } from '../mock/mcp.mjs';

const servers = MCP_SERVERS as unknown as McpServer[], portal = portalAnswer(MCP_PORTALS[0], MCP_SERVERS) as unknown as McpPortal;
const of = (id: string) => portal.servers!.find((s) => s.server_id === id)!;
const toolsOf = (s: PortalServer) => capabilities(s.tools, linkOf(s).updated_tools, basesOf(s.updated_tools), !!s.default_disabled);

describe('what a portal sends back', () => {
  it('has every server with exactly what was set in the portal, and nothing that was set at the server', () => {
    expect(linksOf(portal)).toEqual([
      { server_id: 'docs', updated_tools: [], updated_prompts: [] },
      { server_id: 'tracker', on_behalf: true, updated_tools: [{ name: 'close_issue', enabled: false }, { name: 'add_comment', alias: 'comment', description: 'Writes a comment below an issue. Ask before you use it.' }], updated_prompts: [] },
      { server_id: 'warehouse', on_behalf: false, default_disabled: true, updated_tools: [{ name: 'run_query', enabled: true }], updated_prompts: [] },
    ]);
  });
  it('keeps the servers when only the name changes, and gives Cloudflare the same tools again', () => {
    const body = portalBody(portal, { name: 'New' });
    expect(Object.keys(body)).toEqual(['name', 'hostname', 'description', 'code_mode', 'secure_web_gateway', 'servers']);
    const again = portalAnswer({ ...MCP_PORTALS[0], ...body }, MCP_SERVERS) as unknown as McpPortal;
    expect(again.servers).toEqual(portal.servers);
  });
  it('never sends null, which Cloudflare refuses', () => expect(JSON.stringify(portalBody({ ...portal, description: null as never }))).not.toContain('null'));
  it('keeps what is off if the answer does not say where that was set', () => {
    expect(ownOf([{ name: 'a', enabled: true }, { name: 'b', enabled: false }, { name: 'c', enabled: true, alias: 'x' }])).toEqual([{ name: 'b', enabled: false }, { name: 'c', alias: 'x' }]);
    expect(ownOf([{ name: 'a', enabled: true }, { name: 'b', enabled: false }], true)).toEqual([{ name: 'a', enabled: true }]);
  });
  it('is compared with what Cloudflare saved, so that nobody gets more than was chosen', () => {
    const links = linksOf(portal), after = (servers: object[]) => portalAnswer({ ...MCP_PORTALS[0], servers }, MCP_SERVERS) as unknown as McpPortal;
    expect(exposed(portal, links)).toBe(false);
    expect(exposed(after(links.slice(1)), links)).toBe(true);
    expect(exposed(after(links.map((l) => ({ ...l, updated_tools: [] }))), links)).toBe(true);
    expect(exposed(after(links.map((l) => ({ ...l, default_disabled: undefined }))), links)).toBe(true);
    // The same without a word about where something was set.
    const plain = { ...portal, servers: portal.servers!.map((s) => ({ ...s, updated_tools: s.updated_tools!.map(({ name, enabled }) => ({ name, enabled })) })) };
    expect(exposed(plain as never, links)).toBe(false);
  });
  it('lets everybody sign in with an own account where a server has accounts', () => expect(servers.map((s) => newLink(s).on_behalf)).toEqual([undefined, true, undefined, true, true]));
});

describe('tools', () => {
  it('are on or off as Cloudflare says', () => {
    for (const s of portal.servers!) for (const t of toolsOf(s)) expect(t.on, `${s.id} ${t.name}`).toBe((s.updated_tools!.find((u) => u.name === t.name)?.enabled as boolean | undefined) ?? !s.default_disabled);
  });
  it('have the name of the portal, then that of the server, then their own', () => {
    const names = Object.fromEntries(toolsOf(of('tracker')).map((t) => [t.name, t.shown]));
    expect([names.add_comment, names.list_labels, names.get_issue]).toEqual(['comment', 'labels', 'get_issue']);
  });
  it('are no change any more after they were turned off and on again', () => {
    const own = linkOf(of('tracker')).updated_tools, before = toolsOf(of('tracker')), off = turned(own, before, ['get_issue', 'close_issue'], false);
    expect(off).toEqual([...own, { name: 'get_issue', enabled: false }]);
    expect(turned(off, before, ['get_issue'], true)).toEqual(own);
    expect(turned(own, before, ['close_issue'], true)[0]).toEqual({ name: 'close_issue', enabled: true });
  });
  it('can be turned on in a portal although the server has them off', () => {
    const own = turned([], toolsOf(of('tracker')), ['delete_issue'], true);
    expect(own).toEqual([{ name: 'delete_issue', enabled: true }]);
    expect(capabilities(of('tracker').tools, own, basesOf(of('tracker').updated_tools)).find((t) => t.name === 'delete_issue')!.on).toBe(true);
  });
  it('stay as they are when new ones are kept off', () => {
    const link = linkOf(of('tracker')), before = toolsOf(of('tracker')), next = withHidden(link, true, before, []);
    expect(capabilities(of('tracker').tools, next.updated_tools, basesOf(of('tracker').updated_tools), true).map((t) => t.on)).toEqual(before.map((t) => t.on));
    expect(capabilities([{ name: 'brand_new' }], next.updated_tools, {}, true)[0].on).toBe(false);
  });
  it('leave the list of changes when they say nothing any more', () => expect(withOwn([{ name: 'a', alias: 'b' }], { name: 'a', alias: '' })).toEqual([]));
  it.each([['search_issues', 'taken'], ['two__lines', 'bad'], ['-x', 'bad'], ['x'.repeat(41), 'bad'], ['labels', 'taken'], ['find-it', null], ['', null]])('can be called %s: %s', (alias, wrong) => {
    const problem = aliasProblem(alias, 'get_issue', toolsOf(of('tracker')));
    if (wrong) expect(problem).toMatch(wrong === 'taken' ? /has this name/ : /character/); else expect(problem).toBeNull();
  });
});

describe('servers', () => {
  it('say what is wrong and what helps', () => {
    expect(servers.map((s) => troubleOf(s)?.title)).toEqual([undefined, undefined, 'The server reports an error', 'Somebody has to sign in once', undefined]);
    expect(troubleOf(servers[2])).toMatchObject({ text: 'The server does not accept the credentials that Cloudflare has.', said: 'Unauthorized: the token has expired, HTTP 401', help: 'credentials' });
    expect(troubleOf({ status: 'error', error_details: { is_upstream: false, retryable: true } })!.text).toMatch(/could not reach the server.*try it again/);
    expect(troubleOf({ status: 'stale' })!.help).toBe('sign-in');
  });
  it('are saved without their credentials', () => {
    const body = serverBody({ ...servers[4], auth_credentials: 'x' }, { updated_tools: [] });
    expect(body).toEqual({ name: 'Design files', secure_web_gateway: false, is_shared_oauth_callback_enabled: true, updated_tools: [] });
  });
  it('get a new client secret together with everything else about the client', () => {
    const body = clientSecret(servers[4], ' new '), sent = JSON.parse(body.auth_credentials);
    expect(body.client_secret).toBe('new');
    expect(sent).toMatchObject({ auth_mode: 'manual', config: { token_endpoint: 'https://design.example.org/token' }, registration_info: { client_id: 'made-up-client', scope: 'files:read' } });
    expect(body.auth_credentials).not.toContain('new');
  });
  it('count as changed if only the client is another one, because a new secret sends the client back', () => {
    const other = structuredClone(servers[4]);
    other.auth_config_summary.config.token_endpoint = 'https://design.example.org/other';
    expect(serverState(other)).not.toBe(serverState(servers[4]));
    expect(serverState({ ...servers[4], last_synced: 'now' })).toBe(serverState(servers[4]));
  });
  const form = { ...NEW_SERVER, name: 'Docs', id: 'docs-2', url: 'https://docs.example.com/mcp' };
  it.each([
    [{}, null], [{ id: 'docs' }, /taken/], [{ id: 'my_docs' }, /ID has/], [{ url: 'http://docs.example.com' }, /https/], [{ url: 'https://me:pw@docs.example.com' }, /password/], [{ name: ' ' }, /name/],
    [{ sign: 'token' }, /Enter the token/], [{ sign: 'token', token: 'Bearer abc' }, /Leave out/], [{ sign: 'token', token: '{"headers":{}}' }, /JSON/], [{ sign: 'headers', headers: 'X-Key abc' }, /colon/], [{ sign: 'client', authorize: 'https://a.example.com', tokenUrl: 'https://b.example.com', clientId: 'x' }, /secret/],
  ] as const)('are checked before they are added: %j', (change, wrong) => { const problem = newServerProblem({ ...form, ...change } as never, ['docs']); if (wrong) expect(problem).toMatch(wrong); else expect(problem).toBeNull(); });
  it('are added in the form that Cloudflare takes', () => {
    expect(newServerBody(form)).toEqual({ id: 'docs-2', name: 'Docs', hostname: 'https://docs.example.com/mcp', auth_type: 'unauthenticated' });
    expect(newServerBody({ ...form, sign: 'token', token: ' abc ' })).toMatchObject({ auth_type: 'bearer', auth_credentials: 'abc' });
    expect(newServerBody({ ...form, sign: 'headers', headers: 'X-Key: a:b\nX-Id: 2' }).auth_credentials).toBe('{"headers":{"X-Key":"a:b","X-Id":"2"}}');
    const client = credentials({ ...form, sign: 'client', authorize: 'https://a.example.com', tokenUrl: 'https://b.example.com', clientId: 'x', secret: 'hidden' });
    expect(client).toMatchObject({ client_secret: 'hidden', is_shared_oauth_callback_enabled: true });
    expect(client.auth_credentials).not.toContain('hidden');
  });
  it('read headers line by line', () => expect(readHeaders('A: 1\n\nB:2')).toEqual({ A: '1', B: '2' }));
});

describe('new portals', () => {
  it('get an ID from their name', () => expect(['Product Documentation!', 'R&D  tools', '  ', 'x'.repeat(40), `${'x'.repeat(31)} y`].map(idFrom)).toEqual(['product-documentation', 'r-d-tools', '', 'x'.repeat(32), 'x'.repeat(31)]));
  it('refuse IDs that would break the names of tools', () => expect(['a_b', 'A', 'a--b', '-a', ''].every((id) => idProblem(id, []))).toBe(true));
  const form = { name: 'New', id: 'new', hostname: 'tools.example.com', servers: [], policies: [] };
  it.each([[{}, null], [{ id: 'engineering' }, /taken/], [{ hostname: 'mcp.example.com' }, /Engineering has this address/], [{ hostname: '*.example.com' }, /letters/], [{ hostname: 'example' }, /full hostname/]] as const)('are checked: %j', (change, wrong) => { const problem = newPortalProblem({ ...form, ...change }, [portal]); if (wrong) expect(problem).toMatch(wrong); else expect(problem).toBeNull(); });
  it('are found in Access by their address, and servers by their ID', () => {
    const apps = [{ id: '1', type: 'self_hosted', domain: 'mcp.example.com' }, { id: '2', type: 'mcp_portal', destinations: [{ type: 'public', uri: 'MCP.example.com' }] }, { id: '3', type: 'mcp', destinations: [{ type: 'via_mcp_server_portal', mcp_server_id: 'docs' }] }] as never;
    expect([appOfPortal(apps, portal)?.id, appOfServer(apps, 'docs')?.id, appOfServer(apps, 'tracker')?.id]).toEqual(['2', '3', undefined]);
  });
});

describe('tool calls', () => {
  it('are counted in days of the own time zone', () => {
    expect([0, -330, 210, -840, 720].map(zoneText)).toEqual(['utc', '+05:30', '-03:30', '+14:00', '-12:00']);
    expect(lastDays(3, -330, Date.parse('2026-12-26T19:00:00Z'))).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
  });
  it('are 0 on days that Cloudflare leaves out', () => expect(onDays({ series: [{ day: '2026-12-26', count: 4 }], total: 4 }, ['2026-12-25', '2026-12-26'])).toEqual([0, 4]));
});
