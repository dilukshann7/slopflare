import type { Field, Form, Resource, Row, Source, Write } from '../lib/resource.ts';
import { spectrumBody, spectrumEffect } from '../lib/spectrum.ts';
import { APP_TYPES, deletedApp, isBuiltIn, opensTo, type App } from '../lib/access-apps.ts';
import { DECISIONS } from '../lib/access-rules.ts';
import { MEANING_MODELS } from '../lib/ai-search-forms.ts';
import { hasClient, loginBody } from '../lib/zerotrust.ts';
import { monitorName, type Monitor } from '../lib/server-checks.ts';
import { limitsEffect, limitsProblem, type Room } from '../lib/waiting-rooms.ts';
import { officeProblem } from '../lib/zt-gateway.ts';
import { ACTIONS, KINDS } from '../lib/zt-policy.ts';
import { labels, schemas, tokenConfigs, tokenRules } from './api-shield.ts';
import { brand } from './brand.ts';
import { acls, detections, peers, tsigs } from './domain.ts';
import { suppressions } from './email.ts';
import { emailLists } from './email-security.ts';
import { alerts, history, registrations, webAnalytics, webhooks } from './insight.ts';
import { checkedHosts, CLEARANCE, KEEP, MODES } from '../lib/turnstile.ts';
import { abuseReports, inspection, knownNetworks, nameservers, servers } from './more.ts';
import { mcpPortals, mcpServers } from './mcp.ts';
import { cloudConnector, keyless, network, specialHostnames } from './network.ts';
import { logpush, pipelines, sinks, spending, streams, zoneLogpush } from './pipelines.ts';
import { tokens } from './tokens.ts';
import { accessCertificates, accessTags, blockPages } from './trust.ts';
import { connections, datasets, deviceTests, dlpProfiles, LOGIN_RISK, posture, samlFields, testRules } from './zerotrust.ts';
import { canPause, canStop, consumerBody, CONTAINER_HEALTH, DEPLOYED_WITH, isOver, messageBody, REGISTRIES, RUN_STATUS, runningIn, startBody, STARTED_BY } from '../lib/compute.ts';

const pick = (...values: string[]): [string, string][] => values.map((v) => [v, v.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())]);
const ZONES: Source = { path: '/zones', value: 'id', label: 'name', perPage: 50 };
const NAME: Field = { path: 'name', label: 'Name' };
const NOTE: Field = { path: 'description', label: 'Description', optional: true };
const COMMENT: Field = { path: 'comment', label: 'Comment', optional: true };
const CHALLENGES: [string, string][] = [['block', 'Block'], ['managed_challenge', 'Managed challenge'], ['js_challenge', 'JavaScript challenge'], ['challenge', 'Interactive challenge']];
/** For endpoints that replace the item: says that the user emptied something, because some of them leave alone what a request does not mention. */
const emptied = (...names: string[]) => (body: Row, { row }: { row?: Row }): Row => {
  for (const name of names) if (body[name] === undefined && row?.[name]) body[name] = Array.isArray(row[name]) ? [] : typeof row[name] === 'object' ? {} : '';
  return body;
};

/* ---------- Compute ---------- */

const TRUSTED = 'Every Worker in this namespace can then read and change what your domain keeps in its cache, also for other customers.';

const instances = (workflow: Row): Resource => ({
  id: 'instances', title: 'Runs', noun: 'run', about: 'Every start of this workflow is listed here.',
  path: `workflows/${encodeURIComponent(workflow.name)}/instances`, paging: 'cursor', perPage: 100, max: 300, key: 'id', name: 'id', needs: 'Workers Scripts', opens: true,
  columns: [{ label: 'Run', path: 'id', as: 'mono' }, { label: 'Status', path: 'status', as: 'badge', labels: RUN_STATUS }, { label: 'Started by', path: 'trigger_source', labels: STARTED_BY }, { label: 'Started', path: 'started_on', as: 'date' }, { label: 'Ended', path: 'ended_on', as: 'date' }],
  actions: [
    { label: 'Pause', icon: 'pause', method: 'PATCH', path: '{id}/status', fixed: { status: 'pause' }, done: 'Pausing the run', when: (r) => canPause(r.status) },
    { label: 'Resume', icon: 'play', method: 'PATCH', path: '{id}/status', fixed: { status: 'resume' }, done: 'Resuming the run', when: (r) => r.status === 'paused' },
    { label: 'Restart', icon: 'restart', method: 'PATCH', path: '{id}/status', fixed: { status: 'restart' }, confirm: 'The results of all steps so far are deleted, and the run starts again from its first step.', done: 'Restarting the run' },
    { label: 'Stop', icon: 'stop', method: 'PATCH', path: '{id}/status', fixed: { status: 'terminate' }, confirm: 'The run ends now and cannot be resumed.', done: 'Run stopped', when: (r) => canStop(r.status) },
  ],
  remove: { warning: 'The run disappears with the results of all of its steps.', when: (r) => isOver(r.status) },
});

