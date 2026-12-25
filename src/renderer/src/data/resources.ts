import type { Field, Form, Resource, Row, Source, Write } from '../lib/resource.ts';
import { fromOrigins, fromRules, toOrigins, toRules } from '../lib/access.ts';
import { MEANING_MODELS } from '../lib/ai-search-forms.ts';
import { hasClient, loginBody } from '../lib/zerotrust.ts';
import { labels, schemas, tokenConfigs, tokenRules } from './api-shield.ts';
import { brand } from './brand.ts';
import { acls, detections, peers, tsigs } from './domain.ts';
import { suppressions } from './email.ts';
import { emailLists } from './email-security.ts';
import { abuseReports, inspection, knownNetworks, nameservers, servers } from './more.ts';
import { cloudConnector, keyless, network, specialHostnames } from './network.ts';
import { logpush, pipelines, sinks, spending, streams, zoneLogpush } from './pipelines.ts';
import { accessTags, APP_TAGS, appTags, blockPages } from './trust.ts';
import { connections, datasets, deviceTests, dlpProfiles, LOGIN_RISK, posture, samlFields, testRules } from './zerotrust.ts';
import { canPause, canStop, consumerBody, CONTAINER_HEALTH, DEPLOYED_WITH, isOver, messageBody, REGISTRIES, RUN_STATUS, runningIn, startBody, STARTED_BY } from '../lib/compute.ts';

const pick = (...values: string[]): [string, string][] => values.map((v) => [v, v.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())]);
const ZONES: Source = { path: '/zones', value: 'id', label: 'name', perPage: 50 };
const NAME: Field = { path: 'name', label: 'Name' };
const NOTE: Field = { path: 'description', label: 'Description', optional: true };
const COMMENT: Field = { path: 'comment', label: 'Comment', optional: true };
const SESSION: [string, string][] = [['30m', '30 minutes'], ['6h', '6 hours'], ['24h', '1 day'], ['168h', '1 week'], ['730h', '1 month']];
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
  id: 'domains', title: 'Worker domains', noun: 'domain', about: 'A custom domain sends all of its traffic to one Worker.', path: 'workers/domains', paging: 'none', key: 'id', name: 'hostname', needs: 'Workers Scripts', link: 'hostname',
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
  fields: [{ ...NAME, on: 'create' }, NOTE], create: {}, remove: { warning: 'The namespace and its search instances are deleted.', typed: true },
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

