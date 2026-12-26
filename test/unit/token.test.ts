import { describe, expect, it } from 'vitest';
import { PHASES } from '../../src/renderer/src/data/phases';
import { SECTIONS, ZONE } from '../../src/renderer/src/data/resources';
import { byHand, nameInForm, permissionName, tokenUrl } from '../../src/renderer/src/lib/token';

// The permission reference at developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template.
const DOCUMENTED = new Set([
  'account_analytics', 'account_api_tokens', 'account_settings', 'billing', 'workers_scripts', 'workers_kv_storage', 'workers_routes', 'workers_r2', 'd1', 'queues', 'page', 'stream', 'images', 'account_logs',
  'dns', 'zone', 'zone_settings', 'analytics', 'firewall_services', 'page_rules', 'cache', 'ssl_and_certificates', 'logs',
  'access', 'access_acct', 'access_audit_log', 'access_custom_page', 'teams',
]);
const asked = (access: 'edit' | 'read') => JSON.parse(new URL(tokenUrl(access)).searchParams.get('permissionGroupKeys')!) as { key: string; type: string }[];

describe('token link', () => {
  it.each(['edit', 'read'] as const)('uses only documented keys, each once (%s)', (access) => {
    const keys = asked(access).map((p) => p.key);
    expect(keys.filter((k) => !DOCUMENTED.has(k))).toEqual([]);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('asks for no write access when only viewing', () => expect(new Set(asked('read').map((p) => p.type))).toEqual(new Set(['read'])));
  it('never asks for the power to create tokens or to change billing', () => {
    const types = Object.fromEntries(asked('edit').map((p) => [p.key, p.type]));
    expect(types).toMatchObject({ account_api_tokens: 'read', billing: 'read', analytics: 'read', account_analytics: 'read', cache: 'purge', dns: 'edit' });
  });
  it('fills in the form for every account and domain', () => {
    const url = new URL(tokenUrl('read'));
    expect(url.origin + url.pathname).toBe('https://dash.cloudflare.com/profile/api-tokens');
    expect([url.searchParams.get('accountId'), url.searchParams.get('zoneId'), url.searchParams.get('name')]).toEqual(['*', 'all', 'Slopflare read-only']);
  });
});

describe('permissions to add by hand', () => {
  const names = (access: 'edit' | 'read') => byHand(access).map((p) => p.name);
  it('names the products that the link cannot cover', () => {
    expect(names('edit')).toEqual(expect.arrayContaining(['Workers AI', 'Cloudflare Tunnel', 'Hyperdrive', 'Vectorize', 'AI Gateway', 'Load Balancers', 'Zone WAF', 'Email Routing Rules']));
  });
  it('leaves out what the link covers', () => {
    for (const name of ['Zero Trust', 'Cloudflare Images', 'Stream', 'Queues', 'Firewall Services', 'SSL and Certificates', 'Access: Users']) expect(names('edit')).not.toContain(name);
  });
  it('covers every permission that a product names, by the link or by hand', () => {
    const LINKED = ['Account Settings', 'DNS', 'Turnstile Sites', 'Notifications', 'Billing', 'Logs', 'Account API Tokens', 'Workers Scripts', 'Queues', 'Images', 'Stream', 'Access: Apps and Policies', 'Access: Organizations, Identity Providers, and Groups', 'Access: Users', 'Access: Service Tokens', 'Access: Custom Pages', 'Access: Audit Logs', 'Access: Mutual TLS Certificates', 'Access: SSH Auditing', 'Zero Trust', 'SSL and Certificates', 'Firewall Services', 'Zone Settings', 'Page Shield'];
    const needs = [...Object.values(SECTIONS), ...Object.values(ZONE), PHASES].flat().flatMap((r) => r.needs ?? []);
    expect(needs.filter((n) => !LINKED.includes(n) && !names('edit').includes(nameInForm(n)))).toEqual([]);
  });
  it('asks for Edit only where something can be changed', () => {
    const access = (list: ReturnType<typeof byHand>, name: string) => list.find((p) => p.name === name)?.access;
    expect(access(byHand('edit'), 'Hyperdrive')).toBe('Edit');
    expect(access(byHand('edit'), 'Workers Observability')).toBe('Edit');
    expect(access(byHand('edit'), 'Allow Request Tracer')).toBe('Read');
    expect(access(byHand('edit'), 'Registrar Domains')).not.toBe('Edit');
    expect(byHand('read').filter((p) => p.access === 'Edit').map((p) => `${p.scope} ${p.name}`)).toEqual(['Account Logs', 'Zone Logs']);
  });
  it('names the level that can also add and delete', () => {
    // In Cloudflare's schema, only the group "Magic Network Monitoring Admin" may add and delete flow rules.
    expect(permissionName('Magic Network Monitoring Config', 'Edit')).toBe('Magic Network Monitoring Admin');
    expect(permissionName('Magic Network Monitoring Config', 'Read')).toBe('Magic Network Monitoring Read');
    expect(byHand('edit').find((p) => p.name === 'Magic Network Monitoring')?.access).toBe('Admin');
    expect(permissionName('DNS', 'Edit')).toBe('DNS Edit');
  });
  it('lists every permission once', () => {
    const ids = byHand('edit').map((p) => p.scope + p.name);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