const queues: Resource = {
  id: 'queues', title: 'Queues', noun: 'queue', about: 'Queues pass messages between Workers.', path: 'queues', perPage: 100, key: 'queue_id', name: 'queue_name', needs: 'Queues', opens: true,
  columns: [{ label: 'Name', path: 'queue_name' }, { label: 'Producers', path: 'producers_total_count', as: 'num' }, { label: 'Consumers', path: 'consumers_total_count', as: 'num' }, { label: 'Keeps messages', path: 'settings.message_retention_period', as: 'seconds' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [
    { path: 'queue_name', label: 'Name', hint: 'Lowercase letters, numbers and hyphens' },
    { path: 'settings.message_retention_period', label: 'Keep messages for, in seconds', type: 'number', on: 'edit' },
    { path: 'settings.delivery_delay', label: 'Delay delivery by, in seconds', type: 'number', on: 'edit', optional: true },
  ],
  create: {}, edit: { method: 'PATCH' },
  remove: { warning: 'Messages that are still waiting are lost.', typed: true },
  toggle: { path: 'settings.delivery_paused', label: 'Delivering', on: false, off: true, warnOff: 'Messages are kept, but no Worker receives them until you turn it on again.' },
  actions: [
    { label: 'Send a message', icon: 'send', path: '{queue_id}/messages', done: 'Message sent', prepare: messageBody, fields: [
      { path: 'body', label: 'Message', type: 'area' },
      { path: 'content_type', label: 'Send as', type: 'select', options: [['text', 'Text'], ['json', 'JSON']], value: 'text', hint: 'A Worker gets JSON as a finished object.' },
      { path: 'delay_seconds', label: 'Delay delivery by, in seconds', type: 'number', optional: true },
    ] },
    { label: 'Delete all messages', icon: 'clear', path: '{queue_id}/purge', fixed: { delete_messages_permanently: true }, confirm: 'Every waiting message is deleted without being delivered.', done: 'Queue emptied' },
  ],
  child: (queue) => ({
    id: 'consumers', title: 'Consumers', noun: 'consumer', about: 'Nothing takes messages out of this queue yet. Connect a Worker, or let your own service fetch them over HTTP.',
    // Cloudflare's answers name the Worker `script` or `service`, although its schema says script_name, which only requests take.
    path: `queues/${encodeURIComponent(queue.queue_id)}/consumers`, paging: 'none', key: 'consumer_id', name: 'script_name', needs: 'Queues', tidy: (r) => { r.script_name ??= r.script ?? r.service; },
    columns: [{ label: 'Worker', path: 'script_name', or: 'type', labels: { http_pull: 'Your own service' } }, { label: 'Type', path: 'type' }, { label: 'Messages per batch', path: 'settings.batch_size', as: 'num' }, { label: 'Retries', path: 'settings.max_retries', as: 'num' }, { label: 'Failed messages go to', path: 'dead_letter_queue' }, { label: 'Created', path: 'created_on', as: 'date' }],
    fields: [
      { path: 'type', label: 'Type', type: 'select', on: 'create', options: [['worker', 'Worker'], ['http_pull', 'HTTP pull']], value: 'worker', hint: 'With HTTP pull, your own service asks for the messages.' },
      { path: 'script_name', label: 'Worker', type: 'select', on: 'create', from: { path: 'workers/scripts', value: 'id', label: 'id' }, when: (f) => f.type === 'worker', hint: 'Its code needs a queue handler.' },
      { path: 'settings.batch_size', label: 'Messages per batch', type: 'number', value: '10' }, { path: 'settings.max_retries', label: 'Retries', type: 'number', value: '3' },
      { path: 'dead_letter_queue', label: 'Failed messages go to', type: 'select', optional: true, from: { path: 'queues', value: 'queue_name', label: 'queue_name', perPage: 100 }, hint: 'Without a queue for them, messages are deleted after the last retry.' },
      { path: 'settings.retry_delay', label: 'Pause before a retry, in seconds', type: 'number', optional: true },
      { path: 'settings.max_wait_time_ms', label: 'Wait for a full batch, in milliseconds', type: 'number', optional: true, when: (f) => f.type === 'worker', hint: 'A batch that is not full goes out after this time.' },
      { path: 'settings.max_concurrency', label: 'Batches at the same time, at most', type: 'number', optional: true, when: (f) => f.type === 'worker', hint: 'Leave this empty to let Cloudflare choose, which it recommends.' },
      { path: 'settings.visibility_timeout_ms', label: 'Time to handle a batch, in milliseconds', type: 'number', optional: true, when: (f) => f.type === 'http_pull', hint: 'After this time, messages that your service did not confirm are handed out again.' },
    ],
    create: { prepare: consumerBody }, edit: { method: 'PUT', keep: ['type', 'script_name', 'dead_letter_queue', 'settings'], prepare: consumerBody },
    remove: { warning: 'Messages stay in the queue until another consumer takes them or they expire.' },
  }),
};

const workflows: Resource = {
  id: 'workflows', title: 'Workflows', noun: 'workflow', about: 'Workflows run long tasks step by step and survive restarts. Deploy one with Wrangler to see it here.',
  path: 'workflows', perPage: 100, key: 'name', name: 'name', needs: 'Workers Scripts',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Worker', path: 'script_name', note: (r) => (r.script_deleted ? 'This Worker was deleted' : undefined) }, { label: 'Class', path: 'class_name', as: 'mono' }, { label: 'Last started', path: 'triggered_on', as: 'date' }],
  actions: [{ label: 'Start a run', icon: 'play', path: '{name}/instances', done: 'Run started', prepare: startBody, when: (r) => !r.script_deleted, fields: [
    { path: 'params', label: 'Parameters as JSON', type: 'area', optional: true, placeholder: '{}', hint: 'Your code reads them as event.payload.' },
    { path: 'instance_id', label: 'ID of the run', optional: true, hint: 'Cloudflare makes one if you leave this empty.' },
  ] }],
  remove: { warning: 'All of its runs are deleted, also those that are still going. The Worker stays, and its next deploy can create the workflow again.', typed: true },
  child: instances,
};

const durableObjects: Resource = {
  id: 'durable-objects', title: 'Durable Objects', noun: 'namespace', about: 'Classes that Workers use to coordinate state appear here after they are deployed.',
  path: 'workers/durable_objects/namespaces', perPage: 1000, key: 'id', name: 'name', needs: 'Workers Scripts', opens: true,
  columns: [{ label: 'Name', path: 'name', or: 'id' }, { label: 'Class', path: 'class', as: 'mono' }, { label: 'Worker', path: 'script' }, { label: 'SQLite storage', path: 'use_sqlite', as: 'yesno' }],
  child: (ns) => ({
    id: 'objects', title: 'Objects', noun: 'object', about: 'Objects appear once a Worker has used them.', path: `workers/durable_objects/namespaces/${encodeURIComponent(ns.id)}/objects`,
    paging: 'cursor', max: 1000, key: 'id', name: 'id', columns: [{ label: 'Object', path: 'id', as: 'mono' }, { label: 'Has stored data', path: 'hasStoredData', as: 'yesno' }],
  }),
};

const containers: Resource = {
  id: 'containers', title: 'Containers', noun: 'container', about: 'Containers that Workers start on demand appear here after they are deployed. Create one with Wrangler, which also uploads its image.', path: 'containers/applications', paging: 'none', key: 'id', name: 'name', needs: 'Workers Containers', opens: true,
  // Their values are often passwords.
  hide: ['configuration.environment_variables.*.value'],
  columns: [{ label: 'Name', path: 'name', sub: 'configuration.image' }, { label: 'Health', path: 'health.summary', as: 'badge', labels: CONTAINER_HEALTH, note: (r) => `${runningIn(r)} running` }, { label: 'Size', path: 'configuration.instance_type' }, { label: 'At most', path: 'max_instances', as: 'num' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  remove: { warning: 'All of its instances stop, and Workers that call it fail. The image and the Worker stay.', typed: true },
};
const registries: Resource = {
  id: 'registries', title: 'Image registries', noun: 'registry', about: 'Containers can use images from Cloudflare’s own registry and public ones from Docker Hub without any setup. Add a registry to use private images.', path: 'containers/registries', paging: 'none', key: 'domain', name: 'domain', needs: 'Workers Containers',
  columns: [{ label: 'Address', path: 'domain' }, { label: 'Provider', path: 'kind', labels: { ...Object.fromEntries(Object.entries(REGISTRIES).map(([kind, r]) => [kind, r.label])), default: 'Cloudflare' } }, { label: 'Signs in as', path: 'public_key', as: 'mono' }, { label: 'Added', path: 'created_at', as: 'date' }],
  remove: { warning: 'Containers can no longer load images from it. Its password stays in the Secrets Store.', verb: 'Remove', when: (r) => r.kind !== 'default' },
};

const dispatchWorkers = (namespace: Row): Resource => ({
  id: 'scripts', title: 'Workers', noun: 'Worker', about: 'Your platform uploads the Workers of your customers over the API. To try it out, run wrangler deploy with the option --dispatch-namespace.',
  path: `workers/dispatch/namespaces/${encodeURIComponent(namespace.namespace_name)}/scripts`, paging: 'none', key: 'script.id', name: 'script.id', needs: 'Workers Scripts', opens: true,
  columns: [{ label: 'Name', path: 'script.id' }, { label: 'Tags', path: 'script.tags', as: 'list' }, { label: 'Deployed with', path: 'script.last_deployed_from', labels: DEPLOYED_WITH }, { label: 'Created', path: 'created_on', as: 'date' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  remove: { warning: 'It stops running at once. Its secrets and all data in Durable Objects that it defines are deleted.', typed: true },
});

const platforms: Resource = {
  id: 'platforms', title: 'Dispatch namespaces', noun: 'namespace', about: 'A namespace holds the Workers of your customers. One Worker of yours receives all requests and decides which of them to run.',
  path: 'workers/dispatch/namespaces', paging: 'none', key: 'namespace_name', name: 'namespace_name', needs: 'Workers Scripts',
  columns: [{ label: 'Name', path: 'namespace_name' }, { label: 'Workers', path: 'script_count', as: 'num' }, { label: 'Trusted', path: 'trusted_workers', as: 'yesno' }, { label: 'Created', path: 'created_on', as: 'date' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [
    { path: 'name', label: 'Name', on: 'create', hint: 'It cannot be changed later.' },
    { path: 'trusted_workers', label: 'Trust the Workers in it', type: 'switch', hint: 'They share the cache of your domain and see details about the visitor in request.cf. Turn this on only if you control their code.' },
  ],
  create: { confirm: (body) => (body.trusted_workers ? TRUSTED : undefined) }, edit: { method: 'PATCH', confirm: (body) => (body.trusted_workers ? TRUSTED : undefined) },
  // Cloudflare refuses to delete a namespace that still holds Workers.
  remove: { warning: 'It is empty, so no Worker is lost. A Worker of yours that has a binding to it can fail at its next deploy.', typed: true, when: (r) => !r.script_count },
  child: dispatchWorkers,
};

const workerDomains: Resource = {
  id: 'domains', title: 'Custom domains', noun: 'domain', about: 'A custom domain sends all of its traffic to one Worker.', path: 'workers/domains', paging: 'none', key: 'id', name: 'hostname', needs: 'Workers Scripts', link: 'hostname',
  columns: [{ label: 'Hostname', path: 'hostname' }, { label: 'Worker', path: 'service' }, { label: 'Domain', path: 'zone_name' }],
  fields: [
    { path: 'zone_id', label: 'Domain', type: 'select', from: ZONES },
    { path: 'hostname', label: 'Hostname', placeholder: 'api.example.com', hint: 'Cloudflare creates the DNS record and certificate' },
    { path: 'service', label: 'Worker', type: 'select', from: { path: 'workers/scripts', value: 'id', label: 'id' } },
  ],
  create: { method: 'PUT', fixed: { enabled: true, previews_enabled: false }, prepare: (body, { picked }) => ({ ...body, zone_name: picked.zone_id?.name }) },
  remove: { warning: 'The hostname stops answering.', verb: 'Remove' },
};

/* ---------- Storage ---------- */

/** Cache times exist only while caching is on, and empty ones mean Cloudflare's own. */
const CACHE_DEFAULTS: Row = { max_age: 60, stale_while_revalidate: 15 };
const cacheTimes = (body: Row): Row => (body.caching ? { ...body, caching: body.caching.disabled ? { disabled: true } : Object.fromEntries(Object.entries(body.caching).map(([k, v]) => [k, v ?? CACHE_DEFAULTS[k]]).filter(([, v]) => v !== undefined)) } : body);
const caches = (f: Form) => f['caching.disabled'] !== true;
const behind = (way: string) => (f: Form) => (f.way ?? 'public') === way;
const hyperdrive: Resource = {
  id: 'hyperdrive', title: 'Hyperdrive', noun: 'connection', about: 'Hyperdrive keeps connections to your own database open, so that Workers reach it quickly.', path: 'hyperdrive/configs', perPage: 100, key: 'id', name: 'name', needs: 'Hyperdrive', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'id' }, { label: 'Type', path: 'origin.scheme', labels: { postgresql: 'PostgreSQL' } }, { label: 'Host', path: 'origin.host', as: 'mono' }, { label: 'Database', path: 'origin.database', as: 'mono' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [
    NAME,
    { path: 'origin.scheme', label: 'Type', type: 'select', options: [['postgres', 'PostgreSQL'], ['mysql', 'MySQL']], value: 'postgres' },
    { path: 'way', label: 'Where the database is', type: 'select', options: [['public', 'On the internet'], ['tunnel', 'Behind a tunnel, with a service token of Access'], ['vpc', 'In a private network, with a service of Workers VPC']], value: 'public' },
    { path: 'origin.host', label: 'Host', placeholder: 'db.example.com', when: (f) => f.way !== 'vpc' },
    { path: 'origin.port', label: 'Port', type: 'number', optional: true, hint: 'Empty means 5432 for PostgreSQL and 3306 for MySQL', when: behind('public') },
    { path: 'origin.access_client_id', label: 'Client ID of the service token', when: behind('tunnel') },
    { path: 'origin.access_client_secret', label: 'Client Secret of the service token', type: 'secret', when: behind('tunnel') },
    { path: 'origin.service_id', label: 'Service', type: 'select', from: { path: 'connectivity/directory/services', value: 'service_id', label: 'name', query: { type: 'tcp' } }, when: behind('vpc') },
    { path: 'origin.database', label: 'Database' },
    { path: 'origin.user', label: 'User' },
    { path: 'origin.password', label: 'Password', type: 'secret', hint: 'Cloudflare never shows it again' },
    { path: 'caching.disabled', label: 'Turn off query caching', type: 'switch', hint: 'Cloudflare then forgets custom cache times.' },
    { path: 'caching.max_age', label: 'Cache answers for, in seconds', type: 'number', optional: true, hint: 'Empty means 60', when: caches },
    { path: 'caching.stale_while_revalidate', label: 'Use an old answer while a new one is loaded, in seconds', type: 'number', optional: true, hint: 'Empty means 15', when: caches },
  ],
  create: {
    path: 'hyperdrive/configs',
    prepare: ({ way, ...body }) => ({ ...cacheTimes(body), origin: { ...body.origin, ...(way === 'public' && { port: body.origin.port ?? (body.origin.scheme === 'mysql' ? 3306 : 5432) }) } }),
  },
  remove: { warning: 'Workers that use this connection can no longer reach the database.', typed: true },
};

const USERS: Field = { path: 'scopes', label: 'Usable by', type: 'checks', options: [['workers', 'Workers'], ['ai_gateway', 'AI Gateway'], ['containers', 'Containers'], ['access', 'Access'], ['dex', 'DEX'], ['websearch', 'Web search'], ['agents', 'Agents']], value: ['workers'] };
const secretStores: Resource = {
  id: 'secrets', title: 'Secrets store', noun: 'store', about: 'A store holds secrets that several Workers can share.', path: 'secrets_store/stores', perPage: 100, key: 'id', name: 'name', needs: 'Secrets Store',
  columns: [{ label: 'Name', path: 'name', sub: 'id' }, { label: 'Created', path: 'created', as: 'date' }, { label: 'Changed', path: 'modified', as: 'date' }],
  fields: [NAME], create: {}, remove: { warning: 'Every secret in this store is deleted.', typed: true },
  child: (store) => ({
    id: 'secrets', title: 'Secrets', noun: 'secret', about: 'Values are encrypted and can never be read back.', path: `secrets_store/stores/${encodeURIComponent(store.id)}/secrets`, perPage: 100, key: 'id', name: 'name',
    columns: [{ label: 'Name', path: 'name', sub: 'comment' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Usable by', path: 'scopes', as: 'list' }, { label: 'Changed', path: 'modified', as: 'date' }],
    fields: [{ ...NAME, on: 'create' }, { path: 'value', label: 'Value', type: 'secret' }, USERS, COMMENT],
    create: { prepare: (body) => [body] }, edit: { method: 'PATCH' }, remove: { warning: 'Workers that read this secret may fail.', typed: true },
    actions: [{ label: 'Duplicate', icon: 'copy', path: '{id}/duplicate', takes: ['scopes', 'comment'], fields: [{ ...NAME, label: 'New name', hint: 'The new secret gets the same value. If you change the value of one later, the other one stays as it is.' }, USERS, COMMENT], done: 'Secret duplicated' }],
  }),
};

/* ---------- AI ---------- */

function checkedProvider(body: Row): Row {
  if (body.slug !== undefined && !/^[a-zA-Z0-9_-]+$/.test(body.slug)) throw new Error('The name in requests can only have letters, numbers, hyphens and underscores.');
  if (body.base_url !== undefined && !/^https:\/\/[^\s/]+/.test(body.base_url)) throw new Error('The address must start with https://.');
  if (body.headers) {
    let headers: unknown;
    try { headers = JSON.parse(body.headers); } catch { throw new Error('The extra headers are not valid JSON.'); }
    if (typeof headers !== 'object' || headers === null || Array.isArray(headers) || Object.values(headers).some((v) => typeof v !== 'string')) throw new Error('Write the extra headers as {"Name": "value"}, with a text for each.');
  }
  return body;
}
const GATEWAY_KEEP = ['authentication', 'byok_only', 'cache_invalidate_on_update', 'cache_ttl', 'collect_logs', 'dlp', 'guardrails', 'log_classification', 'log_management', 'log_management_strategy', 'logpush', 'logpush_public_key', 'multiprovider_enabled', 'otel', 'rate_limiting_interval', 'rate_limiting_limit', 'rate_limiting_technique', 'retry_backoff', 'retry_delay', 'retry_max_attempts', 'spend_limits', 'store_id', 'stripe', 'workers_ai_billing_mode', 'zdr'];
const aiGateways: Resource = {
  id: 'ai-gateway', title: 'AI Gateway', noun: 'gateway', about: 'A gateway sits in front of AI providers to log, cache and limit requests.', path: 'ai-gateway/gateways', perPage: 100, key: 'id', name: 'id', needs: 'AI Gateway', opens: true,
  columns: [{ label: 'Name', path: 'id' }, { label: 'Logs requests', path: 'collect_logs', as: 'yesno' }, { label: 'Caches for', path: 'cache_ttl', as: 'seconds' }],
  fields: [
    { path: 'id', label: 'Name', on: 'create', hint: 'Lowercase letters, numbers and hyphens' },
    { path: 'collect_logs', label: 'Log requests and answers', type: 'switch', value: true },
    { path: 'authentication', label: 'Require a Cloudflare token', type: 'switch', on: 'edit', hint: 'Cloudflare does not let you turn this off again.' },
    { path: 'cache_ttl', label: 'Cache answers for, in seconds', type: 'number', value: '0', hint: '0 turns caching off' },
    { path: 'rate_limiting_limit', label: 'Requests allowed per interval', type: 'number', value: '0', hint: '0 means no limit' },
    { path: 'rate_limiting_interval', label: 'Interval in seconds', type: 'number', value: '0' },
    { path: 'rate_limiting_technique', label: 'Counting', type: 'select', options: [['fixed', 'Fixed windows'], ['sliding', 'Sliding window']], value: 'fixed' },
  ],
  create: { fixed: { cache_invalidate_on_update: false }, note: 'Apps need a Cloudflare API token to send requests through a new gateway.' }, // Cloudflare requires these three in an update, also when they are empty.
  edit: { method: 'PUT', keep: GATEWAY_KEEP, prepare: (body) => ({ cache_ttl: null, rate_limiting_interval: null, rate_limiting_limit: null, ...body }) }, remove: { warning: 'Apps that send requests through this gateway fail. Its logs are deleted.', typed: true },
};
/** Providers that Cloudflare does not know. Their prices are on their page. */
const customProviders: Resource = {
  id: 'custom-providers', title: 'Custom providers', noun: 'provider', about: 'Use gateways for a provider that Cloudflare does not know, or for models of your own.', path: 'ai-gateway/custom-providers', perPage: 100, key: 'id', name: 'name', needs: 'AI Gateway', opens: true, hide: ['headers', 'logo'],
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Name in requests', path: 'slug', as: 'mono' }, { label: 'Address', path: 'base_url', as: 'mono' }],
  fields: [
    { ...NAME, placeholder: 'Our own models' },
    { path: 'slug', label: 'Name in requests', placeholder: 'our-models', hint: 'Letters, numbers, hyphens and underscores. Apps write it with custom- in front of it.' },
    { path: 'base_url', label: 'Address', placeholder: 'https://models.example.com', hint: 'Where the provider answers, over HTTPS.' },
    { ...NOTE },
    { path: 'headers', label: 'Extra headers', type: 'secret', optional: true, hint: 'As JSON, for example {"X-Team": "search"}. Cloudflare sends them to the provider with every request, and Slopflare never shows them again.' },
  ],
  create: { fixed: { enable: true }, prepare: checkedProvider },
  edit: { method: 'PATCH', prepare: checkedProvider, confirm: (body, row) => (row && body.slug !== undefined && body.slug !== row.slug ? `Apps that ask for custom-${row.slug} fail at once, until they ask for custom-${body.slug}.` : row && body.base_url !== undefined && body.base_url !== row.base_url ? `New requests go to ${body.base_url} at once, with the key that the app sends or that is stored in the gateway.` : undefined) },
  toggle: { path: 'enable', label: 'On', on: true, off: false, warnOff: (row, turningOn) => (turningOn ? undefined : `Requests to custom-${row.slug} fail in all gateways until you turn it on again.`) },
  remove: { warning: 'Apps that send requests to it through a gateway fail at once. Its prices are deleted too.', typed: true },
};

const vectorize: Resource = {
  id: 'vectorize', title: 'Vectorize', noun: 'index', about: 'A vector index finds similar items, for example for semantic search.', path: 'vectorize/v2/indexes', paging: 'none', key: 'name', name: 'name', needs: 'Vectorize', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Dimensions', path: 'config.dimensions', as: 'num' }, { label: 'Metric', path: 'config.metric' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [
    { ...NAME, hint: 'Lowercase letters, numbers, hyphens and underscores. It begins with a letter, and cannot change later.' }, NOTE,
    { path: 'config.preset', label: 'Made for', type: 'select', optional: true, options: [['', 'Another model'], ['@cf/baai/bge-small-en-v1.5', 'BGE Small, 384 dimensions'], ['@cf/baai/bge-base-en-v1.5', 'BGE Base, 768 dimensions'], ['@cf/baai/bge-large-en-v1.5', 'BGE Large, 1,024 dimensions'], ['openai/text-embedding-ada-002', 'OpenAI Ada 002, 1,536 dimensions'], ['cohere/embed-multilingual-v2.0', 'Cohere Multilingual 2.0, 768 dimensions']], hint: 'The model that turns your texts into numbers' },
    { path: 'config.dimensions', label: 'Dimensions', type: 'number', value: '768', when: (f) => !f['config.preset'], hint: 'How many numbers your model gives, at most 1,536. It cannot change later.' },
    { path: 'config.metric', label: 'Metric', type: 'select', options: [['cosine', 'Cosine'], ['euclidean', 'Euclidean'], ['dot-product', 'Dot product']], value: 'cosine', when: (f) => !f['config.preset'], hint: 'How two vectors are compared. Cosine is right for most texts.' },
  ],
  create: {}, remove: { warning: 'All vectors in this index are deleted.', typed: true },
};

const aiSearch: Resource = {
  id: 'ai-search', title: 'Namespaces', noun: 'namespace', about: 'A namespace keeps instances apart, for example by customer.', path: 'ai-search/namespaces', perPage: 100, key: 'name', name: 'name', needs: 'AI Search',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [{ ...NAME, on: 'create' }, NOTE], create: {}, remove: { warning: 'Cloudflare only deletes an empty namespace, so delete its instances first.', typed: true, when: (row) => row.name !== 'default' },
  child: (namespace) => ({
    id: 'instances', title: 'Search instances', noun: 'instance', about: 'An instance reads files, a website, a bucket or a database, and answers questions about them.',
    path: `ai-search/namespaces/${encodeURIComponent(namespace.name)}/instances`, perPage: 100, key: 'id', name: 'id', needs: 'AI Search', opens: true,
    // An instance without a source has only the files that were uploaded to it.
    tidy: (row) => { row.type ??= 'upload'; },
    columns: [{ label: 'Name', path: 'id' }, { label: 'Reads', path: 'type', sub: 'source' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Paused', path: 'paused', as: 'yesno' }, { label: 'Public address', path: 'public_endpoint_params.enabled', as: 'yesno' }, { label: 'Last activity', path: 'last_activity', as: 'date' }],
    fields: [
      { path: 'id', label: 'Name', hint: 'Lowercase letters, numbers, hyphens and underscores. It cannot change later.' },
      { path: 'type', label: 'Reads', type: 'select', options: [['upload', 'Uploaded files'], ['r2', 'R2 bucket'], ['web-crawler', 'Website'], ['d1', 'D1 database']], value: 'upload', hint: 'You can upload files to every instance. 5 million tokens a month are indexed for free.' },
      { path: 'source', label: 'Bucket', type: 'select', from: { path: 'r2/buckets', at: 'buckets', value: 'name', label: 'name', query: { per_page: 1000 } }, when: (f) => f.type === 'r2' },
      { path: 'source', label: 'Address of the website', placeholder: 'https://example.com', when: (f) => f.type === 'web-crawler', hint: 'One of your domains on Cloudflare, with a sitemap' },
      { path: 'source', label: 'Database', type: 'select', from: { path: 'd1/database', value: 'uuid', label: 'name', perPage: 100 }, when: (f) => f.type === 'd1' },
      { path: 'source_params.d1.query', label: 'Query', type: 'area', placeholder: 'SELECT id, title, content FROM articles', when: (f) => f.type === 'd1', hint: 'It must return a column with the name id.' },
      { path: 'token_id', label: 'Service token of AI Search', type: 'select', from: { path: 'ai-search/tokens', value: 'id', label: 'name', perPage: 100 }, when: (f) => f.type === 'd1', hint: 'It needs the permission D1 Read. AI Search in Cloudflare can make one.' },
      { path: 'embedding_model', label: 'Model for the meaning', type: 'select', optional: true, options: [['', 'Chosen by Cloudflare'], ...MEANING_MODELS], hint: 'It cannot change later. Models of other companies need AI Gateway.' },
    ],
    create: { prepare: ({ type, ...body }) => (type === 'upload' ? body : { ...body, type }) },
    actions: [{ label: 'Index now', icon: 'refresh', path: '{id}/jobs', fixed: {}, done: 'Indexing started', when: (row) => row.type !== 'upload' }], remove: { warning: 'Its index and all files that were uploaded to it are deleted. The bucket, website or database stays.', typed: true },
  }),
};

/* ---------- Media ---------- */

/** pages/images.tsx draws this list and pages/stream.tsx the one of videos. What they need to add an item is here. */
const images: Resource = {
  id: 'images', title: 'Images', noun: 'image', about: 'Cloudflare stores your pictures and delivers them in the right size.', path: 'images/v1', listPath: 'images/v2', at: 'images', paging: 'none', key: 'id', name: 'filename', needs: 'Images', opens: true,
  columns: [{ label: 'Picture', path: 'filename', or: 'id', sub: 'id' }, { label: 'Uploaded', path: 'uploaded', as: 'date' }],
  fields: [{ path: 'url', label: 'Address of the picture', placeholder: 'https://example.com/photo.jpg', on: 'create' }, { path: 'id', label: 'Custom ID', optional: true, on: 'create' }, { path: 'requireSignedURLs', label: 'Private: require signed URLs', type: 'switch', on: 'create' }],
  create: { form: true, label: 'Add from URL' },
};
const variants: Resource = {
  id: 'variants', title: 'Variants', noun: 'variant', about: 'A variant is a named size that every picture is available in.', path: 'images/v1/variants', at: 'variants', paging: 'none', key: 'id', name: 'id', needs: 'Images',
  columns: [{ label: 'Name', path: 'id' }, { label: 'Fit', path: 'options.fit' }, { label: 'Width', path: 'options.width', as: 'num' }, { label: 'Height', path: 'options.height', as: 'num' }, { label: 'Always public', path: 'neverRequireSignedURLs', as: 'yesno' }],
  fields: [
    { path: 'id', label: 'Name', on: 'create', hint: 'Letters and numbers only' },
    { path: 'options.fit', label: 'Fit', type: 'select', options: pick('scale-down', 'contain', 'cover', 'crop', 'pad'), value: 'scale-down' },
    { path: 'options.width', label: 'Width in pixels', type: 'number', value: '1366' },
    { path: 'options.height', label: 'Height in pixels', type: 'number', value: '768' },
    { path: 'options.metadata', label: 'Photo metadata', type: 'select', options: [['none', 'Remove'], ['copyright', 'Keep copyright'], ['keep', 'Keep all']], value: 'none' },
    { path: 'neverRequireSignedURLs', label: 'Public even for private pictures', type: 'switch' },
  ],
  create: {}, edit: { method: 'PATCH', keep: ['options', 'neverRequireSignedURLs'] }, remove: { warning: 'Pages that use this size show a broken picture.', typed: true },
};

const videos: Resource = {
  id: 'videos', title: 'Videos', noun: 'video', about: 'Stream stores, encodes and plays videos. Upload one from this computer, or add it from a URL.', path: 'stream', paging: 'none', key: 'uid', name: 'meta.name', needs: 'Stream', opens: true,
  columns: [{ label: 'Video', path: 'meta.name', or: 'uid', sub: 'uid' }, { label: 'Added', path: 'created', as: 'date' }],
  fields: [{ path: 'url', label: 'Address of the video file', placeholder: 'https://example.com/clip.mp4', on: 'create' }, { path: 'meta.name', label: 'Name', optional: true }, { path: 'requireSignedURLs', label: 'Private: require signed URLs', type: 'switch' }, { path: 'allowedOrigins', label: 'Sites that may play it', type: 'lines', optional: true, hint: 'One per line. Empty allows every site.' }, { path: 'watermark.uid', label: 'Watermark', type: 'select', optional: true, from: { path: 'stream/watermarks', value: 'uid', label: 'name' }, on: 'create' }],
  create: { path: 'stream/copy', label: 'Add from URL' },
};
const liveInputs: Resource = {
  id: 'live', title: 'Live inputs', noun: 'live input', about: 'Send a live stream from OBS or another encoder to a live input. Open one to see its address and key.', path: 'stream/live_inputs', at: 'liveInputs', paging: 'none', key: 'uid', name: 'meta.name', needs: 'Stream', opens: true,
  columns: [{ label: 'Name', path: 'meta.name', or: 'uid', sub: 'uid' }, { label: 'Encoders', path: 'enabled', labels: { true: 'Can connect', false: 'Switched off' } }, { label: 'Created', path: 'created', as: 'date' }, { label: 'Changed', path: 'modified', as: 'date' }],
  fields: [{ path: 'meta.name', label: 'Name' }, { path: 'recording.mode', label: 'Watching and recording', type: 'select', options: [['automatic', 'Can be watched, and is recorded'], ['off', 'Only passed on to outputs']], value: 'automatic', on: 'create' }],
  create: {}, remove: { warning: 'Encoders can no longer connect. Recordings are kept.' },
  child: (input) => ({
    id: 'outputs', title: 'Outputs', noun: 'output', about: 'An output sends the live stream on to another service, such as YouTube or Twitch.',
    path: `stream/live_inputs/${encodeURIComponent(input.uid)}/outputs`, paging: 'none', key: 'uid', name: 'url', needs: 'Stream', hide: ['streamKey'],
    columns: [{ label: 'Sends to', path: 'url', as: 'mono' }],
    fields: [{ path: 'url', label: 'Server', placeholder: 'rtmp://a.rtmp.youtube.com/live2', on: 'create' }, { path: 'streamKey', label: 'Stream key', type: 'secret', on: 'create', hint: 'The other service shows it next to the server.' }],
    // Cloudflare changes nothing but the switch.
    create: {}, edit: { method: 'PUT', keep: ['enabled'], when: () => false }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'The other service no longer gets the live stream.' }, remove: { warning: 'The other service no longer gets the live stream.' },
  }),
};
const POSITIONS: [string, string][] = [['upperRight', 'Top right'], ['upperLeft', 'Top left'], ['lowerRight', 'Bottom right'], ['lowerLeft', 'Bottom left'], ['center', 'Center']];
const watermarks: Resource = {
  id: 'watermarks', title: 'Watermarks', noun: 'watermark', about: 'A watermark puts your logo on videos. Choose one when you add a video.', path: 'stream/watermarks', paging: 'none', key: 'uid', name: 'name', needs: 'Stream',
  columns: [{ label: 'Name', path: 'name', or: 'uid' }, { label: 'Position', path: 'position' }, { label: 'Size', path: 'size', as: 'bytes' }, { label: 'Created', path: 'created', as: 'date' }],
  fields: [NAME, { path: 'url', label: 'Address of the picture', placeholder: 'https://example.com/logo.png' }, { path: 'position', label: 'Position', type: 'select', options: POSITIONS, value: 'upperRight' }],
  create: {}, remove: { warning: 'Videos that already have it keep it.' },
};
const calls: Resource = {
  id: 'realtime', title: 'Realtime apps', noun: 'app', about: 'Realtime carries audio, video and data between people over WebRTC.', path: 'realtime/sfu_apps', paging: 'none', key: 'uid', name: 'name', needs: 'Calls', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'uid' }, { label: 'Created', path: 'created', as: 'date' }],
  fields: [NAME], create: { reveal: [['uid', 'App ID'], ['secret', 'App secret']] }, edit: { method: 'PUT', keep: ['name'] }, remove: { warning: 'Calls that use this app end.', typed: true },
};
const turnKeys: Resource = {
  id: 'turn', title: 'TURN keys', noun: 'TURN key', about: 'TURN relays WebRTC traffic for people behind strict firewalls.', path: 'realtime/turn_keys', paging: 'none', key: 'uid', name: 'name', needs: 'Calls', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'uid' }, { label: 'Created', path: 'created', as: 'date' }],
  fields: [NAME], create: { reveal: [['uid', 'Key ID'], ['secret', 'API token']] }, edit: { method: 'PUT', keep: ['name'] }, remove: { warning: 'Apps can no longer create TURN credentials with it.', typed: true },
};
const kitApps: Resource = {
  id: 'kit', title: 'RealtimeKit', noun: 'RealtimeKit app', about: 'RealtimeKit has everything for video calls in your own app: rooms, roles, recordings and the look.', path: 'realtime/kit/apps', at: 'data', paging: 'none', query: { per_page: 100 }, key: 'id', name: 'name', needs: 'Realtime', opens: true,
  columns: [{ label: 'Name', path: 'name', or: 'id', sub: 'id' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [NAME], create: {}, edit: { method: 'PATCH', keep: ['name'] },
};

/* ---------- Zero Trust ---------- */

const accessApps: Resource = {
  // pages/access-app.tsx changes them, and pages/access-new-app.tsx makes new ones.
  id: 'apps', title: 'Applications', noun: 'application', about: 'Access asks people to sign in before they reach an application.', path: 'access/apps', perPage: 100, key: 'id', name: 'name', needs: 'Access: Apps and Policies', opens: true,
  columns: [{ label: 'Name', path: 'name', or: 'id', sub: 'domain' }, { label: 'Type', path: 'type', as: 'word', labels: APP_TYPES }, { label: 'Session', path: 'session_duration', as: 'span' }, { label: 'Policies', path: 'policies', as: 'count', note: opensTo }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  // The API may return these, and nobody needs to see them. "*" is for several ways to sign in.
  hide: ['password', 'token', 'client_secret'].flatMap((name) => [`scim_config.authentication.${name}`, `scim_config.authentication.*.${name}`]),
  remove: { warning: deletedApp, typed: true, when: (r) => !isBuiltIn(r as App) },
};
const accessPolicies: Resource = {
  id: 'policies', title: 'Policies', noun: 'policy', about: 'A policy says who may open the applications that use it.', path: 'access/policies', perPage: 100, key: 'id', name: 'name', needs: 'Access: Apps and Policies', opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Decision', path: 'decision', as: 'badge', labels: Object.fromEntries(DECISIONS.map(([id, label]) => [id, label])) }, { label: 'Applications', path: 'app_count', as: 'num' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  // An application that loses its only policy locks everybody out, so a policy is taken out of its applications first.
  remove: { warning: 'No application uses this policy.', when: (r) => !r.app_count },
};
const accessGroups: Resource = {
  id: 'groups', title: 'Groups', noun: 'group', about: 'A group is a set of people that several policies can share.', path: 'access/groups', perPage: 100, key: 'id', name: 'name', needs: 'Access: Organizations, Identity Providers, and Groups', opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Created', path: 'created_at', as: 'date' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  remove: { warning: 'Policies that refer to this group stop matching these people.', typed: true },
};
const serviceTokens: Resource = {
  id: 'service-tokens', title: 'Service tokens', noun: 'service token', about: 'Service tokens let scripts through Access without a person signing in.', path: 'access/service_tokens', perPage: 100, key: 'id', name: 'name', needs: 'Access: Service Tokens',
  columns: [{ label: 'Name', path: 'name', sub: 'client_id' }, { label: 'Expires', path: 'expires_at', as: 'date', expires: true }, { label: 'Last used', path: 'last_seen_at', as: 'date' }],
  fields: [NAME, { path: 'duration', label: 'Valid for', type: 'select', options: [['720h', '30 days'], ['2190h', '3 months'], ['8760h', '1 year'], ['43800h', '5 years'], ['forever', 'No expiry']], value: '8760h' }],
  create: { reveal: [['client_id', 'CF-Access-Client-Id'], ['client_secret', 'CF-Access-Client-Secret']] }, edit: { method: 'PUT', keep: ['duration', 'enabled', 'name', 'tags'] }, remove: { warning: 'Scripts that use this token are locked out at once.', typed: true, verb: 'Revoke' },
  actions: [{ label: 'Create a new secret', icon: 'restart', path: '{id}/rotate', confirm: 'The current secret stops working.', reveal: [['client_id', 'CF-Access-Client-Id'], ['client_secret', 'CF-Access-Client-Secret']] }],
};
const accessUsers: Resource = {
  id: 'users', title: 'Users', noun: 'user', about: 'People appear here after they sign in for the first time.', path: 'access/users', perPage: 1000, key: 'id', name: 'email', needs: 'Access: Users', opens: true,
  columns: [{ label: 'Person', path: 'name', or: 'email', sub: 'email' }, { label: 'Access seat', path: 'access_seat', as: 'yesno' }, { label: 'Gateway seat', path: 'gateway_seat', as: 'yesno' }, { label: 'Last sign-in', path: 'last_successful_login', as: 'date' }],
};
const oauth = (f: Form) => hasClient(f.type);
const LOGINS = { onetimepin: 'One-time PIN', google: 'Google', 'google-apps': 'Google Workspace', azureAD: 'Microsoft Entra ID', github: 'GitHub', okta: 'Okta', saml: 'SAML', linkedin: 'LinkedIn', oidc: 'OpenID Connect', onelogin: 'OneLogin', pingone: 'PingOne', cloudflare: 'Cloudflare account', passkeys: 'Passkey' };
/** Only the answer that turns SCIM on has its secret. */
const SCIM: Write['reveal'] = [['scim_config.scim_base_url', 'SCIM endpoint'], ['scim_config.secret', 'SCIM secret']];
const identity: Resource = {
  id: 'login-methods', title: 'Login methods', noun: 'login method', about: 'Login methods are the ways people can sign in, such as Google or a one-time PIN.', path: 'access/identity_providers', perPage: 100, key: 'id', name: 'name', needs: 'Access: Organizations, Identity Providers, and Groups',
  columns: [{ label: 'Name', path: 'name', or: 'type', labels: LOGINS }, { label: 'Type', path: 'type', as: 'word', labels: LOGINS }, { label: 'SCIM', path: 'scim_config.enabled', as: 'yesno' }],
  hide: ['config.client_secret', 'scim_config.secret'],
  fields: [
    { path: 'type', label: 'Type', type: 'select', on: 'create', options: (['onetimepin', 'google', 'google-apps', 'azureAD', 'github', 'okta', 'oidc', 'saml'] as const).map((t) => [t, LOGINS[t]]), value: 'onetimepin', hint: 'A one-time PIN comes by email and needs no other service.' },
    { path: 'name', label: 'Name', placeholder: 'Company sign-in' },
    { path: 'config.client_id', label: 'Client ID', when: oauth, hint: 'The other service gives you this and the client secret when you register Cloudflare there.' }, { path: 'config.client_secret', label: 'Client secret', type: 'secret', when: oauth },
    { path: 'config.apps_domain', label: 'Google Workspace domain', placeholder: 'example.com', when: (f) => f.type === 'google-apps' },
    { path: 'config.directory_id', label: 'Directory (tenant) ID', when: (f) => f.type === 'azureAD' },
    { path: 'config.okta_account', label: 'Okta address', placeholder: 'https://example.okta.com', when: (f) => f.type === 'okta' },
    { path: 'config.onelogin_account', label: 'OneLogin address', on: 'edit', when: (f) => f.type === 'onelogin' }, { path: 'config.ping_env_id', label: 'Environment ID', on: 'edit', when: (f) => f.type === 'pingone' },
    ...samlFields,
    { path: 'config.auth_url', label: 'Authorization address', placeholder: 'https://login.example.com/authorize', when: (f) => f.type === 'oidc' }, { path: 'config.token_url', label: 'Token address', placeholder: 'https://login.example.com/token', when: (f) => f.type === 'oidc' }, { path: 'config.certs_url', label: 'Certificate address', placeholder: 'https://login.example.com/keys', when: (f) => f.type === 'oidc' },
  ],
  create: { reveal: SCIM, prepare: (body) => loginBody({ config: {}, ...body }, {}) },
  // An update replaces everything. Access keeps the stored client secret if the request has none, and loginBody asks for it where that does not work.
  edit: { method: 'PUT', reveal: SCIM, keep: ['name', 'type', 'config', 'scim_config', 'saml_certificate_set_id'], prepare: loginBody, confirm: () => LOGIN_RISK, when: (r) => !r.read_only, closed: { text: 'Cloudflare does not let this login method be changed.' } },
  remove: { warning: 'Nobody can sign in with this method any more. People without another method are locked out of your applications.', typed: true },
};
const signIns: Resource = {
  // One request can cause several events with the same ray ID, but nothing here acts on a single event.
  id: 'sign-ins', title: 'Sign-ins', noun: 'sign-in', about: 'Every attempt to open an application is listed here, with its result.', path: 'access/logs/access_requests', perPage: 100, max: 500, query: { direction: 'desc' }, key: 'ray_id', name: 'user_email', needs: 'Access: Audit Logs',
  columns: [{ label: 'Person', path: 'user_email' }, { label: 'Application', path: 'app_domain' }, { label: 'Allowed', path: 'allowed', as: 'yesno' }, { label: 'Event', path: 'action', as: 'word' }, { label: 'Login method', path: 'connection', labels: LOGINS }, { label: 'IP address', path: 'ip_address', as: 'mono' }, { label: 'Time', path: 'created_at', as: 'date' }],
};

const gatewayRules: Resource = {
  id: 'rules', title: 'Policies', noun: 'policy', about: 'A policy says what your people may reach on the internet.', path: 'gateway/rules', paging: 'none', key: 'id', name: 'name', needs: 'Zero Trust', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Applies to', path: 'filters', as: 'list', labels: Object.fromEntries(Object.entries(KINDS).map(([id, { title }]) => [id, title])) }, { label: 'Action', path: 'action', as: 'badge', labels: Object.fromEntries(Object.entries(ACTIONS).map(([id, { label }]) => [id, label])) }, { label: 'Order', path: 'precedence', as: 'num' }],
};
const gatewayLists: Resource = {
  id: 'lists', title: 'Lists', noun: 'list', about: 'Lists hold domains, URLs, IPs or serial numbers that policies refer to.', path: 'gateway/lists', paging: 'none', key: 'id', name: 'name', needs: 'Zero Trust',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Holds', path: 'type', labels: { CATEGORY: 'Categories', LOCATION: 'Places', DEVICE: 'Devices', AAGUID: 'Security keys' } }, { label: 'Entries', path: 'count', as: 'num' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  fields: [NAME, { path: 'type', label: 'Holds', type: 'select', options: [['DOMAIN', 'Domains'], ['URL', 'URLs'], ['IP', 'IP addresses'], ['EMAIL', 'Email addresses'], ['SERIAL', 'Serial numbers']], value: 'DOMAIN', on: 'create' }, NOTE, { path: 'items', label: 'Entries', type: 'lines', optional: true, on: 'create', to: ((v: string[]) => v.map((value) => ({ value }))) as never, back: (() => '') as never }],
  // Without "items" Cloudflare leaves the entries as they are.
  create: {}, edit: { method: 'PUT', keep: ['name', 'description'], prepare: emptied('description') }, remove: { warning: 'Policies that use this list stop matching.', typed: true },
  child: (list) => ({
    id: 'items', title: 'Entries', noun: 'entry', about: 'Add entries for policies to match.', path: `gateway/lists/${encodeURIComponent(list.id)}/items`, perPage: 1000, key: 'value', name: 'value',
    columns: [{ label: 'Entry', path: 'value', as: 'mono', sub: 'description' }, { label: 'Added', path: 'created_at', as: 'date' }],
    fields: [{ path: 'value', label: 'Entries', type: 'lines', hint: 'One per line' }],
    create: { method: 'PATCH', path: `gateway/lists/${encodeURIComponent(list.id)}`, prepare: (body) => ({ append: (body.value as string[]).map((value) => ({ value })) }) },
    remove: { method: 'PATCH', path: `gateway/lists/${encodeURIComponent(list.id)}`, prepare: (_b, { row }) => ({ remove: [row!.value] }), warning: 'Policies no longer match it.' },
  }),
};
const locations: Resource = {
  id: 'locations', title: 'DNS locations', noun: 'location', about: 'A location is an office or home whose DNS goes through Gateway.', path: 'gateway/locations', paging: 'none', key: 'id', name: 'name', needs: 'Zero Trust', opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Public addresses', path: 'networks.*.network', as: 'list' }, { label: 'IPv4 server', path: 'ipv4_destination', as: 'mono' }, { label: 'IPv6 server', path: 'ip', as: 'mono' }, { label: 'Default', path: 'client_default', as: 'yesno' }],
  fields: [NAME, { path: 'networks', label: 'Public addresses of this place', type: 'lines', optional: true, placeholder: '203.0.113.1/32', hint: 'Gateway knows by them that a lookup over IPv4 is yours. Encrypted DNS and IPv6 do not need them.', to: ((v: string[]) => v.map((network) => ({ network }))) as never, back: ((v: Row[]) => v.map((n) => n.network).join('\n')) as never }, { path: 'client_default', label: 'Default location', type: 'switch' }],
  create: { note: 'Open it afterwards to see the addresses that you enter in your router, browser or phone.', prepare: (body) => { const odd = ((body.networks ?? []) as Row[]).map((n) => officeProblem(n.network)).find(Boolean); if (odd) throw new Error(odd); return body; } },
  edit: { method: 'PUT', keep: ['client_default', 'dns64_enabled', 'dns_destination_ips_id', 'ecs_support', 'endpoints', 'max_ttl', 'name', 'networks'], prepare: emptied('networks') }, remove: { warning: 'DNS from this location is no longer filtered.', typed: true },
};
const VNET: Field = { path: 'virtual_network_id', label: 'Virtual network', type: 'select', optional: true, from: { path: 'teamnet/virtual_networks', value: 'id', label: 'name', perPage: 100, query: { is_deleted: false } } };
/** Mesh nodes lead to private networks too. */
const WAY: Field = { path: 'tunnel_id', label: 'Tunnel or Mesh node', type: 'select', from: { path: 'tunnels', value: 'id', label: 'name', perPage: 100, query: { is_deleted: false, tun_types: 'cfd_tunnel,warp_connector' } } };
const routes: Resource = {
  id: 'routes', title: 'Private routes', noun: 'route', about: 'A route makes a private network reachable through a tunnel or a Mesh node.', path: 'teamnet/routes', perPage: 100, query: { is_deleted: false }, key: 'id', name: 'network', needs: 'Cloudflare Tunnel',
  columns: [{ label: 'Network', path: 'network', as: 'mono' }, { label: 'Tunnel', path: 'tunnel_name' }, { label: 'Virtual network', path: 'virtual_network_name' }, { label: 'Comment', path: 'comment' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [{ path: 'network', label: 'Network', placeholder: '10.0.0.0/16' }, WAY, VNET, COMMENT],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Devices can no longer reach this network.' },
};
const hostnameRoutes: Resource = {
  id: 'hostname-routes', title: 'Hostname routes', noun: 'route', about: 'A hostname route opens a private app by its name through a tunnel or a Mesh node.', path: 'zerotrust/routes/hostname', perPage: 100, query: { is_deleted: false }, key: 'id', name: 'hostname', needs: 'Cloudflare Tunnel',
  columns: [{ label: 'Hostname', path: 'hostname', as: 'mono', sub: 'comment' }, { label: 'Matches', path: 'match_type' }, { label: 'Tunnel', path: 'tunnel_name', or: 'tunnel_id' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [{ path: 'hostname', label: 'Hostname', placeholder: 'wiki.internal.example.com' }, { path: 'match_type', label: 'Matches', type: 'select', options: [['suffix', 'Hostname and its subdomains'], ['exact', 'Only this hostname']], value: 'suffix' }, WAY, COMMENT],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Devices can no longer open this hostname through the tunnel.' },
};
const virtualNetworks: Resource = {
  id: 'virtual-networks', title: 'Virtual networks', noun: 'virtual network', about: 'Virtual networks keep private networks with the same IP ranges apart.', path: 'teamnet/virtual_networks', perPage: 100, query: { is_deleted: false }, key: 'id', name: 'name', needs: 'Cloudflare Tunnel',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Default', path: 'is_default_network', as: 'yesno' }, { label: 'Comment', path: 'comment' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [NAME, COMMENT, { path: 'is_default_network', label: 'Default network', type: 'switch' }],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Its routes must be deleted first.' },
};
const devices: Resource = {
  id: 'devices', title: 'Devices', noun: 'device', about: 'Devices appear here after someone enrols with the Cloudflare One client.', path: 'devices/physical-devices', paging: 'cursor', perPage: 100, key: 'id', name: 'name', needs: 'Zero Trust', opens: true,
  columns: [{ label: 'Device', path: 'name', sub: 'last_seen_user.email' }, { label: 'System', path: 'device_type', sub: 'os_version', as: 'word', labels: { mac: 'macOS', macos: 'macOS', ios: 'iOS', chromeos: 'ChromeOS' } }, { label: 'Client', path: 'client_version', as: 'mono' }, { label: 'Active sign-ins', path: 'active_registrations', as: 'num' }, { label: 'Last seen', path: 'last_seen_at', as: 'date' }],
  remove: { warning: 'Everybody is signed out on it. It has to join your organization again before it reaches private networks.', verb: 'Remove' },
};
const profiles: Resource = {
  id: 'profiles', title: 'Device profiles', noun: 'profile', about: 'A profile gives some devices other settings than the default profile.', path: 'devices/policy', listPath: 'devices/policies', paging: 'none', key: 'policy_id', name: 'name', needs: 'Zero Trust', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'For devices that match', path: 'match', as: 'mono' }, { label: 'Order', path: 'precedence', as: 'num' }],
  fields: [NAME, NOTE, { path: 'match', label: 'For devices that match', type: 'area', placeholder: 'identity.email == "anna@example.com"' }, { path: 'precedence', label: 'Order', type: 'number', value: '100', hint: 'The matching profile with the lowest number is used.' }],
  create: { note: 'It begins with the settings of Cloudflare, not with those of your default profile. Open it afterwards to change them.' }, edit: { method: 'PATCH' }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Its devices use the next profile that matches, or the default one.' }, remove: { warning: 'Its devices use the next profile that matches, or the default one.', typed: true },
};

/* ---------- Security ---------- */

const turnstile: Resource = {
  id: 'turnstile', title: 'Turnstile', noun: 'widget', about: 'Turnstile checks that visitors are human, without a puzzle.', path: 'challenges/widgets', perPage: 100, key: 'sitekey', name: 'name', needs: 'Turnstile Sites', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'sitekey' }, { label: 'What visitors do', path: 'mode' }, { label: 'Hostnames', path: 'domains', as: 'list' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [NAME, { path: 'domains', label: 'Hostnames', type: 'lines', placeholder: 'example.com', hint: 'One per line, without https://. Subdomains are included.' }, { path: 'mode', label: 'What visitors do', type: 'select', options: MODES.map(([id, name]) => [id, name]), value: 'managed', hint: 'Managed: Cloudflare decides whether they have to click a box.' }, { path: 'clearance_level', label: 'Spare them other challenges afterwards', type: 'select', options: CLEARANCE.map(([id, name]) => [id, name]), value: 'no_clearance', hint: 'For security rules on the same domain, which has to be in this account.' }],
  create: { reveal: [['sitekey', 'Site key'], ['secret', 'Secret key']], prepare: checkedHosts }, edit: { method: 'PUT', keep: KEEP, prepare: checkedHosts }, remove: { warning: 'Forms that use this widget stop working.', typed: true },
  actions: [{ label: 'Create a new secret key', icon: 'restart', path: '{sitekey}/rotate_secret', fixed: { invalidate_immediately: false }, confirm: 'The current secret keeps working for two hours.', reveal: [['secret', 'Secret key']] }],
};

const accessRules = (scope: 'account' | 'zone'): Resource => ({
  id: 'ip-rules', title: 'IP access rules', noun: 'rule', about: scope === 'zone' ? 'Block, challenge or allow visitors by IP address, country or network.' : 'These rules apply to every domain in the account.', scope,
  path: 'firewall/access_rules/rules', perPage: 100, key: 'id', name: 'configuration.value', needs: scope === 'zone' ? 'Firewall Services' : 'Account Firewall Access Rules',
  columns: [{ label: 'Visitor', path: 'configuration.value', as: 'mono' }, { label: 'Matches', path: 'configuration.target' }, { label: 'Action', path: 'mode', as: 'badge' }, { label: 'Note', path: 'notes' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [
    { path: 'configuration.target', label: 'Match by', type: 'select', options: [['ip', 'IPv4 address'], ['ip6', 'IPv6 address'], ['ip_range', 'IP range'], ['asn', 'Network (ASN)'], ['country', 'Country code']], value: 'ip', on: 'create' },
    { path: 'configuration.value', label: 'Value', placeholder: '203.0.113.7', on: 'create' },
    { path: 'mode', label: 'Action', type: 'select', options: [...CHALLENGES, ['whitelist', 'Allow']], value: 'block' },
    { path: 'notes', label: 'Note', optional: true },
  ],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Visitors are no longer matched by this rule.' },
});

const ruleLists: Resource = {
  id: 'lists', title: 'Lists', noun: 'list', about: 'Lists hold IPs, hostnames, networks or redirects for use in rules.', path: 'rules/lists', paging: 'none', key: 'id', name: 'name', needs: 'Account Filter Lists', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Holds', path: 'kind' }, { label: 'Entries', path: 'num_items', as: 'num' }, { label: 'Used in rules', path: 'num_referencing_filters', as: 'num' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [{ ...NAME, on: 'create', hint: 'Lowercase letters, numbers and underscores' }, { path: 'kind', label: 'Holds', type: 'select', options: [['ip', 'IP addresses'], ['hostname', 'Hostnames'], ['asn', 'Networks (ASN)'], ['redirect', 'Redirects']], value: 'ip', on: 'create' }, NOTE],
  create: { note: 'A list does nothing until a rule uses it. For a list of redirects, the switch is below the lists.' }, edit: { method: 'PUT', keep: ['description'], prepare: emptied('description') }, remove: { warning: 'A list that rules still use cannot be deleted.', typed: true },
};

const insights: Resource = {
  id: 'insights', title: 'Security insights', noun: 'insight', about: 'Cloudflare found no open problems in this account.', path: 'security-center/insights', at: 'issues', perPage: 100, max: 500, query: { dismissed: false }, key: 'id', name: 'subject', needs: 'Account Security Center Insights',
  columns: [{ label: 'Affects', path: 'subject' }, { label: 'Problem', path: 'issue_class', as: 'word' }, { label: 'Severity', path: 'severity', as: 'badge' }, { label: 'Since', path: 'since', as: 'date' }], link: 'resolve_link',
  actions: [{ label: 'Dismiss', icon: 'dismiss', method: 'PUT', path: '{id}/dismiss', fixed: { dismiss: true }, confirm: 'It is hidden from this list. The problem itself is not fixed.', done: 'Insight dismissed' }],
};

/** Adding and changing them happens in pages/balancing-*.tsx, because a wrong server takes a site offline. */
const pools: Resource = {
  id: 'pools', title: 'Pools', noun: 'pool', about: 'A pool is a group of servers that a load balancer can send visitors to. Add one first, and then a load balancer in the tab “Load balancing” of a domain.', path: 'load_balancers/pools', perPage: 100, key: 'id', name: 'name', needs: 'Load Balancing: Monitors and Pools', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }],
  edit: { method: 'PATCH' }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Load balancers stop sending visitors to it, and use their next pool or the fallback pool.' },
};
const monitors: Resource = {
  id: 'monitors', title: 'Monitors', noun: 'monitor', about: 'A monitor tests regularly whether the servers of a pool are healthy. Without one, visitors are sent to servers that are down.', path: 'load_balancers/monitors', perPage: 100, key: 'id', name: 'description', needs: 'Load Balancing: Monitors and Pools', opens: true,
  columns: [{ label: 'Name', path: 'description', or: 'id', note: (m) => (m.description ? undefined : monitorName(m as Monitor)) }, { label: 'Type', path: 'type', labels: { http: 'HTTP', https: 'HTTPS', tcp: 'TCP', udp_icmp: 'UDP', icmp_ping: 'Ping', smtp: 'Mail server' } }, { label: 'Path', path: 'path', as: 'mono' }, { label: 'Expects', path: 'expected_codes' }, { label: 'Every', path: 'interval', as: 'seconds' }],
};

/* ---------- Account ---------- */

/** Cloudflare lists all roles of a member in one row, also those that do not count for the whole account. */
const limited = (member: Row) => {
  const policies: Row[] = member.policies ?? [];
  const some = policies.filter((p) => p.access === 'deny' || p.resource_groups?.some((g: Row) => g.scope?.objects?.some((o: Row) => o.key !== '*'))).length;
  return !some ? undefined : some === policies.length ? 'Selected domains or products only' : 'Some for selected domains or products only';
};
/** Rights are changed on the page of a member: pages/members.tsx. A form that sends roles would give them for the whole account. */
const members: Resource = {
  id: 'members', title: 'Members', noun: 'member', about: 'People who can manage this account.', path: 'members', perPage: 50, key: 'id', name: 'user.email', needs: 'Account Settings', opens: true,
  columns: [{ label: 'Person', path: 'user.email', or: 'email' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Roles', path: 'roles.*.name', as: 'list', note: limited }, { label: 'Two-factor sign-in', path: 'user.two_factor_authentication_enabled', as: 'yesno' }],
  remove: { warning: 'They lose access to this account at once. If this is you, this app loses it too.', typed: true, verb: 'Remove' },
};

/** What somebody gets by joining a group. A group without rights gives nothing, so nobody has to be asked. */
const joining = (group: Row) => {
  const policies: Row[] = group.policies ?? [];
  const roles = [...new Set(policies.flatMap((p) => (p.permission_groups ?? []).map((g: Row) => g.name ?? 'a role without a name')))];
  return policies.length ? `This person then gets all rights of the group ${group.name}: ${roles.join(', ') || 'Cloudflare does not say which'}. The page of the group says where they count.` : undefined;
};
const groups: Resource = {
  id: 'groups', title: 'Groups', noun: 'group', about: 'A group gives several members the same permissions.', path: 'iam/user_groups', perPage: 100, key: 'id', name: 'name', needs: 'Account Settings',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Permission policies', path: 'policies', as: 'count' }, { label: 'Created', path: 'created_on', as: 'date' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [NAME], create: { note: 'A new group has no rights. Open it afterwards to choose them.' }, remove: { warning: 'Its members lose the permissions that they have only through this group. If you are one of them, you lose them too.', typed: true },
  child: (group) => ({
    id: 'people', title: 'People in this group', noun: 'person', about: 'Members of the account can be added to this group.', path: `iam/user_groups/${encodeURIComponent(group.id)}/members`, perPage: 100, key: 'id', name: 'email', needs: 'Account Settings',
    columns: [{ label: 'Person', path: 'email', or: 'id' }, { label: 'Status', path: 'status', as: 'badge' }],
    fields: [{ path: 'id', label: 'Member', type: 'select', from: { path: 'members', value: 'id', label: 'user.email', perPage: 50 } }],
    create: { prepare: (body) => [body], confirm: () => joining(group) }, remove: { warning: 'They lose the permissions that they have only through this group. If this is you, you lose them too.', verb: 'Remove' },
  }),
};

const ALERTS: Source = { path: 'alerting/v3/available_alerts', value: 'type', label: 'display_name', grouped: true };

const subscriptions: Resource = {
  id: 'subscriptions', title: 'Subscriptions', noun: 'subscription', about: 'This account has no paid subscriptions.', path: 'subscriptions', perPage: 50, key: 'id', name: 'rate_plan.public_name', needs: 'Billing', opens: true,
  columns: [{ label: 'Plan', path: 'rate_plan.public_name', or: 'rate_plan.id', sub: 'zone.name' }, { label: 'State', path: 'state', as: 'badge', labels: { AwaitingPayment: 'Awaiting payment' } }, { label: 'Price', path: 'price', as: 'money' }, { label: 'Billed', path: 'frequency', as: 'word' }, { label: 'Period ends', path: 'current_period_end', as: 'date' }],
};
const bills: Resource = {
  id: 'bills', title: 'Bills', noun: 'bill', about: 'Charges and payments of this account appear here.', path: 'billing/history', perPage: 50, max: 500, key: 'id', name: 'description', needs: 'Billing', link: 'hosted_invoice_url',
  columns: [{ label: 'Description', path: 'description', or: 'type', labels: { charge: 'Charge', refund: 'Refund' } }, { label: 'Date', path: 'occurred_at', as: 'day' }, { label: 'Type', path: 'type', as: 'word' }, { label: 'Amount', path: 'amount', as: 'money' }, { label: 'Status', path: 'status', as: 'badge' }],
};

/* ---------- One domain ---------- */

const Z = 'zone' as const;
const certificatePacks: Resource = {
  id: 'edge', title: 'Edge certificates', noun: 'certificate', about: 'Edge certificates encrypt traffic between visitors and Cloudflare.', scope: Z, path: 'ssl/certificate_packs', perPage: 50, query: { status: 'all' }, key: 'id', name: 'hosts.0', needs: 'SSL and Certificates',
  columns: [{ label: 'Covers', path: 'hosts', as: 'list' }, { label: 'Type', path: 'type', as: 'word', labels: { sni_custom: 'Custom', mh_custom: 'Custom' } }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Issued by', path: 'certificate_authority' }, { label: 'Expires', path: 'certificates.0.expires_on', as: 'date', expires: true }],
  fields: [{ path: 'hosts', label: 'Hostnames', type: 'lines', hint: 'Must include the domain itself' }, { path: 'certificate_authority', label: 'Issued by', type: 'select', options: [['google', 'Google Trust Services'], ['lets_encrypt', "Let's Encrypt"], ['ssl_com', 'SSL.com']], value: 'google' }, { path: 'validation_method', label: 'Prove ownership by', type: 'select', options: [['txt', 'DNS record'], ['http', 'HTTP file'], ['email', 'Email']], value: 'txt' }, { path: 'validity_days', label: 'Valid for', type: 'select', options: [['14', '14 days'], ['30', '30 days'], ['90', '90 days']], value: '90', to: Number as never }],
  create: { path: 'ssl/certificate_packs/order', fixed: { type: 'advanced' }, label: 'Order certificate', note: 'This needs Advanced Certificate Manager, which is a paid add-on.' }, remove: { warning: 'Visitors to these hostnames get a certificate error unless another certificate covers them.', typed: true },
};
const originCertificates: Resource = {
  id: 'origin', title: 'Origin certificates', noun: 'certificate', about: 'Install an origin certificate on your server to encrypt traffic from Cloudflare.', scope: Z, path: '/certificates', perPage: 50, query: { zone_id: '{zone}' }, key: 'id', name: 'hostnames.0', needs: 'SSL and Certificates',
  columns: [{ label: 'Covers', path: 'hostnames', as: 'list' }, { label: 'Key type', path: 'request_type', as: 'word' }, { label: 'Expires', path: 'expires_on', as: 'date', expires: true }],
  fields: [{ path: 'csr', label: 'Certificate signing request', type: 'area', placeholder: '-----BEGIN CERTIFICATE REQUEST-----', hint: 'Make it on your server, so the private key never leaves it' }, { path: 'hostnames', label: 'Hostnames', type: 'lines', placeholder: '*.example.com' }, { path: 'request_type', label: 'Key type', type: 'select', options: [['origin-rsa', 'RSA'], ['origin-ecc', 'ECC']], value: 'origin-rsa' }, { path: 'requested_validity', label: 'Valid for', type: 'select', options: [['90', '90 days'], ['365', '1 year'], ['1095', '3 years'], ['5475', '15 years']], value: '5475', to: Number as never }],
  create: { reveal: [['certificate', 'Certificate']] }, remove: { warning: 'Cloudflare no longer trusts it. If your server still uses it, visitors get an error.', typed: true, verb: 'Revoke' },
};
const customCertificates: Resource = {
  id: 'custom', title: 'Custom certificates', noun: 'certificate', about: 'Upload your own certificate. This needs a Business or Enterprise plan.', scope: Z, path: 'custom_certificates', perPage: 50, key: 'id', name: 'hosts.0', needs: 'SSL and Certificates',
  columns: [{ label: 'Covers', path: 'hosts', as: 'list' }, { label: 'Issued by', path: 'issuer' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Expires', path: 'expires_on', as: 'date', expires: true }],
  fields: [{ path: 'certificate', label: 'Certificate', type: 'area', placeholder: '-----BEGIN CERTIFICATE-----' }, { path: 'private_key', label: 'Private key', type: 'area', placeholder: '-----BEGIN PRIVATE KEY-----' }, { path: 'bundle_method', label: 'Certificate chain', type: 'select', options: [['ubiquitous', 'Works in most browsers (recommended)'], ['optimal', 'Shortest chain, for current browsers'], ['force', 'As uploaded']], value: 'ubiquitous' }],
  create: { label: 'Upload certificate' }, remove: { warning: 'Visitors get another certificate or an error.', typed: true },
};
const clientCertificates: Resource = {
  id: 'client', title: 'Client certificates', noun: 'certificate', about: 'Client certificates identify apps and devices that call your API.', scope: Z, path: 'client_certificates', perPage: 50, key: 'id', name: 'common_name', needs: 'SSL and Certificates',
  columns: [{ label: 'Name', path: 'common_name', sub: 'id' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Issued', path: 'issued_on', as: 'date' }, { label: 'Expires', path: 'expires_on', as: 'date', expires: true }],
  fields: [{ path: 'csr', label: 'Certificate signing request', type: 'area', placeholder: '-----BEGIN CERTIFICATE REQUEST-----' }, { path: 'validity_days', label: 'Valid for, in days', type: 'number', value: '3650' }],
  create: { reveal: [['certificate', 'Certificate']] }, remove: { warning: 'Apps that use this certificate are no longer recognized.', verb: 'Revoke' },
};

const userAgents: Resource = {
  id: 'user-agents', title: 'User agent rules', noun: 'rule', about: 'Block or challenge browsers and bots by their exact user agent.', scope: Z, path: 'firewall/ua_rules', perPage: 100, key: 'id', name: 'configuration.value', needs: 'Firewall Services',
  columns: [{ label: 'User agent', path: 'configuration.value', as: 'mono', sub: 'description' }, { label: 'Action', path: 'mode', as: 'badge' }],
  fields: [{ path: 'configuration.value', label: 'User agent' }, { path: 'mode', label: 'Action', type: 'select', options: CHALLENGES, value: 'managed_challenge' }, NOTE],
  create: { fixed: { configuration: { target: 'ua' }, paused: false } }, edit: { method: 'PUT', keep: ['configuration', 'description', 'mode', 'paused'], prepare: emptied('description') }, toggle: { path: 'paused', label: 'On', on: false, off: true }, remove: { warning: 'These clients are no longer matched.' },
};
const lockdowns: Resource = {
  id: 'lockdown', title: 'Zone lockdown', noun: 'lockdown', about: 'Only the listed IP addresses can open these URLs.', scope: Z, path: 'firewall/lockdowns', perPage: 100, key: 'id', name: 'urls.0', needs: 'Firewall Services',
  columns: [{ label: 'URLs', path: 'urls', as: 'list', sub: 'description' }, { label: 'Allowed', path: 'configurations.*.value', as: 'list' }, { label: 'Paused', path: 'paused', as: 'yesno' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [{ path: 'urls', label: 'URLs', type: 'lines', placeholder: 'example.com/admin*' }, { path: 'configurations', label: 'Allowed IP addresses', type: 'lines', to: ((v: string[]) => v.map((value) => ({ target: value.includes('/') ? 'ip_range' : 'ip', value }))) as never, back: ((v: Row[]) => v.map((c) => c.value).join('\n')) as never }, NOTE],
  // The update endpoint does not take the description or the paused state, so an edit would lose them.
  create: { fixed: { paused: false } }, remove: { warning: 'Anyone can open these URLs again.' },
};
const pageScripts: Resource = {
  id: 'scripts', title: 'Scripts on your pages', noun: 'script', about: 'Turn on Page Shield to see which scripts your visitors load.', scope: Z, path: 'page_shield/scripts', query: { prioritize_malicious: true }, perPage: 100, max: 500, key: 'id', name: 'url', needs: 'Page Shield',
  columns: [{ label: 'Script', path: 'url', as: 'mono' }, { label: 'Reported malicious', path: 'url_reported_malicious', as: 'yesno', alarm: 'Malicious' }, { label: 'First seen', path: 'first_seen_at', as: 'date' }, { label: 'Last seen', path: 'last_seen_at', as: 'date' }],
};

/** Added and changed in pages/balancing-balancer.tsx. */
const balancers: Resource = {
  id: 'balancers', title: 'Load balancers', noun: 'load balancer', about: 'A load balancer sends visitors of one hostname to healthy servers. Its servers stand in pools, which all domains share.', scope: Z, path: 'load_balancers', perPage: 100, key: 'id', name: 'name', needs: 'Load Balancers', opens: true,
  columns: [{ label: 'Hostname', path: 'name', sub: 'description' }, { label: 'Pools', path: 'default_pools', as: 'count' }, { label: 'Steering', path: 'steering_policy', labels: { '': 'In order', off: 'In order', geo: 'By region', random: 'By weight', dynamic_latency: 'Fastest', proximity: 'Nearest', least_outstanding_requests: 'Fewest open requests', least_connections: 'Fewest connections' } }],
  edit: { method: 'PATCH' }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Visitors get the DNS record of this hostname instead. Without one, the hostname stops answering.' },
};
/** Added and changed in pages/health-check.tsx. */
const healthchecks: Resource = {
  id: 'health', title: 'Health checks', noun: 'health check', about: 'Cloudflare tests a server all the time and can tell you when it does not answer. This does not change where visitors go.', scope: Z, path: 'healthchecks', perPage: 100, key: 'id', name: 'name', needs: 'Health Checks', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'address' }, { label: 'Status', path: 'status', as: 'badge', labels: { unhealthy: 'Down', unknown: 'No result yet' } }, { label: 'Type', path: 'type' }, { label: 'Every', path: 'interval', as: 'seconds' }],
  // A check that somebody turned off is no bad news, but the badge of “suspended” is.
  tidy: (check) => { if (check.status === 'suspended') check.status = 'off'; },
  edit: { method: 'PATCH' }, toggle: { path: 'suspended', label: 'On', on: false, off: true },
};
/** Stops before Cloudflare refuses the limits. A room can have odd ones already, so they count only if one of them was changed. */
const roomLimits = (body: Row, { row }: { row?: Row }): Row => {
  const names = ['total_active_users', 'new_users_per_minute', 'session_duration'], [total, perMinute, session] = names.map((name) => String(body[name] ?? row?.[name] ?? 5));
  const problem = names.some((name) => name in body) && limitsProblem(total, perMinute, session);
  if (problem) throw new Error(problem);
  return body;
};
const waitingRooms: Resource = {
  id: 'waiting', title: 'Waiting rooms', noun: 'waiting room', about: 'A waiting room holds visitors back when too many arrive at once.', scope: Z, path: 'waiting_rooms', perPage: 100, key: 'id', name: 'name', needs: 'Waiting Rooms', opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Host', path: 'host', as: 'mono', sub: 'path' }, { label: 'Visitors at once', path: 'total_active_users', as: 'num' }, { label: 'New per minute', path: 'new_users_per_minute', as: 'num' }],
  fields: [{ ...NAME, hint: 'Letters, numbers, hyphens and underscores' }, NOTE, { path: 'host', label: 'Host', placeholder: 'shop.example.com' }, { path: 'path', label: 'Path', value: '/' }, { path: 'total_active_users', label: 'Visitors at once', type: 'number', value: '200' }, { path: 'new_users_per_minute', label: 'New visitors per minute', type: 'number', value: '200' }, { path: 'session_duration', label: 'Session length in minutes', type: 'number', value: '5' }],
  create: { prepare: roomLimits }, edit: { method: 'PATCH', prepare: roomLimits, confirm: (body, row) => (row && !row.suspended && limitsEffect(row as Room, body.total_active_users ?? row.total_active_users, body.new_users_per_minute ?? row.new_users_per_minute)) || undefined }, toggle: { path: 'suspended', label: 'On', on: false, off: true, warnOff: 'Everybody who waits is let in at once.' }, remove: { warning: 'Waiting visitors are let in at once.', typed: true },
};
const customHostnames: Resource = {
  id: 'hostnames', title: 'Custom hostnames', noun: 'hostname', about: "Serve your app on your customers' own domains.", scope: Z, path: 'custom_hostnames', perPage: 100, max: 5000, key: 'id', name: 'hostname', needs: 'SSL and Certificates', link: 'hostname', opens: true,
  columns: [{ label: 'Hostname', path: 'hostname' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Certificate', path: 'ssl.status', as: 'badge' }, { label: 'Proven by', path: 'ssl.method', as: 'word' }, { label: 'Added', path: 'created_at', as: 'date' }],
  fields: [{ path: 'hostname', label: 'Hostname', placeholder: 'app.customer.com', on: 'create' }, { path: 'ssl.method', label: 'Prove ownership by', type: 'select', options: [['http', 'HTTP file'], ['txt', 'DNS record'], ['email', 'Email']], value: 'http', on: 'create' }, { path: 'custom_origin_server', label: 'Send traffic to', placeholder: 'origin.example.com', optional: true, hint: 'Empty uses the fallback origin' }],
  create: { fixed: { ssl: { type: 'dv' } } }, edit: { method: 'PATCH' }, remove: { warning: 'The customer’s domain stops working.', typed: true },
};
const spectrum: Resource = {
  id: 'spectrum', title: 'Spectrum', noun: 'app', about: 'Spectrum protects services that are not websites, such as SSH or game servers.', scope: Z, path: 'spectrum/apps', perPage: 100, key: 'id', name: 'dns.name', needs: 'Zone Settings',
  columns: [{ label: 'Hostname', path: 'dns.name' }, { label: 'Port', path: 'protocol', as: 'mono' }, { label: 'Server', path: 'origin_direct', or: 'origin_dns.name', as: 'list' }],
  fields: [
    { path: 'dns.name', label: 'Hostname', placeholder: 'ssh.example.com' }, { path: 'protocol', label: 'Port', placeholder: 'tcp/22', hint: 'Such as tcp/22, udp/53, or a range like tcp/1000-1010.' },
    { path: 'origin_direct', label: 'Server', type: 'lines', placeholder: 'tcp://203.0.113.1:22', hint: 'One per line, with the protocol and the port.', when: (f) => !f['origin_dns.name'] },
    { path: 'origin_dns.name', label: 'Server', on: 'edit', when: (f) => !!f['origin_dns.name'] }, { path: 'origin_port', label: 'Port of the server', on: 'edit', when: (f) => !!f['origin_dns.name'] },
    { path: 'tls', label: 'Encryption', type: 'select', options: [['off', 'Pass everything through as it is'], ['flexible', 'Only between clients and Cloudflare'], ['full', 'Both ways, without checking the certificate'], ['strict', 'Both ways, with a valid certificate on the server']], value: 'off', hint: 'Only for TCP.' },
    { path: 'ip_firewall', label: 'Use the IP access rules of the domain', type: 'switch', hint: 'Blocks and allows addresses as set under Security.' },
    { path: 'proxy_protocol', label: 'Tell the server the address of the client', type: 'select', options: [['off', 'No'], ['v1', 'PROXY protocol, version 1'], ['v2', 'PROXY protocol, version 2'], ['simple', 'Simple Proxy Protocol, for UDP']], value: 'off', hint: 'The server has to understand it.' },
  ],
  create: { fixed: { dns: { type: 'CNAME' }, traffic_type: 'direct' } },
  edit: { method: 'PUT', keep: ['argo_smart_routing', 'dns', 'edge_alpn_protocols', 'edge_ips', 'ip_firewall', 'origin_direct', 'origin_dns', 'origin_port', 'origin_worker_id', 'protocol', 'proxy_protocol', 'tls', 'traffic_type', 'virtual_network_id'], prepare: spectrumBody, confirm: spectrumEffect },
  remove: { warning: 'The service is no longer reachable on this hostname.', typed: true },
};
const snippets: Resource = {
  id: 'snippets', title: 'Snippets', noun: 'snippet', about: 'Snippets are small pieces of code that run on matching requests.', scope: Z, path: 'snippets', perPage: 25, key: 'snippet_name', name: 'snippet_name', needs: 'Snippets',
  columns: [{ label: 'Name', path: 'snippet_name', as: 'mono' }, { label: 'Created', path: 'created_on', as: 'date' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  remove: { warning: 'Rules that run this snippet stop working.', typed: true },
};
const errorPages: Resource = {
  // The same permission as for the rules that show these pages.
  id: 'error-pages', title: 'Saved error pages', noun: 'saved page', about: 'Cloudflare copies a page from your site, and rules show it for errors. This needs a Pro plan or higher.', scope: Z, path: 'custom_pages/assets', perPage: 100, key: 'name', name: 'name', needs: 'Custom Errors',
  columns: [{ label: 'Name', path: 'name', sub: 'description', as: 'mono' }, { label: 'Copied from', path: 'url', as: 'mono' }, { label: 'Size', path: 'size_bytes', as: 'bytes' }, { label: 'Changed', path: 'last_updated', as: 'date' }],
  fields: [{ path: 'name', label: 'Name', placeholder: '500_error_template', hint: 'Letters, numbers and underscores', on: 'create' }, { path: 'description', label: 'Description' }, { path: 'url', label: 'Address of the page to copy', placeholder: 'https://example.com/errors/500.html', hint: 'Cloudflare copies the page once. After you change it, choose “Copy the page again” in the list.' }],
  create: {}, edit: { method: 'PUT', keep: ['description', 'url'] },
  actions: [{ label: 'Copy the page again', icon: 'refresh', method: 'PUT', path: '{name}', prepare: (_body, { row }) => ({ description: row!.description, url: row!.url }), done: 'Page copied again' }],
  remove: { warning: 'Rules that show this page need another one.', typed: true },
};

/** Tabs of the account sections, by section. */
export const SECTIONS: Record<string, Resource[]> = {
  queues: [queues], workflows: [workflows], 'durable-objects': [durableObjects], containers: [containers, registries], platforms: [platforms], 'worker-domains': [workerDomains], email: [suppressions],
  hyperdrive: [hyperdrive], secrets: [secretStores], pipelines: [pipelines, streams, sinks],
  'ai-gateway': [aiGateways, customProviders], mcp: [mcpPortals, mcpServers], vectorize: [vectorize], 'ai-search': [aiSearch],
  images: [images, variants], stream: [videos, liveInputs, watermarks], realtime: [calls, turnKeys, kitApps],
  access: [accessApps, accessPolicies, accessGroups, serviceTokens, accessCertificates, identity, accessUsers, signIns, accessTags, blockPages], 'email-security': emailLists, gateway: [gatewayRules, gatewayLists, locations, inspection], networks: [routes, hostnameRoutes, virtualNetworks, servers], devices: [devices, profiles, posture, connections, knownNetworks], 'device-tests': [deviceTests, testRules], dlp: [dlpProfiles, datasets],
  turnstile: [turnstile], firewall: [accessRules('account'), ruleLists], insights: [insights, abuseReports], brand, 'load-balancing': [pools, monitors],
  members: [members, groups], notifications: [alerts, webhooks, history], tokens: [tokens], billing: [subscriptions, bills, spending], registrar: [registrations, nameservers], network, 'web-analytics': [webAnalytics], logpush: [logpush],
};

/** Other lists that know the names behind the codes in a column: by page and product, then by path of the column. */
export const NAMES: Record<string, Record<string, Source>> = {
  'notifications/alerts': { alert_type: ALERTS },
};

export const ZONE = {
  ssl: [certificatePacks, originCertificates, customCertificates, clientCertificates, keyless],
  security: [accessRules('zone'), userAgents, lockdowns, pageScripts],
  balancing: [balancers, healthchecks, waitingRooms],
  hostnames: [customHostnames, spectrum, ...specialHostnames],
  logs: [zoneLogpush],
  snippets: [snippets, errorPages, cloudConnector],
  logins: [detections],
  transfers: [peers, acls, tsigs],
  apishield: [labels, schemas, tokenConfigs, tokenRules],
};