const PEOPLE = 'One per line: an email address, @example.com for a whole domain, an IP range, or everyone';
/** Who a rule is about, one per line. The words depend on what happens to these people. */
const who = (label: string, except: string, when?: Field['when'], hint = PEOPLE): Field[] => [
  { path: 'include', label, type: 'lines', hint, when, to: toRules as never, back: fromRules as never },
  { path: 'exclude', label: 'Except', type: 'lines', optional: true, hint: `Same format. ${except}`, when, to: toRules as never, back: fromRules as never },
];
const policyIds = (list?: Row[]): string[] => [...(list ?? [])].sort((a, b) => (a.precedence ?? 0) - (b.precedence ?? 0)).map((p) => p.id);
/** Puts a new address in the place of the old one. Other addresses, and paths that stay public, remain. */
function readdress(body: Row, row: Row): Row {
  const old = row.domain ?? '', now = body.domain ?? '';
  const { self_hosted_domains: hosts, destinations: places, ...rest } = body;
  if (now === old || !(places?.length || hosts?.length)) return body;
  if (!(places?.length ? places.some((d: Row) => d.uri === old) : hosts.includes(old))) throw new Error('This application protects several addresses. Change them in Cloudflare.');
  // Cloudflare ignores the older list when both are sent.
  return places?.length ? { ...rest, destinations: places.map((d: Row) => (d.uri === old ? { ...d, uri: now } : d)) } : { ...rest, self_hosted_domains: hosts.map((h: string) => (h === old ? now : h)) };
}
const accessApps: Resource = {
  id: 'apps', title: 'Applications', noun: 'application', about: 'Access asks people to sign in before they reach an application.', path: 'access/apps', perPage: 100, key: 'id', name: 'name', needs: 'Access: Apps and Policies',
  columns: [{ label: 'Name', path: 'name', sub: 'domain' }, { label: 'Type', path: 'type', as: 'word', labels: { saas: 'SaaS app', ssh: 'SSH', vnc: 'VNC', rdp: 'RDP', warp: 'Device enrolment', biso: 'Isolated browser', dash_sso: 'Cloudflare sign-in', mcp: 'MCP server', mcp_portal: 'MCP portal' } }, { label: 'Session', path: 'session_duration', as: 'span' }, { label: 'Policies', path: 'policies', as: 'count' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  fields: [
    NAME,
    { path: 'type', label: 'Type', type: 'select', options: [['self_hosted', 'Your own site or app'], ['bookmark', 'Link in the app launcher']], value: 'self_hosted', on: 'create' },
    { path: 'domain', label: 'Address', placeholder: 'admin.example.com', hint: 'May include a path, such as example.com/admin' },
    { path: 'session_duration', label: 'Ask to sign in again after', type: 'select', options: SESSION, value: '24h', when: (f) => f.type !== 'bookmark' },
    { path: 'policies', label: 'Policies', type: 'checks', ordered: true, optional: true, unlisted: 'This application has policies of its own. Change them in Cloudflare.', hint: 'Nobody gets in without a policy. They are checked in this order.', from: { path: 'access/policies', value: 'id', label: 'name', perPage: 100 }, when: (f) => f.type !== 'bookmark', to: ((ids: string[]) => ids.map((id, i) => ({ id, precedence: i + 1 }))) as never, back: ((list: Row[]) => (list.some((p) => p.reusable === false) ? null : policyIds(list))) as never },
    { path: 'app_launcher_visible', label: 'Show in the app launcher', type: 'switch', value: true },
    APP_TAGS,
  ],
  // The API may return these, and nobody needs to see them. "*" is for several ways to sign in.
  hide: ['password', 'token', 'client_secret'].flatMap((name) => [`scim_config.authentication.${name}`, `scim_config.authentication.*.${name}`]),
  create: { prepare: (body) => appTags(body) },
  edit: {
    method: 'PUT',
    // An update has to contain these secrets, and Cloudflare does not return them.
    when: (r) => !r.scim_config?.authentication, closed: { text: 'This application provisions users. Change it in Cloudflare.', url: 'https://one.dash.cloudflare.com/' },
    keep: ['allowed_idps', 'destinations', 'domain', 'name', 'oauth_configuration', 'self_hosted_domains', 'type', 'user_populations', 'allow_authenticate_via_warp', 'allow_iframe', 'app_launcher_visible', 'assertion_alg', 'auto_redirect_to_identity', 'cors_headers', 'custom_deny_message', 'custom_deny_url', 'custom_non_identity_deny_url', 'custom_pages', 'eager_redirect_cookie_setting', 'enable_binding_cookie', 'http_only_cookie_attribute', 'logo_url', 'mfa_config', 'options_preflight_bypass', 'path_cookie_attribute', 'read_service_tokens_from_header', 'same_site_cookie_attribute', 'scim_config', 'service_auth_401_redirect', 'session_duration', 'skip_interstitial', 'tags', 'use_clientless_isolation_app_launcher_url', 'policies', 'saas_app', 'target_criteria', 'app_launcher_logo_url', 'bg_color', 'footer_links', 'header_bg_color', 'landing_page_design', 'skip_app_launcher_login_page'],
    refs: ['policies'],
    // Cloudflare keeps the policies that a request does not mention. Only shared ones can be sent as references, so they are sent only if the user changed them.
    prepare: (body, { row }) => {
      const { policies, ...rest } = appTags(readdress(body, row!), row);
      const now = policyIds(policies);
      return JSON.stringify(now) === JSON.stringify(policyIds(row!.policies)) ? rest : { ...rest, policies: now.map((id, i) => ({ id, precedence: i + 1 })) };
    },
  },
  remove: { warning: (r) => r.type === 'bookmark' ? 'The link disappears from the app launcher. The site itself does not change.' : r.type === 'saas' ? 'People can no longer sign in to this app through Cloudflare.' : 'The address is no longer protected and anyone can open it.', typed: true },
};
const accessPolicies: Resource = {
  id: 'policies', title: 'Policies', noun: 'policy', about: 'A policy says who may open the applications that use it.', path: 'access/policies', perPage: 100, key: 'id', name: 'name', needs: 'Access: Apps and Policies',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Decision', path: 'decision', as: 'badge' }, { label: 'Applications', path: 'app_count', as: 'num' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  fields: [NAME, { path: 'decision', label: 'Decision', type: 'select', options: [['allow', 'Allow after sign-in'], ['deny', 'Block'], ['bypass', 'Allow without sign-in'], ['non_identity', 'Allow service tokens']], value: 'allow' },
    ...who('Who gets in', 'This policy does not let them in.', (f) => f.decision === 'allow' || f.decision === 'bypass'),
    ...who('Who is blocked', 'This policy does not block them.', (f) => f.decision === 'deny'),
    ...who('Who gets in', 'This policy does not let them in.', (f) => f.decision === 'non_identity', 'One per line: any service token, an IP range, or everyone. For one certain token, use “Edit as JSON”.'),
    { path: 'session_duration', label: 'Ask to sign in again after', type: 'select', options: [['', 'Same as the application'], ...SESSION], value: '', optional: true }],
  create: {},
  edit: { method: 'PUT', keep: ['decision', 'exclude', 'include', 'name', 'policy_resolution_account_id', 'require', 'approval_groups', 'approval_required', 'connection_rules', 'isolation_required', 'mfa_config', 'purpose_justification_prompt', 'purpose_justification_required', 'session_duration'], prepare: emptied('exclude') },
  remove: { warning: 'Applications that use this policy lose it.' },
};
const accessGroups: Resource = {
  id: 'groups', title: 'Groups', noun: 'group', about: 'A group is a set of people that several policies can share.', path: 'access/groups', perPage: 100, key: 'id', name: 'name', needs: 'Access: Organizations, Identity Providers, and Groups',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Created', path: 'created_at', as: 'date' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  fields: [NAME, ...who('Members', 'They are not in this group.')], create: {}, edit: { method: 'PUT', keep: ['exclude', 'include', 'name', 'require'], prepare: (body, { row }) => ({ ...emptied('exclude')(body, { row }), ...(Array.isArray(row?.is_default) && row.is_default.length ? { is_default: true } : {}) }) }, remove: { warning: 'Policies that refer to this group stop matching these people.', typed: true },
};
const serviceTokens: Resource = {
  id: 'service-tokens', title: 'Service tokens', noun: 'service token', about: 'Service tokens let scripts through Access without a person signing in.', path: 'access/service_tokens', perPage: 100, key: 'id', name: 'name', needs: 'Access: Service Tokens',
  columns: [{ label: 'Name', path: 'name', sub: 'client_id' }, { label: 'Expires', path: 'expires_at', as: 'date', expires: true }, { label: 'Last used', path: 'last_seen_at', as: 'date' }],
  fields: [NAME, { path: 'duration', label: 'Valid for', type: 'select', options: [['720h', '30 days'], ['2190h', '3 months'], ['8760h', '1 year'], ['43800h', '5 years'], ['forever', 'No expiry']], value: '8760h' }],
  create: { reveal: [['client_id', 'CF-Access-Client-Id'], ['client_secret', 'CF-Access-Client-Secret']] }, edit: { method: 'PUT', keep: ['duration', 'enabled', 'name', 'tags'] }, remove: { warning: 'Scripts that use this token are locked out at once.', typed: true, verb: 'Revoke' },
  actions: [{ label: 'Create a new secret', icon: 'restart', path: '{id}/rotate', confirm: 'The current secret stops working.', reveal: [['client_id', 'CF-Access-Client-Id'], ['client_secret', 'CF-Access-Client-Secret']] }],
};
const accessUsers: Resource = {
  id: 'users', title: 'Users', noun: 'user', about: 'People appear here after they sign in for the first time.', path: 'access/users', perPage: 100, key: 'id', name: 'email', needs: 'Access: Users', opens: true,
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

const GATEWAY_ACTIONS = { allow: 'Allow', block: 'Block', safesearch: 'Force safe search', ytrestricted: 'Restrict YouTube', override: 'Answer with another address', isolate: 'Isolate', noisolate: 'Do not isolate', noscan: 'Do not scan', off: 'Do not inspect', redirect: 'Redirect', quarantine: 'Quarantine', forward: 'Send to a Worker', l4_override: 'Send to another address', egress: 'Choose exit address', resolve: 'Choose resolver', scan: 'Scan', on: 'On' };
type GatewayAction = keyof typeof GATEWAY_ACTIONS;
/**
 * What Cloudflare documents for each kind of traffic. New policies are of the last three kinds, and start with an action that all of these have.
 * `kept` are actions that an existing policy may have, but that need more than this form to set up.
 */
const TRAFFIC: Record<string, { all: string; example: string; actions: GatewayAction[]; kept?: GatewayAction[]; settings?: [action: GatewayAction, field: Field][] }> = {
  egress: { all: 'traffic', example: 'net.dst.ip in {198.51.100.0/24}', actions: ['egress'] },
  dns_resolver: { all: 'DNS lookups', example: 'any(dns.domains[*] == "corp.example.com")', actions: ['resolve'] },
  dns: {
    all: 'DNS lookups', example: 'any(dns.domains[*] == "example.com")', actions: ['allow', 'block', 'safesearch', 'ytrestricted', 'override'],
    settings: [['override', { path: 'rule_settings.override_ips', label: 'Answer with', type: 'lines', placeholder: '203.0.113.10', hint: 'One IP address per line. To answer with a hostname, use “Edit as JSON”.' }]],
  },
  http: {
    all: 'web requests', example: 'any(http.request.domains[*] == "example.com")', actions: ['allow', 'block', 'isolate', 'noisolate', 'noscan', 'off', 'redirect', 'quarantine'], kept: ['forward', 'scan', 'on'],
    settings: [['redirect', { path: 'rule_settings.redirect.target_uri', label: 'Redirect to', placeholder: 'https://example.com/blocked' }], ['quarantine', { path: 'rule_settings.quarantine.file_types', label: 'Kinds of files', type: 'checks', options: ['exe', 'pdf', 'doc', 'docm', 'docx', 'rtf', 'ppt', 'pptx', 'xls', 'xlsm', 'xlsx', 'zip', 'rar'].map((v) => [v, v.toUpperCase()]) }]],
  },
  l4: {
    all: 'network connections', example: 'net.dst.ip in {10.0.0.0/8} and net.dst.port == 22', actions: ['allow', 'block', 'l4_override'],
    settings: [['l4_override', { path: 'rule_settings.l4override.ip', label: 'Send to IP address', placeholder: '10.0.0.10' }], ['l4_override', { path: 'rule_settings.l4override.port', label: 'Send to port', type: 'number' }]],
  },
};
const blocksAll = (r: Row): string | undefined => (r?.enabled && r.action === 'block' && ![r.traffic, r.identity, r.device_posture].some((c) => String(c ?? '').trim()) ? `This policy has no condition, so it blocks all ${TRAFFIC[r.filters?.[0]]?.all ?? 'traffic'} of every device.` : undefined);
const gatewayRules: Resource = {
  id: 'rules', title: 'Gateway policies', noun: 'policy', about: 'Gateway filters DNS, web and network traffic of your devices.', path: 'gateway/rules', paging: 'none', key: 'id', name: 'name', needs: 'Zero Trust',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Applies to', path: 'filters', as: 'list', labels: { dns: 'DNS', http: 'Web', l4: 'Network', egress: 'Exit address', dns_resolver: 'Resolver' } }, { label: 'Action', path: 'action', as: 'badge', labels: GATEWAY_ACTIONS }, { label: 'Condition', path: 'traffic', as: 'mono' }, { label: 'Order', path: 'precedence', as: 'num' }],
  fields: [
    NAME, NOTE,
    { path: 'filters', label: 'Applies to', type: 'select', options: [['dns', 'DNS lookups'], ['http', 'Web requests'], ['l4', 'Network connections']], value: 'dns', on: 'create', to: ((v: string) => [v]) as never, back: ((v: string[]) => (v.length === 1 ? v[0] : null)) as never },
    ...Object.entries(TRAFFIC).flatMap(([kind, { actions, kept = [], settings = [], example }]): Field[] => [
      ...(['create', 'edit'] as const).map((on): Field => ({ path: 'action', label: 'Action', type: 'select', on, options: [...actions, ...(on === 'edit' ? kept : [])].map((a) => [a, GATEWAY_ACTIONS[a]]), value: actions.includes('block') ? 'block' : undefined, when: (f) => f.filters === kind })),
      ...settings.map(([action, field]): Field => ({ ...field, when: (f) => f.filters === kind && f.action === action })),
      { path: 'traffic', label: 'Condition', type: 'area', placeholder: example, hint: 'Empty matches all traffic', optional: true, when: (f) => f.filters === kind },
    ]),
    { path: 'enabled', label: 'Turn on right away', type: 'switch', on: 'create' },
  ],
  create: {
    confirm: blocksAll,
    prepare: (body) => {
      // The kind of traffic may have been changed after the action was chosen.
      if (body.filters && !TRAFFIC[body.filters[0]].actions.includes(body.action)) throw new Error('This action does not exist for this kind of traffic. Choose another one.');
      return body;
    },
  },
  edit: {
    method: 'PUT', keep: ['action', 'description', 'device_posture', 'enabled', 'expiration', 'filters', 'identity', 'name', 'precedence', 'rule_settings', 'schedule', 'traffic'], prepare: emptied('description', 'traffic'), confirm: blocksAll,
    when: (r) => !r.read_only, closed: { text: 'Another account shares this policy with yours. It can only be changed there.' },
  },
  toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: (row, on) => (on ? blocksAll({ ...row, enabled: true }) : 'Traffic is no longer filtered by this policy.') }, remove: { warning: 'Traffic is no longer filtered by this policy.' },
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
  id: 'locations', title: 'DNS locations', noun: 'location', about: 'A location is an office or home whose DNS goes through Gateway.', path: 'gateway/locations', paging: 'none', key: 'id', name: 'name', needs: 'Zero Trust',
  columns: [{ label: 'Name', path: 'name' }, { label: 'DNS over HTTPS name', path: 'doh_subdomain', as: 'mono' }, { label: 'IPv6 resolver', path: 'ip', as: 'mono' }, { label: 'Default', path: 'client_default', as: 'yesno' }],
  fields: [NAME, { path: 'networks', label: 'Public networks', type: 'lines', optional: true, placeholder: '203.0.113.1/32', to: ((v: string[]) => v.map((network) => ({ network }))) as never, back: ((v: Row[]) => v.map((n) => n.network).join('\n')) as never }, { path: 'client_default', label: 'Default location', type: 'switch' }],
  create: {}, edit: { method: 'PUT', keep: ['client_default', 'dns64_enabled', 'dns_destination_ips_id', 'ecs_support', 'endpoints', 'max_ttl', 'name', 'networks'], prepare: emptied('networks') }, remove: { warning: 'DNS from this location is no longer filtered.', typed: true },
};
const VNET: Field = { path: 'virtual_network_id', label: 'Virtual network', type: 'select', optional: true, from: { path: 'teamnet/virtual_networks', value: 'id', label: 'name', perPage: 100, query: { is_deleted: false } } };
/** Mesh nodes lead to private networks too. */
const WAY: Field = { path: 'tunnel_id', label: 'Tunnel or Mesh node', type: 'select', from: { path: 'tunnels', value: 'id', label: 'name', perPage: 100, query: { is_deleted: false, tun_types: 'cfd_tunnel,warp_connector' } } };
const TUNNEL: Field = { path: 'tunnel_id', label: 'Tunnel', type: 'select', from: { path: 'cfd_tunnel', value: 'id', label: 'name', perPage: 100, query: { is_deleted: false } } };
const routes: Resource = {
  id: 'routes', title: 'Private routes', noun: 'route', about: 'A route makes a private network reachable through a tunnel or a Mesh node.', path: 'teamnet/routes', perPage: 100, query: { is_deleted: false }, key: 'id', name: 'network', needs: 'Cloudflare Tunnel',
  columns: [{ label: 'Network', path: 'network', as: 'mono' }, { label: 'Tunnel', path: 'tunnel_name' }, { label: 'Virtual network', path: 'virtual_network_name' }, { label: 'Comment', path: 'comment' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [{ path: 'network', label: 'Network', placeholder: '10.0.0.0/16' }, WAY, VNET, COMMENT],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Devices can no longer reach this network.' },
};
const hostnameRoutes: Resource = {
  id: 'hostname-routes', title: 'Hostname routes', noun: 'route', about: 'A hostname route opens a private app by its name through a tunnel.', path: 'zerotrust/routes/hostname', perPage: 100, query: { is_deleted: false }, key: 'id', name: 'hostname', needs: 'Cloudflare Tunnel',
  columns: [{ label: 'Hostname', path: 'hostname', as: 'mono', sub: 'comment' }, { label: 'Matches', path: 'match_type' }, { label: 'Tunnel', path: 'tunnel_name', or: 'tunnel_id' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [{ path: 'hostname', label: 'Hostname', placeholder: 'wiki.internal.example.com' }, { path: 'match_type', label: 'Matches', type: 'select', options: [['suffix', 'Hostname and its subdomains'], ['exact', 'Only this hostname']], value: 'suffix' }, TUNNEL, COMMENT],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Devices can no longer open this hostname through the tunnel.' },
};
const virtualNetworks: Resource = {
  id: 'virtual-networks', title: 'Virtual networks', noun: 'virtual network', about: 'Virtual networks keep private networks with the same IP ranges apart.', path: 'teamnet/virtual_networks', perPage: 100, query: { is_deleted: false }, key: 'id', name: 'name', needs: 'Cloudflare Tunnel',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Default', path: 'is_default_network', as: 'yesno' }, { label: 'Comment', path: 'comment' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [NAME, COMMENT, { path: 'is_default_network', label: 'Default network', type: 'switch' }],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Its routes must be deleted first.' },
};
const devices: Resource = {
  id: 'devices', title: 'Devices', noun: 'device', about: 'Devices appear here after someone enrols with the Cloudflare One client.', path: 'devices/physical-devices', paging: 'cursor', perPage: 100, key: 'id', name: 'name', needs: 'Zero Trust',
  columns: [{ label: 'Device', path: 'name', sub: 'last_seen_user.email' }, { label: 'System', path: 'device_type', sub: 'os_version', as: 'word', labels: { mac: 'macOS', macos: 'macOS', ios: 'iOS', chromeos: 'ChromeOS' } }, { label: 'Client', path: 'client_version', as: 'mono' }, { label: 'Active sign-ins', path: 'active_registrations', as: 'num' }, { label: 'Last seen', path: 'last_seen_at', as: 'date' }],
  remove: { warning: 'The device is signed out and has to enrol again.', verb: 'Remove' },
  actions: [{ label: 'Sign out', icon: 'signout', path: '{id}/revoke', confirm: 'Every sign-in on this device ends.', done: 'Device signed out' }],
};
const profiles: Resource = {
  id: 'profiles', title: 'Device profiles', noun: 'profile', about: 'A profile gives some devices other settings than the default profile.', path: 'devices/policy', listPath: 'devices/policies', paging: 'none', key: 'policy_id', name: 'name', needs: 'Zero Trust',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'For devices that match', path: 'match', as: 'mono' }, { label: 'Order', path: 'precedence', as: 'num' }],
  fields: [NAME, NOTE, { path: 'match', label: 'For devices that match', type: 'area', placeholder: 'identity.email == "anna@example.com"' }, { path: 'precedence', label: 'Order', type: 'number', value: '100', hint: 'The matching profile with the lowest number is used.' }],
  create: { note: 'The new profile starts with the default settings. Change them in Cloudflare.' }, edit: { method: 'PATCH' }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Its devices use the next profile that matches, or the default one.' }, remove: { warning: 'Its devices use the next profile that matches, or the default one.', typed: true },
};

/* ---------- Security ---------- */

const turnstile: Resource = {
  id: 'turnstile', title: 'Turnstile', noun: 'widget', about: 'Turnstile checks that visitors are human, without a puzzle.', path: 'challenges/widgets', perPage: 100, key: 'sitekey', name: 'name', needs: 'Turnstile Sites',
  columns: [{ label: 'Name', path: 'name', sub: 'sitekey' }, { label: 'Mode', path: 'mode' }, { label: 'Hostnames', path: 'domains', as: 'list' }, { label: 'Created', path: 'created_on', as: 'date' }],
  fields: [NAME, { path: 'domains', label: 'Hostnames', type: 'lines', placeholder: 'example.com', hint: 'One per line. Subdomains are included.' }, { path: 'mode', label: 'Mode', type: 'select', options: [['managed', 'Managed: Cloudflare decides'], ['non-interactive', 'Non-interactive'], ['invisible', 'Invisible']], value: 'managed' }],
  create: { reveal: [['sitekey', 'Site key'], ['secret', 'Secret key']] }, edit: { method: 'PUT', keep: ['bot_fight_mode', 'clearance_level', 'domains', 'ephemeral_id', 'mode', 'name', 'offlabel'] }, remove: { warning: 'Forms that use this widget stop working.', typed: true },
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
  id: 'lists', title: 'Lists', noun: 'list', about: 'Lists hold IPs, hostnames, networks or redirects for use in rules.', path: 'rules/lists', paging: 'none', key: 'id', name: 'name', needs: 'Account Filter Lists',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Holds', path: 'kind' }, { label: 'Entries', path: 'num_items', as: 'num' }, { label: 'Used in', path: 'num_referencing_filters', as: 'num' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [{ ...NAME, on: 'create', hint: 'Lowercase letters, numbers and underscores' }, { path: 'kind', label: 'Holds', type: 'select', options: [['ip', 'IP addresses'], ['hostname', 'Hostnames'], ['asn', 'Networks (ASN)'], ['redirect', 'Redirects']], value: 'ip', on: 'create' }, NOTE],
  create: { note: 'A list does nothing until a rule uses it. For a list of redirects, the switch is below the lists.' }, edit: { method: 'PUT', keep: ['description'], prepare: emptied('description') }, remove: { warning: 'A list that rules still use cannot be deleted.', typed: true },
  child: (list) => ({
    id: 'items', title: 'Entries', noun: 'entry', about: 'Add entries for rules to match.', path: `rules/lists/${encodeURIComponent(list.id)}/items`, paging: 'cursor', perPage: 500, max: 5000, key: 'id', name: { ip: 'ip', hostname: 'hostname.url_hostname', asn: 'asn', redirect: 'redirect.source_url' }[list.kind as string] ?? 'id',
    columns: [
      ...(list.kind === 'redirect' ? [{ label: 'From', path: 'redirect.source_url', as: 'mono' as const }, { label: 'To', path: 'redirect.target_url', as: 'mono' as const }, { label: 'Code', path: 'redirect.status_code' }] : list.kind === 'hostname' ? [{ label: 'Hostname', path: 'hostname.url_hostname', as: 'mono' as const }] : list.kind === 'asn' ? [{ label: 'Network', path: 'asn' }] : [{ label: 'IP address', path: 'ip', as: 'mono' as const }]),
      { label: 'Comment', path: 'comment' }, { label: 'Added', path: 'created_on', as: 'date' },
    ],
    fields: [
      ...(list.kind === 'redirect'
        ? [{ path: 'redirect.source_url', label: 'From', placeholder: 'example.com/old' }, { path: 'redirect.target_url', label: 'To', placeholder: 'https://example.com/new' }, { path: 'redirect.status_code', label: 'Code', type: 'select' as const, options: [['301', '301 permanent'], ['302', '302 temporary'], ['307', '307 temporary'], ['308', '308 permanent']] as [string, string][], value: '301', to: Number as never }]
        : list.kind === 'hostname' ? [{ path: 'hostname.url_hostname', label: 'Hostname' }] : list.kind === 'asn' ? [{ path: 'asn', label: 'Network number', type: 'number' as const }] : [{ path: 'ip', label: 'IP address or range' }]),
      COMMENT,
    ],
    create: { prepare: (body) => [body] },
    remove: { path: `rules/lists/${encodeURIComponent(list.id)}/items`, prepare: (_b, { row }) => ({ items: [{ id: row!.id }] }), warning: 'Rules no longer match it.' },
  }),
};

const insights: Resource = {
  id: 'insights', title: 'Security insights', noun: 'insight', about: 'Cloudflare found no open problems in this account.', path: 'security-center/insights', at: 'issues', perPage: 100, max: 500, query: { dismissed: false }, key: 'id', name: 'subject', needs: 'Account Security Center Insights',
  columns: [{ label: 'Affects', path: 'subject' }, { label: 'Problem', path: 'issue_class', as: 'word' }, { label: 'Severity', path: 'severity', as: 'badge' }, { label: 'Since', path: 'since', as: 'date' }], link: 'resolve_link',
  actions: [{ label: 'Dismiss', icon: 'dismiss', method: 'PUT', path: '{id}/dismiss', fixed: { dismiss: true }, confirm: 'It is hidden from this list. The problem itself is not fixed.', done: 'Insight dismissed' }],
};

const pools: Resource = {
  id: 'pools', title: 'Pools', noun: 'pool', about: 'A pool is a group of servers that a load balancer can send traffic to.', path: 'load_balancers/pools', perPage: 100, key: 'id', name: 'name', needs: 'Load Balancing: Monitors and Pools',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Servers', path: 'origins', as: 'count' }, { label: 'Needed', path: 'minimum_origins', as: 'num' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [NAME, NOTE, { path: 'origins', label: 'Servers', type: 'lines', placeholder: 'primary 203.0.113.10', hint: 'One per line: an address, or a name and an address', to: toOrigins as never, back: fromOrigins as never }, { path: 'monitor', label: 'Health monitor', type: 'select', optional: true, from: { path: 'load_balancers/monitors', value: 'id', label: 'description', perPage: 100 } }, { path: 'minimum_origins', label: 'Healthy servers needed', type: 'number', value: '1' }, { path: 'notification_email', label: 'Email when health changes', optional: true }],
  create: {}, edit: { method: 'PATCH' }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Load balancers stop sending traffic to it.' }, remove: { warning: 'A pool that load balancers still use cannot be deleted.', typed: true },
};
const monitors: Resource = {
  id: 'monitors', title: 'Monitors', noun: 'monitor', about: 'A monitor checks regularly whether servers are healthy.', path: 'load_balancers/monitors', perPage: 100, key: 'id', name: 'description', needs: 'Load Balancing: Monitors and Pools',
  columns: [{ label: 'Description', path: 'description', or: 'id' }, { label: 'Type', path: 'type' }, { label: 'Path', path: 'path', as: 'mono' }, { label: 'Expects', path: 'expected_codes' }, { label: 'Every', path: 'interval', as: 'seconds' }],
  fields: [{ path: 'description', label: 'Description', optional: true }, { path: 'type', label: 'Type', type: 'select', options: [['https', 'HTTPS'], ['http', 'HTTP'], ['tcp', 'TCP'], ['icmp_ping', 'Ping']], value: 'https' }, { path: 'path', label: 'Path', value: '/', when: (f) => f.type === 'http' || f.type === 'https' }, { path: 'expected_codes', label: 'Expected status', value: '200', when: (f) => f.type === 'http' || f.type === 'https' }, { path: 'port', label: 'Port', type: 'number', optional: true }, { path: 'interval', label: 'Check every, in seconds', type: 'number', value: '60' }, { path: 'timeout', label: 'Give up after, in seconds', type: 'number', value: '5' }, { path: 'retries', label: 'Retries', type: 'number', value: '2' }],
  create: {}, edit: { method: 'PATCH' }, remove: { warning: 'Pools that use this monitor are no longer checked.', typed: true },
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
const WEBHOOKS: Source = { path: 'alerting/v3/destinations/webhooks', value: 'id', label: 'name' };
const alerts: Resource = {
  id: 'alerts', title: 'Notifications', noun: 'notification', about: 'Notifications tell you by email or webhook when something happens.', path: 'alerting/v3/policies', paging: 'none', key: 'id', name: 'name', needs: 'Notifications',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'About', path: 'alert_type', as: 'word' }, { label: 'Changed', path: 'modified', as: 'date' }],
  fields: [
    NAME, NOTE,
    { path: 'alert_type', label: 'Tell me about', type: 'select', from: ALERTS, on: 'create' },
    { path: 'mechanisms.email', label: 'Send email to', type: 'lines', optional: true, to: ((v: string[]) => v.map((id) => ({ id }))) as never, back: ((v: Row[]) => v.map((e) => e.id).join('\n')) as never },
    { path: 'mechanisms.webhooks', label: 'Send to webhooks', type: 'checks', optional: true, from: WEBHOOKS, to: ((v: string[]) => v.map((id) => ({ id }))) as never, back: ((v: Row[]) => v.map((w) => w.id)) as never },
    { path: 'filters', label: 'Filters as JSON', type: 'json', optional: true, hint: 'Some kinds need one, for example which pool or project to watch' },
  ],
  create: { fixed: { enabled: true, mechanisms: {} } }, edit: { method: 'PUT', keep: ['alert_interval', 'alert_type', 'description', 'enabled', 'filters', 'mechanisms', 'name'], prepare: emptied('description', 'filters') }, toggle: { path: 'enabled', label: 'On', on: true, off: false }, remove: { warning: 'You are no longer told about this.' },
};
const webhooks: Resource = {
  id: 'webhooks', title: 'Webhooks', noun: 'webhook', about: 'A webhook delivers notifications to Slack, Discord or your own service.', path: 'alerting/v3/destinations/webhooks', paging: 'none', key: 'id', name: 'name', needs: 'Notifications',
  // The address is not shown in the list, because with Slack and Discord it is all that is needed to post there.
  columns: [{ label: 'Name', path: 'name' }, { label: 'Type', path: 'type', as: 'word', labels: { generic: 'Other service', gchat: 'Google Chat' } }, { label: 'Last delivered', path: 'last_success', as: 'date' }, { label: 'Last failed', path: 'last_failure', as: 'date' }],
  fields: [NAME, { path: 'url', label: 'Address', placeholder: 'https://hooks.example.com/...' }, { path: 'secret', label: 'Secret', type: 'secret', optional: true }],
  // Cloudflare does not return the secret or secret headers, so an edit would silently drop them.
  create: {}, remove: { warning: 'Notifications that use this webhook no longer arrive there.', typed: true },
};
const history: Resource = {
  id: 'history', title: 'Sent notifications', noun: 'notification', about: 'Nothing was sent recently.', path: 'alerting/v3/history', perPage: 100, max: 300, key: 'id', name: 'name', needs: 'Notifications',
  columns: [{ label: 'Sent', path: 'sent', as: 'date' }, { label: 'Name', path: 'name', sub: 'description' }, { label: 'About', path: 'alert_type', as: 'word' }, { label: 'To', path: 'mechanism' }, { label: 'Sent by', path: 'mechanism_type', as: 'word', labels: { pagerduty: 'PagerDuty' } }],
};

const tokens: Resource = {
  id: 'tokens', title: 'API tokens', noun: 'token', about: 'Tokens owned by this account are listed here. Your personal tokens are only visible in Cloudflare.', path: 'tokens', perPage: 50, key: 'id', name: 'name', needs: 'Account API Tokens',
  columns: [{ label: 'Name', path: 'name', sub: 'id' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Last used', path: 'last_used_on', as: 'date' }, { label: 'Expires', path: 'expires_on', as: 'date', expires: true }, { label: 'Created', path: 'issued_on', as: 'date' }],
  remove: { warning: 'Everything that uses this token is locked out at once.', typed: true, verb: 'Revoke' },
};

const subscriptions: Resource = {
  id: 'subscriptions', title: 'Subscriptions', noun: 'subscription', about: 'This account has no paid subscriptions.', path: 'subscriptions', perPage: 50, key: 'id', name: 'rate_plan.public_name', needs: 'Billing',
  columns: [{ label: 'Plan', path: 'rate_plan.public_name', or: 'rate_plan.id', sub: 'zone.name' }, { label: 'State', path: 'state', as: 'badge', labels: { AwaitingPayment: 'Awaiting payment' } }, { label: 'Price', path: 'price', as: 'money' }, { label: 'Billed', path: 'frequency', as: 'word' }, { label: 'Renews', path: 'current_period_end', as: 'date' }],
};
const usage: Resource = {
  id: 'usage', title: 'Usage charges', noun: 'charge', about: 'No billable usage in this period.', path: 'billable-usage', paging: 'none', key: 'ChargeDescription', name: 'ChargeDescription', needs: 'Billing',
  columns: [{ label: 'Service', path: 'ServiceName', sub: 'ChargeDescription' }, { label: 'Used', path: 'ConsumedQuantity', as: 'num' }, { label: 'Unit', path: 'ConsumedUnit' }, { label: 'Cost', path: 'BilledCost', as: 'money' }, { label: 'Day', path: 'ChargePeriodStart', as: 'day' }],
};
const bills: Resource = {
  id: 'bills', title: 'Bills', noun: 'bill', about: 'Charges and payments of this account appear here.', path: 'billing/history', perPage: 50, max: 200, key: 'id', name: 'description', needs: 'Billing', link: 'hosted_invoice_url',
  columns: [{ label: 'Description', path: 'description', or: 'type', labels: { charge: 'Charge', refund: 'Refund' } }, { label: 'Date', path: 'occurred_at', as: 'day' }, { label: 'Type', path: 'type', as: 'word' }, { label: 'Amount', path: 'amount', as: 'money' }, { label: 'Status', path: 'status', as: 'badge' }],
};

const registrations: Resource = {
  id: 'registrar', title: 'Registered domains', noun: 'domain', about: 'Domains that you register with Cloudflare appear here.', path: 'registrar/registrations', paging: 'cursor', perPage: 50, key: 'domain_name', name: 'domain_name', needs: 'Registrar Domains',
  columns: [{ label: 'Domain', path: 'domain_name' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Expires', path: 'expires_at', as: 'date', expires: true }, { label: 'Renews itself', path: 'auto_renew', as: 'yesno' }, { label: 'Transfer lock', path: 'locked', as: 'yesno' }],
  // Not a switch, because one choice costs money and the other can lose the domain. Cloudflare may still be working when it answers.
  actions: [
    { label: 'Turn on automatic renewal', icon: 'refresh', method: 'PATCH', path: '{domain_name}', fixed: { auto_renew: true }, confirm: 'Cloudflare charges the default payment method of this account, up to 30 days before the domain expires.', done: 'Automatic renewal is being turned on', when: (r) => !r.auto_renew },
    { label: 'Turn off automatic renewal', icon: 'stop', method: 'PATCH', path: '{domain_name}', fixed: { auto_renew: false }, confirm: 'You lose the domain after it expires, unless you renew it in Cloudflare before then.', done: 'Automatic renewal is being turned off', when: (r) => !!r.auto_renew },
  ],
};

const webAnalytics: Resource = {
  id: 'web-analytics', title: 'Web Analytics sites', noun: 'site', about: 'Add a site to get the code that counts its visits without cookies.', path: 'rum/site_info', listPath: 'rum/site_info/list', perPage: 50, key: 'site_tag', name: 'ruleset.zone_name', needs: 'Account Settings',
  columns: [{ label: 'Site', path: 'ruleset.zone_name', or: 'rules.0.host', sub: 'site_tag' }, { label: 'Added automatically', path: 'auto_install', as: 'yesno' }, { label: 'Created', path: 'created', as: 'date' }],
  fields: [{ path: 'host', label: 'Hostname', placeholder: 'www.example.com' }],
  create: { reveal: [['snippet', 'Add this to every page']] }, remove: { warning: 'Visits are no longer counted.', typed: true },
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

const POOLS: Source = { path: 'load_balancers/pools', value: 'id', label: 'name', perPage: 100 };
const balancers: Resource = {
  id: 'balancers', title: 'Load balancers', noun: 'load balancer', about: 'A load balancer shares traffic between pools of servers. Create a pool under Security first.', scope: Z, path: 'load_balancers', perPage: 100, key: 'id', name: 'name', needs: 'Load Balancers',
  columns: [{ label: 'Hostname', path: 'name', sub: 'description' }, { label: 'Pools', path: 'default_pools', as: 'count' }, { label: 'Steering', path: 'steering_policy' }, { label: 'Proxied', path: 'proxied', as: 'yesno' }],
  fields: [{ path: 'name', label: 'Hostname', placeholder: 'www.example.com' }, NOTE, { path: 'default_pools', label: 'Pools, in order of preference', type: 'checks', ordered: true, hint: 'With steering “In order”, traffic goes to the first healthy pool.', from: POOLS }, { path: 'fallback_pool', label: 'When all pools are down, use', type: 'select', from: POOLS }, { path: 'steering_policy', label: 'Steering', type: 'select', options: [['off', 'In order'], ['geo', 'By region'], ['random', 'Random'], ['dynamic_latency', 'Fastest'], ['proximity', 'Nearest'], ['least_outstanding_requests', 'Fewest open requests'], ['least_connections', 'Fewest connections']], value: 'off' }, { path: 'session_affinity', label: 'Keep visitors on one server', type: 'select', options: [['none', 'No'], ['cookie', 'By cookie'], ['ip_cookie', 'By cookie and IP address']], value: 'none' }, { path: 'proxied', label: 'Proxy through Cloudflare', type: 'switch', value: true }],
  create: {}, edit: { method: 'PATCH' }, toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Visitors get the DNS record of this hostname instead. Without one, the hostname stops answering.' }, remove: { warning: 'The hostname stops resolving unless a DNS record exists.', typed: true },
};
const healthchecks: Resource = {
  id: 'health', title: 'Health checks', noun: 'health check', about: 'Cloudflare tests your server regularly and can tell you when it fails.', scope: Z, path: 'healthchecks', perPage: 100, key: 'id', name: 'name', needs: 'Health Checks',
  columns: [{ label: 'Name', path: 'name', sub: 'address' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Type', path: 'type' }, { label: 'Every', path: 'interval', as: 'seconds' }, { label: 'Problem', path: 'failure_reason' }],
  fields: [NAME, { path: 'address', label: 'Server', placeholder: 'origin.example.com' }, { path: 'type', label: 'Type', type: 'select', options: [['HTTPS', 'HTTPS'], ['HTTP', 'HTTP'], ['TCP', 'TCP']], value: 'HTTPS' }, { path: 'http_config.path', label: 'Path', value: '/', when: (f) => f.type !== 'TCP' }, { path: 'interval', label: 'Check every, in seconds', type: 'number', value: '60' }],
  create: {}, edit: { method: 'PATCH' }, toggle: { path: 'suspended', label: 'On', on: false, off: true }, remove: { warning: 'The server is no longer tested.' },
};
const waitingRooms: Resource = {
  id: 'waiting', title: 'Waiting rooms', noun: 'waiting room', about: 'A waiting room holds visitors back when too many arrive at once.', scope: Z, path: 'waiting_rooms', perPage: 100, key: 'id', name: 'name', needs: 'Waiting Rooms',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Host', path: 'host', as: 'mono', sub: 'path' }, { label: 'Visitors at once', path: 'total_active_users', as: 'num' }, { label: 'New per minute', path: 'new_users_per_minute', as: 'num' }],
  fields: [{ ...NAME, hint: 'Letters, numbers, hyphens and underscores' }, NOTE, { path: 'host', label: 'Host', placeholder: 'shop.example.com' }, { path: 'path', label: 'Path', value: '/' }, { path: 'total_active_users', label: 'Visitors at once', type: 'number', value: '200' }, { path: 'new_users_per_minute', label: 'New visitors per minute', type: 'number', value: '200' }, { path: 'session_duration', label: 'Session length in minutes', type: 'number', value: '5' }],
  create: {}, edit: { method: 'PATCH' }, toggle: { path: 'suspended', label: 'On', on: false, off: true, warnOff: 'Everybody who waits is let in at once.' }, remove: { warning: 'Waiting visitors are let in at once.', typed: true },
};
const customHostnames: Resource = {
  id: 'hostnames', title: 'Custom hostnames', noun: 'hostname', about: "Serve your app on your customers' own domains.", scope: Z, path: 'custom_hostnames', perPage: 100, max: 1000, key: 'id', name: 'hostname', needs: 'SSL and Certificates', link: 'hostname',
  columns: [{ label: 'Hostname', path: 'hostname' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Certificate', path: 'ssl.status', as: 'badge' }, { label: 'Proven by', path: 'ssl.method', as: 'word' }, { label: 'Added', path: 'created_at', as: 'date' }],
  fields: [{ path: 'hostname', label: 'Hostname', placeholder: 'app.customer.com', on: 'create' }, { path: 'ssl.method', label: 'Prove ownership by', type: 'select', options: [['http', 'HTTP file'], ['txt', 'DNS record'], ['email', 'Email']], value: 'http', on: 'create' }, { path: 'custom_origin_server', label: 'Send traffic to', placeholder: 'origin.example.com', optional: true, hint: 'Empty uses the fallback origin' }],
  create: { fixed: { ssl: { type: 'dv' } } }, edit: { method: 'PATCH' }, remove: { warning: 'The customer’s domain stops working.', typed: true },
};
const spectrum: Resource = {
  id: 'spectrum', title: 'Spectrum', noun: 'app', about: 'Spectrum protects services that are not websites, such as SSH or game servers.', scope: Z, path: 'spectrum/apps', perPage: 100, key: 'id', name: 'dns.name', needs: 'Zone Settings',
  columns: [{ label: 'Hostname', path: 'dns.name' }, { label: 'Port', path: 'protocol', as: 'mono' }, { label: 'Server', path: 'origin_direct', as: 'list' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [{ path: 'dns.name', label: 'Hostname', placeholder: 'ssh.example.com' }, { path: 'protocol', label: 'Port', placeholder: 'tcp/22' }, { path: 'origin_direct', label: 'Server', type: 'lines', placeholder: 'tcp://203.0.113.1:22' }],
  create: { fixed: { dns: { type: 'CNAME' } } }, remove: { warning: 'The service is no longer reachable on this hostname.', typed: true },
};
const snippets: Resource = {
  id: 'snippets', title: 'Snippets', noun: 'snippet', about: 'Snippets are small pieces of code that run on matching requests.', scope: Z, path: 'snippets', perPage: 25, key: 'snippet_name', name: 'snippet_name', needs: 'Snippets',
  columns: [{ label: 'Name', path: 'snippet_name', as: 'mono' }, { label: 'Created', path: 'created_on', as: 'date' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  remove: { warning: 'Rules that run this snippet stop working.', typed: true },
};
const errorPages: Resource = {
  // The same permission as for the rules that show these pages.
  id: 'error-pages', title: 'Error page assets', noun: 'asset', about: 'Cloudflare copies a page from your site, and rules show it for errors. This needs a Pro plan or higher.', scope: Z, path: 'custom_pages/assets', perPage: 100, key: 'name', name: 'name', needs: 'Custom Errors',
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
  'ai-gateway': [aiGateways, customProviders], vectorize: [vectorize], 'ai-search': [aiSearch],
  images: [images, variants], stream: [videos, liveInputs, watermarks], realtime: [calls, turnKeys, kitApps],
  access: [accessApps, accessPolicies, accessGroups, serviceTokens, identity, accessUsers, signIns, accessTags, blockPages], 'email-security': emailLists, gateway: [gatewayRules, gatewayLists, locations, inspection], networks: [routes, hostnameRoutes, virtualNetworks, servers], devices: [devices, posture, connections, profiles, knownNetworks], 'device-tests': [deviceTests, testRules], dlp: [dlpProfiles, datasets],
  turnstile: [turnstile], firewall: [accessRules('account'), ruleLists], insights: [insights, abuseReports], brand, 'load-balancing': [pools, monitors],
  members: [members, groups], notifications: [alerts, webhooks, history], tokens: [tokens], billing: [subscriptions, usage, bills, spending], registrar: [registrations, nameservers], network, 'web-analytics': [webAnalytics], logpush: [logpush],
};

/** Other lists that know the names behind the codes in a column: by page and product, then by path of the column. */
export const NAMES: Record<string, Record<string, Source>> = {
  'notifications/alerts': { alert_type: ALERTS },
  'notifications/history': { alert_type: ALERTS, mechanism: WEBHOOKS },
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
