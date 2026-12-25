import type { Field, Form, Resource, Row } from '../lib/resource.ts';
import { certificates, CHECKS, connectionBody, fullInterval, matchesQuestion, postureBody, profileBody, SERVICES, SYSTEMS, TEST_INTERVALS, testBody } from '../lib/zerotrust.ts';

const NEEDS = 'Zero Trust';
const NAME: Field = { path: 'name', label: 'Name' };
const NOTE: Field = { path: 'description', label: 'Description', optional: true };
const TIMES: [string, string][] = [['5m', '5 minutes'], ['10m', '10 minutes'], ['30m', '30 minutes'], ['1h', '1 hour'], ['6h', '6 hours'], ['24h', '1 day']];
/** Cloudflare may leave alone what a request does not mention, so an emptied description is sent as an empty text. */
const emptyNote = (body: Row, row?: Row) => (body.description === undefined && row?.description ? { ...body, description: '' } : body);

/* ---------- Posture checks ---------- */

/** The system of the check: chosen for a new one, and a part of an existing one. */
const system = (f: Form) => f['input.operating_system'] || f.match;
const is = (...types: string[]) => (f: Form) => types.includes(String(f.type));
const on = (type: string, ...systems: string[]) => (f: Form) => f.type === type && systems.includes(String(system(f)));
const connection = { path: 'devices/posture/integration', value: 'id', label: 'name', hide: ['config'] };
const OPERATORS: [string, string][] = [['>=', 'At least'], ['>', 'Newer than'], ['==', 'Exactly'], ['<=', 'At most'], ['<', 'Older than']];
const SCORES: [string, string][] = [['>=', 'At least'], ['>', 'More than'], ['==', 'Exactly'], ['<=', 'At most'], ['<', 'Less than']];
const COMPLIANT: [string, string][] = [['compliant', 'Compliant'], ['noncompliant', 'Not compliant'], ['unknown', 'Unknown']];

