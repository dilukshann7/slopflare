/** Web Analytics, notifications and registered domains. */
import { failure, RENEWAL, STATES } from '../lib/registration.ts';
import type { Resource, Row } from '../lib/resource.ts';

/* ---------- Web Analytics ---------- */

/** Which pages are counted. Only sites with a domain in this account can have such rules. */
export const siteRules = (site: Row): Resource => ({
  id: 'rules', title: 'Which pages are counted', noun: 'rule', about: 'Without a rule, every page counts. Rules can leave out a hostname or a path.', path: `rum/v2/${encodeURIComponent(site.ruleset?.id)}/rule`, listPath: `rum/v2/${encodeURIComponent(site.ruleset?.id)}/rules`, at: 'rules', paging: 'none', key: 'id', name: 'host', needs: 'Account Settings',
  columns: [{ label: 'Hostname', path: 'host' }, { label: 'Paths', path: 'paths', as: 'list' }, { label: 'These pages', path: 'inclusive', labels: { true: 'Are counted', false: 'Are left out' } }],
  fields: [
    { path: 'inclusive', label: 'These pages', type: 'select', options: [['true', 'Are counted'], ['false', 'Are left out']], value: 'false', to: ((v: string) => v === 'true') as never, back: ((v: boolean) => String(v)) as never },
    { path: 'host', label: 'Hostname', placeholder: 'www.example.com' },
    { path: 'paths', label: 'Paths', type: 'lines', placeholder: '/admin/*', value: '*', hint: 'One path per line. * stands for any text.' },
  ],
  create: { fixed: { is_paused: false }, note: 'The Pro plan has 5 rules and Business 20. The Free plan has none. A configuration rule of the domain wins over these rules.' },
  edit: { method: 'PUT', keep: ['host', 'inclusive', 'is_paused', 'paths'] },
  toggle: { path: 'is_paused', label: 'On', on: false, off: true }, remove: { warning: 'Its pages are counted like all others again.' },
});

export const webAnalytics: Resource = {
  id: 'web-analytics', title: 'Sites', noun: 'site', about: 'Add a site to count its visits without cookies.', path: 'rum/site_info', listPath: 'rum/site_info/list', perPage: 50, key: 'site_tag', name: 'ruleset.zone_name', needs: 'Account Settings', opens: true,
  columns: [{ label: 'Site', path: 'ruleset.zone_name', or: 'rules.0.host' }, { label: 'Code', path: 'auto_install', labels: { true: 'Added by Cloudflare', false: 'Added by you' }, note: (r) => (r.auto_install && r.ruleset?.enabled === false ? 'Turned off' : undefined) }, { label: 'Created', path: 'created', as: 'date' }],
  // Added and changed on pages/web-site.tsx, because a domain and another website need different things.
  remove: { warning: 'Visits are no longer counted.', typed: true }, child: siteRules,
};

/* ---------- Notifications ---------- */

/** Added and changed on pages/alerts.tsx, because every kind of notification has filters of its own. */
export const alerts: Resource = {
  id: 'alerts', title: 'Notifications', noun: 'notification', about: 'Notifications tell you by email or webhook when something happens.', path: 'alerting/v3/policies', paging: 'none', key: 'id', name: 'name', needs: 'Notifications', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'About', path: 'alert_type', as: 'word' }, { label: 'Changed', path: 'modified', as: 'date' }],
  edit: { method: 'PUT', keep: ['alert_interval', 'alert_type', 'description', 'enabled', 'filters', 'mechanisms', 'name'] }, toggle: { path: 'enabled', label: 'On', on: true, off: false }, remove: { warning: 'You are no longer told about this. To stop it only for a while, open it and mute it.' },
};

