import { DATASET_NAMES } from '../lib/logpush.ts';
import { SINK_TYPES, STATUS } from '../lib/pipelines.ts';
import type { Resource } from '../lib/resource.ts';

export const pipelines: Resource = {
  id: 'pipelines', title: 'Pipelines', noun: 'pipeline', about: 'A pipeline reads events from a stream and writes them to R2. Add a stream and a sink first, and then connect them here.', path: 'pipelines/v1/pipelines', perPage: 50, key: 'id', name: 'name', needs: 'Pipelines', opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Status', path: 'status', as: 'badge', labels: STATUS }, { label: 'SQL', path: 'sql', as: 'mono' }, { label: 'Created', path: 'created_at', as: 'date' }],
  remove: { warning: 'New events are no longer written to its sinks. Its streams and sinks stay, and so does everything that was already written.', typed: true },
};
export const streams: Resource = {
  id: 'streams', title: 'Streams', noun: 'stream', about: 'A stream receives events from your apps, your servers and your Workers. A pipeline reads them from there.', path: 'pipelines/v1/streams', perPage: 50, key: 'id', name: 'name', needs: 'Pipelines', opens: true,
  columns: [
    { label: 'Name', path: 'name' },
    { label: 'Takes events over HTTP', path: 'http.enabled', as: 'yesno', note: (r) => (r.http?.enabled ? (r.http.authentication ? 'Only with a token' : 'Without a token') : undefined) },
    { label: 'Address', path: 'endpoint', as: 'mono' }, { label: 'Created', path: 'created_at', as: 'date' },
  ],
  remove: { warning: 'Every pipeline that reads from this stream is deleted too, and events that were not written yet are lost. Apps that still send events get an error.', typed: true },
};
export const sinks: Resource = {
  id: 'sinks', title: 'Sinks', noun: 'sink', about: 'A sink is the bucket or the table that a pipeline writes to.', path: 'pipelines/v1/sinks', perPage: 50, key: 'id', name: 'name', needs: 'Pipelines', opens: true,
  // Cloudflare says that it never returns these. If it ever does, they are dropped at once.
  hide: ['config.credentials', 'config.token'],
  columns: [{ label: 'Name', path: 'name' }, { label: 'Writes', path: 'type', labels: SINK_TYPES }, { label: 'Bucket', path: 'config.bucket' }, { label: 'Folder or table', path: 'config.path', or: 'config.table_name', as: 'mono' }, { label: 'Created', path: 'created_at', as: 'date' }],
  remove: { warning: 'Pipelines that write to this sink stop writing there. The files and tables that were already written stay.', typed: true },
};

export const logpush: Resource = {
  id: 'logpush', title: 'Logpush jobs', noun: 'job', about: 'Logpush sends logs to your own storage, a few minutes after they are written.', path: 'logpush/jobs', paging: 'none', key: 'id', name: 'name', needs: 'Logs', opens: true,
  columns: [{ label: 'Name', path: 'name', or: 'dataset', labels: DATASET_NAMES }, { label: 'Logs', path: 'dataset', labels: DATASET_NAMES }, { label: 'Destination', path: 'destination_name', as: 'mono' }, { label: 'Last sent', path: 'last_complete', as: 'date' }, { label: 'Last error', path: 'last_error', as: 'date', note: (r) => r.error_message ?? undefined }],
  hide: ['destination_conf'], // It can contain the key of the storage.
  toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'Logs that are written while the job is off are never sent, also not later.' }, edit: { method: 'PUT' },
  remove: { warning: 'New logs are no longer sent there. Logs that were already sent stay.', typed: true },
};
export const zoneLogpush: Resource = { ...logpush, scope: 'zone', about: 'Logpush sends the logs of this domain to your own storage, a few minutes after they are written.' };

/** Shown by pages/spending.tsx, because every change has to name the version that it is based on. */
export const spending: Resource = {
  id: 'spending', title: 'Spending limits', noun: 'spending limit', about: 'A limit stops a product when it costs more than you want.', path: 'billing/spend-policies', paging: 'none', key: 'id', name: 'name', needs: 'Billing', opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Product', path: 'product_id' }],
};