const checkFields: Field[] = [
  { path: 'type', label: 'Check', type: 'select', on: 'create', options: Object.entries(CHECKS).map(([id, c]) => [id, c.label]), value: 'firewall' },
  { ...NAME, placeholder: 'Firewall on Windows' },
  ...Object.entries(CHECKS).filter(([, c]) => (c.systems?.length ?? 0) > 1).map(([type, c]): Field => ({
    path: 'match', label: 'On', type: 'select', on: 'create', when: is(type), options: c.systems!.map((s) => [s, SYSTEMS[s]]),
    to: ((platform: string) => [{ platform }]) as never, back: ((list: Row[]) => (list.length === 1 ? list[0].platform : '')) as never,
  })),
  // Never shown. The fields below need to know the system of an existing check.
  { path: 'input.operating_system', label: 'System', when: () => false },

  { path: 'input.checkDisks', label: 'Disks', type: 'lines', optional: true, when: is('disk_encryption'), placeholder: 'C', hint: 'One volume name per line, such as C. Leave empty to require it for every disk.' },
  { path: 'input.operator', label: 'The version is', type: 'select', options: OPERATORS, value: '>=', when: is('os_version') },
  { path: 'input.version', label: 'Version', placeholder: '10.0.26100', when: is('os_version'), hint: 'Three numbers with dots, such as 10.0.26100 for Windows or 15.6.0 for macOS.' },
  { path: 'input.os_version_extra', label: 'Update build', optional: true, placeholder: '3803', when: on('os_version', 'windows'), hint: 'The fourth part of the full version of Windows.' },
  { path: 'input.os_version_extra', label: 'Security response', optional: true, placeholder: '(a)', when: on('os_version', 'mac', 'ios') },
  { path: 'input.os_distro_name', label: 'Distribution', optional: true, placeholder: 'ubuntu', when: on('os_version', 'linux'), hint: 'As in ID in /etc/os-release. It has to be the same.' },
  { path: 'input.os_distro_revision', label: 'Version of the distribution', optional: true, placeholder: '24.04', when: on('os_version', 'linux') },
  { path: 'input.path', label: 'Path of the program', placeholder: 'C:\\Program Files\\Example\\agent.exe', when: is('application'), hint: 'The program itself. On macOS that is a file inside the .app folder.' },
  { path: 'input.path', label: 'Path of the file', placeholder: 'C:\\ProgramData\\Example\\managed.txt', when: is('file') },
  { path: 'input.thumbprint', label: 'Thumbprint of the signing certificate', optional: true, when: is('application', 'file'), hint: 'Then another program with the same path does not pass. First try the check without it.' },
  { path: 'input.sha256', label: 'SHA-256 of the file', optional: true, when: is('application', 'file'), hint: 'Changes with every update of the program.' },
  { path: 'input.update_window_days', label: 'Updated within, in days', type: 'number', optional: true, placeholder: '7', when: is('antivirus') },
  { path: 'input.domain', label: 'Domain', placeholder: 'corp.example.com', when: is('domain_joined'), hint: 'Capital letters count.' },
  { path: 'input.id', label: 'List of serial numbers', type: 'select', from: { path: 'gateway/lists', value: 'id', label: 'name', query: { type: 'SERIAL' } }, when: is('serial_number'), hint: 'Lists are made under Gateway.' },
  { path: 'input.id', label: 'List of device IDs', type: 'select', from: { path: 'gateway/lists', value: 'id', label: 'name', query: { type: 'DEVICE' } }, when: is('unique_client_id'), hint: 'These lists are made in Cloudflare.' },

  { path: 'input.connection_id', label: 'Connection', type: 'select', from: connection, when: is('workspace_one', 'intune', 'kolide', 'custom_s2s'), hint: 'Connections to other services have their own list next to the posture checks.' },
  { path: 'input.compliance_status', label: 'Passes when the device is', type: 'select', options: COMPLIANT, value: 'compliant', when: is('workspace_one') },
  { path: 'input.compliance_status', label: 'Passes when the device is', type: 'select', options: [...COMPLIANT, ['ingraceperiod', 'In its grace period'], ['notapplicable', 'Not applicable'], ['configmanager', 'Managed by Configuration Manager'], ['conflict', 'In conflict'], ['error', 'In error']], value: 'compliant', when: is('intune') },
  { path: 'input.auth_state', label: 'Passes in these states', type: 'checks', options: [['Good', 'Good'], ['Notified', 'Notified'], ['Will Block', 'Will be blocked'], ['Blocked', 'Blocked']], value: ['Good'], when: is('kolide') },
  { path: 'input.operator', label: 'The score is', type: 'select', options: SCORES, value: '>=', when: is('custom_s2s') },
  { path: 'input.score', label: 'Score', type: 'number', placeholder: '80', when: is('custom_s2s'), hint: 'From 0 to 100.' },

  { path: 'schedule', label: 'Runs every', type: 'select', options: [['1m', '1 minute'], ...TIMES], value: '5m', optional: true, when: (f) => !CHECKS[String(f.type)]?.service && !is('gateway', 'warp')(f) },
  { path: 'expiration', label: 'A result counts for', type: 'select', options: [['', 'Until the next result'], ...TIMES], optional: true, when: (f) => !CHECKS[String(f.type)]?.service && !is('gateway', 'warp')(f), hint: 'Then a device that stops reporting no longer passes. Choose at least twice the time above.' },
  NOTE,
];

export const posture: Resource = {
  id: 'posture', title: 'Posture checks', noun: 'posture check', about: 'Posture checks test whether a device is safe, for example whether its disk is encrypted. A check alone blocks nothing: name it in an Access or Gateway policy.', path: 'devices/posture', paging: 'none', key: 'id', name: 'name', needs: NEEDS,
  columns: [
    { label: 'Name', path: 'name', sub: 'description' },
    { label: 'Check', path: 'type', as: 'word', labels: { ...Object.fromEntries(Object.entries(CHECKS).map(([id, c]) => [id, c.label])), ...Object.fromEntries(Object.entries(SERVICES).filter(([id]) => !CHECKS[id]).map(([id, s]) => [id, s.label])), tanium: 'Tanium', sentinelone: 'SentinelOne is running', carbonblack: 'Carbon Black is running', client_certificate: 'Client certificate', client_certificate_v2: 'Client certificate' }, note: (r) => (r.enabled === false ? 'Off: Cloudflare no longer runs this kind of check' : undefined) },
    { label: 'On', path: 'match.*.platform', as: 'list', labels: SYSTEMS }, { label: 'Runs every', path: 'schedule', as: 'span' },
  ],
  fields: checkFields,
  create: { prepare: (body, ctx) => postureBody(body, ctx) },
  edit: {
    method: 'PUT', keep: ['name', 'type', 'description', 'schedule', 'expiration', 'match', 'input'], prepare: (body, ctx) => emptyNote(postureBody(body, ctx), ctx.row), when: (r) => !!CHECKS[r.type],
    confirm: () => 'Policies use the result of this check. Devices that no longer pass it lose access within minutes.',
    closed: { text: 'This kind of check is changed in Cloudflare, under Zero Trust.', url: 'https://one.dash.cloudflare.com/' },
  },
  remove: { warning: 'Policies that need this check stop matching, so people can lose access.', typed: true },
};

