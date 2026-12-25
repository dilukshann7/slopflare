import { hostsOf, sourceWords } from '../lib/api-shield.ts';
import type { Resource, Row } from '../lib/resource.ts';

/** The API names it so. In the form for tokens it is "API Gateway". */
export const NEEDS = 'Domain API Gateway';
const Z = { scope: 'zone', needs: NEEDS, perPage: 50 } as const;

export const labels: Resource = {
  id: 'labels', title: 'Endpoint labels', noun: 'label', ...Z, path: 'api_gateway/labels', query: { with_mapped_resource_counts: true }, key: 'name', name: 'name',
  about: 'Labels sort your endpoints, for example by team or version. Cloudflare adds some of its own to endpoints with a risk.',
  columns: [
    { label: 'Name', path: 'name', sub: 'description' },
    { label: 'Made by', path: 'source', labels: { user: 'You', managed: 'Cloudflare' } },
    { label: 'Endpoints', path: 'mapped_resources.operations', as: 'num' },
    { label: 'Changed', path: 'last_updated', as: 'date' },
  ],
  fields: [
    { path: 'name', label: 'Name', on: 'create', placeholder: 'payments' },
    { path: 'description', label: 'Description', optional: true, placeholder: 'Everything that the payment team looks after' },
  ],
  // Cloudflare takes a list of new labels.
  create: { path: 'api_gateway/labels/user', prepare: (body) => [body] },
  edit: { method: 'PATCH', path: 'api_gateway/labels/user/{name}', when: (row) => row.source === 'user', closed: { text: 'Cloudflare made this label, so it cannot be changed. You can still add it to endpoints and take it off.' } },
  remove: { path: 'api_gateway/labels/user/{name}', when: (row) => row.source === 'user', warning: 'It is taken off every endpoint. The endpoints stay.' },
};

const checked = (_row: Row, on: boolean) => (on
  ? 'Requests to its saved endpoints are compared with it from now on. Where the action is Block, Cloudflare refuses requests that do not fit. If another schema in use describes the same endpoint, this one takes its place there.'
  : 'Requests to its endpoints are no longer compared with it, so requests that do not fit reach your server.');

export const schemas: Resource = {
  id: 'schemas', title: 'Uploaded schemas', noun: 'schema', ...Z, path: 'schema_validation/schemas', query: { omit_source: true }, hide: ['source'], key: 'schema_id', name: 'name', opens: true,
  about: 'An OpenAPI document describes what requests to your API look like. Cloudflare compares requests to your saved endpoints with it.',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Uploaded', path: 'created_at', as: 'date' }],
  toggle: { path: 'validation_enabled', label: 'In use', on: true, off: false, warnOff: checked },
  edit: { method: 'PATCH' },
  remove: { warning: 'Requests to its endpoints are no longer compared with it. The endpoints stay saved. Cloudflare keeps no copy, so save the file first if you may need it again.' },
};

export const tokenConfigs: Resource = {
  id: 'token-configs', title: 'Token configurations', noun: 'configuration', ...Z, path: 'token_validation/config', key: 'id', name: 'title', opens: true,
  about: 'A configuration says where Cloudflare finds the JSON Web Tokens of your API, and with which keys it checks them.',
  columns: [
    { label: 'Name', path: 'title', note: (row) => (row.token_sources as string[] | undefined)?.map(sourceWords).join(', ') },
    { label: 'Keys', path: 'credentials.keys', as: 'count' },
    { label: 'Algorithms', path: 'credentials.keys.*.alg', as: 'list' },
    { label: 'Changed', path: 'last_updated', as: 'date' },
  ],
  remove: { warning: 'Cloudflare no longer checks tokens with it.' },
};

export const tokenRules: Resource = {
  id: 'token-rules', title: 'Token rules', noun: 'rule', ...Z, path: 'token_validation/rules', key: 'id', name: 'title', opens: true,
  about: 'A rule logs or blocks requests to your saved endpoints that come without a valid token.',
  columns: [
    { label: 'Name', path: 'title', note: (row) => hostsOf(row.selector).join(', ') },
    { label: 'Action', path: 'action', as: 'badge', labels: { log: 'Log', block: 'Block' } },
    { label: 'Changed', path: 'last_updated', as: 'date' },
  ],
  toggle: {
    path: 'enabled', label: 'On', on: true, off: false,
    warnOff: (row, on) => (!on ? 'Requests to its endpoints are no longer checked, so requests without a valid token reach your server.' : row.action === 'block' ? 'Cloudflare refuses requests to its endpoints that have no valid token. Apps that send none, or an old one, stop working.' : undefined),
  },
  edit: { method: 'PATCH' },
  remove: { warning: 'Requests to its endpoints are no longer checked for a valid token.' },
};