interface Header { name: string; value?: string; secret?: boolean }
const HIDDEN = '********';
/** "Name: value" for each line. Cloudflare does not say secret values, and keeps them if they come back without one. */
const toHeaders = (lines: string[], old: unknown): Header[] => lines.map((line) => {
  const at = line.indexOf(':'), name = line.slice(0, at).trim(), value = line.slice(at + 1).trim(), was = (old as Header[] | undefined)?.find((h) => h.name.toLowerCase() === name.toLowerCase());
  if (at < 1 || !value) throw new Error(`“${line}” is no header. Write a name, a colon and a value, such as X-Team: web.`);
  if (value === HIDDEN) { if (!was?.secret) throw new Error(`Enter the value of the header ${name}.`); return { name, secret: true }; }
  // A new one is kept secret, because it is often a key.
  return { name, value, secret: was ? !!was.secret : true };
});
export const webhooks: Resource = {
  id: 'webhooks', title: 'Webhooks', noun: 'webhook', about: 'A webhook delivers notifications to Slack, Discord or your own service.', path: 'alerting/v3/destinations/webhooks', paging: 'none', key: 'id', name: 'name', needs: 'Notifications',
  // The address is not shown in the list, because with Slack and Discord it is all that is needed to post there.
  columns: [{ label: 'Name', path: 'name' }, { label: 'Type', path: 'type', as: 'word', labels: { generic: 'Other service', gchat: 'Google Chat' } }, { label: 'Last delivered', path: 'last_success', as: 'date' }, { label: 'Last failed', path: 'last_failure', as: 'date' }],
  fields: [
    { path: 'name', label: 'Name' }, { path: 'url', label: 'Address', placeholder: 'https://hooks.example.com/...', on: 'create', hint: 'It cannot be changed later' }, { path: 'secret', label: 'Secret', type: 'secret', optional: true, on: 'create', hint: 'Sent with every message as cf-webhook-auth, so that your service knows it comes from Cloudflare' },
    { path: 'headers', label: 'More headers', type: 'lines', optional: true, placeholder: 'X-Team: web', hint: 'One per line, only for your own services. Values that you add are kept secret.', to: toHeaders as never, back: ((list: Header[]) => list.map((h) => `${h.name}: ${h.secret ? HIDDEN : h.value ?? ''}`).join('\n')) as never },
  ],
  // The address and the secret stay. Without headers, Cloudflare would keep the old ones, so taking them all out has to be said.
  create: {}, edit: { method: 'PUT', keep: ['headers', 'name'], prepare: (body, { row }) => (body.headers === undefined && row?.headers?.length ? { ...body, headers: [] } : body) }, remove: { warning: 'Notifications that use this webhook no longer arrive there.', typed: true },
};
/** Drawn by pages/alerts.tsx, with the text of each message. */
export const history: Resource = {
  id: 'history', title: 'Sent notifications', noun: 'notification', about: 'Nothing was sent recently.', path: 'alerting/v3/history', perPage: 100, max: 300, key: 'id', name: 'name', needs: 'Notifications',
  columns: [{ label: 'Sent', path: 'sent', as: 'date' }, { label: 'Name', path: 'name', sub: 'description' }, { label: 'To', path: 'mechanism' }],
};

/* ---------- Registered domains ---------- */

export const registrations: Resource = {
  id: 'registrar', title: 'Registered domains', noun: 'domain', about: 'Domains that you register with Cloudflare appear here.', path: 'registrar/registrations', paging: 'cursor', perPage: 50, key: 'domain_name', name: 'domain_name', needs: 'Registrar Domains', opens: true,
  columns: [{ label: 'Domain', path: 'domain_name' }, { label: 'Status', path: 'status', as: 'badge', labels: STATES }, { label: 'Expires', path: 'expires_at', as: 'date', expires: true }, { label: 'Renews itself', path: 'auto_renew', as: 'yesno' }, { label: 'Transfer lock', path: 'locked', as: 'yesno' }],
  // Not a switch, because one choice costs money and the other can lose the domain. Cloudflare may still be working when it answers.
  actions: [
    { label: 'Turn on automatic renewal', icon: 'refresh', method: 'PATCH', path: '{domain_name}', fixed: { auto_renew: true }, confirm: RENEWAL.on, done: 'Automatic renewal is being turned on', failed: failure, when: (r) => !r.auto_renew },
    { label: 'Turn off automatic renewal', icon: 'stop', method: 'PATCH', path: '{domain_name}', fixed: { auto_renew: false }, confirm: RENEWAL.off, done: 'Automatic renewal is being turned off', failed: failure, when: (r) => !!r.auto_renew },
  ],
};