const ADDRESS: Record<string, string> = { api_url: 'https://api.example.com', auth_url: 'https://na.uemauth.workspaceone.com' };
const secretPaths = [...new Set(Object.values(SERVICES).flatMap((s) => [...s.needs, ...(s.may ?? [])].filter(([, , secret]) => secret).map(([path]) => `config.${path}`)))];
export const connections: Resource = {
  id: 'connections', title: 'Posture connections', noun: 'connection', about: 'With a connection, Cloudflare asks another service, such as Intune or CrowdStrike, whether a device is safe. Posture checks then use the answer.',
  path: 'devices/posture/integration', paging: 'none', key: 'id', name: 'name', needs: NEEDS, hide: secretPaths,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Service', path: 'type', labels: Object.fromEntries(Object.entries(SERVICES).map(([id, s]) => [id, s.label])) }, { label: 'Address', path: 'config.api_url', as: 'mono' }, { label: 'Asks every', path: 'interval', as: 'span' }],
  fields: [
    { path: 'type', label: 'Service', type: 'select', on: 'create', options: Object.entries(SERVICES).filter(([, s]) => s.needs.length).map(([id, s]) => [id, s.label]), value: 'intune' },
    { ...NAME, placeholder: 'Company Intune' },
    ...Object.entries(SERVICES).flatMap(([type, s]) => [...s.needs, ...(s.may ?? [])].map(([path, label, secret], i): Field => ({
      path: `config.${path}`, label, type: secret ? 'secret' : 'text', when: is(type), placeholder: type === 'uptycs' && path === 'api_url' ? 'example.uptycs.io' : ADDRESS[path],
      ...(i >= s.needs.length ? { optional: true, hint: secret ? undefined : `Only if your ${s.label} server is behind Cloudflare Access. Enter both again with every change.` } : {}),
    }))),
    { path: 'interval', label: 'Ask every', type: 'select', options: TIMES, value: '1h' },
  ],
  create: { prepare: connectionBody, note: 'Cloudflare first signs in to the service with this data, and saves the connection only if that works. For your own service, the address has to be behind Access.' },
  edit: { method: 'PATCH', prepare: connectionBody, when: (r) => !!SERVICES[r.type]?.needs.length, closed: { text: 'The access data of this service is changed in Cloudflare, under Zero Trust.', url: 'https://one.dash.cloudflare.com/' } },
  remove: { warning: 'Checks that use this connection stop working, and policies that need them no longer let these devices in.', typed: true },
};

/* ---------- Device tests ---------- */

const DEX = 'Cloudflare DEX';
const kind = (k: string) => (f: Form) => f['data.kind'] === k;

