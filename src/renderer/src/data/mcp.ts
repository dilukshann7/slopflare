/** MCP portals and servers of Zero Trust. Added and changed on pages/mcp-new.tsx and the pages of single items, because a portal also needs an application and a DNS record. */
import type { Resource, Row } from '../lib/resource.ts';

const NEEDS = 'MCP Portals';
export const SERVER_STATES: Record<string, string> = { ready: 'Ready', waiting: 'Waiting', stale: 'Sign in again', error: 'Error' };
export const SIGN_IN: Record<string, string> = { oauth: 'OAuth', bearer: 'Token', unauthenticated: 'Nothing' };

export const mcpPortals: Resource = {
  id: 'portals', title: 'Portals', noun: 'portal', about: 'A portal is one address for several MCP servers. People add it to their AI program once, and you choose which tools they get.', path: 'access/ai-controls/mcp/portals', perPage: 100, key: 'id', name: 'name', needs: NEEDS, opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Address', path: 'hostname', as: 'mono' }, { label: 'Servers', path: 'servers', as: 'count' }],
};
export const mcpServers: Resource = {
  id: 'servers', title: 'Servers', noun: 'server', about: 'An MCP server gives AI programs tools, such as searching your documents. Add one here, then put it into a portal.', path: 'access/ai-controls/mcp/servers', perPage: 100, key: 'id', name: 'name', needs: NEEDS, opens: true,
  columns: [
    { label: 'Name', path: 'name', sub: 'hostname' }, { label: 'State', path: 'status', as: 'badge', labels: SERVER_STATES, note: (r: Row) => (r.status === 'waiting' && r.authentication_status === 'required' ? 'Needs a sign-in' : undefined) },
    { label: 'Tools', path: 'tools', as: 'count' }, { label: 'Asks for', path: 'auth_type', labels: SIGN_IN }, { label: 'Tools read', path: 'last_successful_sync', as: 'date' },
  ],
};