export const deviceTests: Resource = {
  id: 'tests', title: 'Tests', noun: 'test', about: 'Your devices open a website or trace the way to a server at regular times. The results show whether a problem is with the service, the network or one device.',
  path: 'dex/devices/dex_tests', perPage: 50, key: 'test_id', name: 'name', needs: DEX, opens: true,
  columns: [
    { label: 'Name', path: 'name', sub: 'description' }, { label: 'Test', path: 'data.kind', labels: { http: 'Website', traceroute: 'Traceroute' } }, { label: 'Target', path: 'data.host', as: 'mono' }, { label: 'Runs every', path: 'interval', as: 'span' },
    { label: 'Only for', path: 'target_policies.*.name', as: 'list' },
  ],
  fields: [
    { path: 'data.kind', label: 'Test', type: 'select', on: 'create', options: [['http', 'Open a website'], ['traceroute', 'Trace the way to a server']], value: 'http' },
    { ...NAME, placeholder: 'Company wiki' },
    { path: 'data.host', label: 'Address', placeholder: 'https://wiki.example.com', when: kind('http'), hint: 'Public, or private in a network that your devices reach through Cloudflare. Not run on iOS.' },
    { path: 'data.host', label: 'IP address', placeholder: '192.0.2.10', when: kind('traceroute'), hint: 'Public, or private in a network that your devices reach through Cloudflare. Not run on Linux and iOS.' },
    { path: 'interval', label: 'Runs every', type: 'select', options: TEST_INTERVALS, value: '0h30m0s', back: fullInterval as never },
    { path: 'target_policies', label: 'Only on devices of these rules', type: 'checks', optional: true, from: { path: 'dex/rules', at: 'rules', value: 'id', label: 'name', perPage: 50 }, hint: 'Without a rule, all devices run the test.', to: ((ids: string[], old: Row[] | undefined) => ids.map((id) => old?.find((r) => r.id === id) ?? { id })) as never, back: ((rules: Row[]) => rules.map((r) => r.id)) as never },
    NOTE,
  ],
  create: { fixed: { enabled: true }, prepare: testBody, note: 'Your devices start with it within about 10 minutes and send a request to this address each time.' },
  // Without "target_policies" Cloudflare keeps the old rules, so an empty list is sent to remove them.
  edit: { method: 'PUT', keep: ['name', 'description', 'data', 'interval', 'enabled', 'target_policies'], prepare: (body, { row }) => ({ ...emptyNote(testBody(body), row), ...(!body.target_policies && row?.target_policies?.length ? { target_policies: [] } : {}) }) },
  toggle: { path: 'enabled', label: 'On', on: true, off: false, warnOff: 'No device runs this test any more. Its results so far stay for 7 days.' },
  remove: { warning: 'The devices stop running this test, and its results are no longer shown.', typed: true },
};

export const testRules: Resource = {
  id: 'rules', title: 'Rules', noun: 'rule', about: 'A rule names a group of devices or people, so that a test runs only there.', path: 'dex/rules', at: 'rules', perPage: 50, key: 'id', name: 'name', needs: DEX,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'For devices that match', path: 'match', as: 'mono' }, { label: 'Tests', path: 'targeted_tests', as: 'count' }],
  fields: [{ ...NAME, placeholder: 'Finance team' }, { path: 'match', label: 'For devices that match', type: 'area', placeholder: 'any(identity.groups.name[*] in {"finance"})', hint: 'For example identity.email in {"ana@example.com"} or os.name in {"macos" "windows"}.' }, NOTE],
  create: {}, edit: { method: 'PATCH', confirm: () => 'Every test with this rule then runs on the devices that match now.' },
  remove: { warning: (r) => (r.targeted_tests?.length ? `${r.targeted_tests.length === 1 ? 'One test uses' : `${r.targeted_tests.length} tests use`} this rule: ${r.targeted_tests.map((t: Row) => t.name).join(', ')}. Look at them afterwards, because a test without a rule runs on all devices.` : 'No test uses this rule.') },
};

/* ---------- Data loss prevention ---------- */

export const CONFIDENCE: [string, string][] = [['low', 'Low: finds the most'], ['medium', 'Medium'], ['high', 'High: fewest false alarms']];
export const profileSettings: Field[] = [
  { path: 'allowed_match_count', label: 'Matches that are allowed', type: 'number', value: '0', hint: 'With 0, one match is enough. A higher number needs that many in one file or request, and the same text counts each time. Up to 1,000.' },
  { path: 'confidence_threshold', label: 'Confidence', type: 'select', options: CONFIDENCE, value: 'low', hint: 'How sure Cloudflare has to be. It looks at the words around a match.' },
];
export const dlpProfiles: Resource = {
  id: 'profiles', title: 'Profiles', noun: 'profile', about: 'A profile says which data must not leave, for example card numbers or the names of your projects.', path: 'dlp/profiles', paging: 'none', key: 'id', name: 'name', needs: NEEDS, opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Kind', path: 'type', labels: { custom: 'Your own', predefined: 'From Cloudflare', integration: 'From another service' } }, { label: 'Allowed matches', path: 'allowed_match_count', as: 'num' }, { label: 'Confidence', path: 'confidence_threshold', as: 'word' }],
  fields: [
    { ...NAME, placeholder: 'Project names' }, NOTE,
    { path: 'entries', label: 'Words to find', type: 'lines', optional: true, on: 'create', hint: 'One per line. Patterns and longer lists are added on the page of the profile.', to: ((words: string[]) => [{ enabled: true, words }]) as never },
    ...profileSettings,
  ],
  create: { path: 'dlp/profiles/custom', prepare: (body) => profileBody(body) },
  edit: {
    // "entries" is left out on purpose: then Cloudflare does not change the profile's own entries.
    method: 'PUT', path: 'dlp/profiles/custom/{id}', keep: ['name', 'description', 'allowed_match_count', 'confidence_threshold', 'ocr_enabled', 'ai_context_enabled', 'context_awareness', 'data_classes', 'data_tags', 'sensitivity_levels', 'shared_entries'],
    prepare: profileBody, confirm: matchesQuestion, when: (r) => r.type === 'custom', closed: { text: 'Open this profile to change it.' },
  },
  remove: { path: 'dlp/profiles/custom/{id}', warning: 'Gateway policies that use this profile no longer find its data, so it can leave your network.', typed: true, when: (r) => r.type === 'custom' },
};

export const DATASET_STATUS: Record<string, string> = { empty: 'Empty', uploading: 'Uploading', pending: 'Waiting', processing: 'Processing', failed: 'Failed', complete: 'Ready' };
export const datasets: Resource = {
  id: 'datasets', title: 'Word lists', noun: 'word list', about: 'A word list is a file with one word or phrase per line, such as customer numbers. Profiles use it to find them.', path: 'dlp/datasets', paging: 'none', key: 'id', name: 'name', needs: NEEDS, opens: true,
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Kind', path: 'secret', labels: { true: 'Exact match list', false: 'Word list' } }, { label: 'Words', path: 'num_cells', as: 'num' }, { label: 'Status', path: 'status', as: 'badge', labels: DATASET_STATUS }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  fields: [
    { ...NAME, placeholder: 'Customer numbers' }, NOTE,
    // Never shown. The next field is only for plain word lists.
    { path: 'secret', label: 'Exact match list', on: 'create', when: () => false },
    { path: 'case_sensitive', label: 'Capital letters count', type: 'switch', when: (f) => f.secret !== 'true' },
  ],
  create: { fixed: { secret: false }, prepare: (body) => ({ case_sensitive: false, ...body }), note: 'Add the list first. Then open the list and choose the file. Cloudflare stores these words as readable text. For passwords or personal data, use an exact match list in the dashboard.' },
  edit: { method: 'PUT', keep: ['name', 'description', 'case_sensitive'], prepare: (body, { row }) => emptyNote(body, row) },
  remove: { warning: 'The list and all of its versions are deleted. Profiles that use it no longer find these words.', typed: true },
};

/* ---------- Login methods ---------- */

const saml = (f: Form) => f.type === 'saml';
const CERTIFICATES: Field = { path: 'config.idp_public_certs', label: 'Certificates', type: 'area', placeholder: '-----BEGIN CERTIFICATE-----', optional: true, hint: 'Only without a metadata address. There can be several, one below the other.', to: certificates as never };
/** For login methods, beside the fields that every other service has. */
export const samlFields: Field[] = [
  { path: 'config.sso_target_url', label: 'Single sign-on address', placeholder: 'https://sso.example.com/saml', when: saml },
  { path: 'config.issuer_url', label: 'Issuer', placeholder: 'https://sso.example.com', when: saml, hint: 'Also called entity ID.' },
  { path: 'config.metadata_url', label: 'Metadata address', placeholder: 'https://sso.example.com/metadata.xml', optional: true, when: saml, hint: 'Cloudflare reads the certificates there, so they renew themselves.' },
  // Never shown. It says whether the only certificate is stored the older way, outside of the list. loginBody puts it into the list as soon as it is changed.
  { path: 'config', label: 'Certificate', when: () => false, back: ((c: Row) => (c.idp_public_cert && !c.idp_public_certs?.length ? 'single' : '')) as never },
  { ...CERTIFICATES, when: (f) => saml(f) && f.config !== 'single', back: ((list: string[]) => list.join('\n\n')) as never },
  { ...CERTIFICATES, path: 'config.idp_public_cert', when: (f) => saml(f) && f.config === 'single' },
  { path: 'config.email_attribute_name', label: 'Attribute with the email address', placeholder: 'email', optional: true, when: saml },
  { path: 'config.sign_request', label: 'Sign the requests', type: 'switch', when: saml },
];
export const LOGIN_RISK = 'People sign in with this method. If a value is wrong, nobody can, and those without another method are locked out of your applications. Keep a second method ready, and test this one in Cloudflare after saving.';
