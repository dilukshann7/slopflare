// Made-up data for data loss prevention and device tests. Used by seeds.mjs and parts/zerotrust.mjs.
import { createHash } from 'node:crypto';

export const md5 = (seed) => createHash('md5').update(`zerotrust ${seed}`).digest('hex');
export const uuid = (seed) => md5(seed).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
export const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
/** The way Digital Experience Monitoring writes times. */
export const stamp = (t) => new Date(t).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '+00');

const entry = (name, enabled, description, extra = {}) => ({ id: uuid(`entry ${name}`), name, enabled, type: 'predefined', confidence: { available: true, ai_context_available: false }, variant: { type: 'General', description }, ...extra });
const predefined = (name, entries, extra = {}) => ({ id: uuid(`profile ${name}`), name, type: 'predefined', allowed_match_count: 0, confidence_threshold: 'low', ocr_enabled: false, ai_context_enabled: false, context_awareness: null, open_access: true, entries: entries.map((e) => ({ ...e, profile_id: uuid(`profile ${name}`) })), ...extra });
const pattern = (name, regex, enabled = true, description = null) => ({ id: uuid(`entry ${name}`), name, enabled, type: 'custom', description, pattern: { regex }, created_at: ago(60), updated_at: ago(12) });
export const dataset = (name, cells, status, extra = {}) => ({
  id: uuid(`dataset ${name}`), name, description: null, secret: false, case_sensitive: false, encoding_version: 1, num_cells: cells, status, columns: [], created_at: ago(80), updated_at: ago(5),
  uploads: cells ? [{ version: 1, num_cells: Math.round(cells * 0.7), status: 'complete' }, { version: 2, num_cells: cells, status }] : [], ...extra,
});
export const borrowed = (d, enabled = true) => ({ id: uuid(`entry of ${d.id}`), name: d.name, enabled, type: 'exact_data', secret: d.secret, case_sensitive: d.case_sensitive, description: d.description, created_at: d.created_at, updated_at: d.updated_at, dataset: d.id });

const TESTS = [
  ['Company wiki', 'http', 'https://wiki.example.com', '0h30m0s', true, 'Behind Access'],
  ['Shop checkout', 'http', 'https://shop.example.com/checkout?source=device-test-from-every-branch', '0h10m0s', true, ''],
  ['Branch router', 'traceroute', '192.0.2.10', '0h15m0s', true, 'The way through the tunnel in the head office'],
  ['Old intranet that will be switched off after the move to the new data center', 'http', 'http://intranet.example.net', '1h0m0s', false, ''],
];
export const COLOS = [['CMB', 'Colombo', 'LK', 41], ['SIN', 'Singapore', 'SG', 17], ['FRA', 'Frankfurt', 'DE', 9], ['AMS', 'Amsterdam', 'NL', 4]];
export const DEVICES = [
  ['ANA-LAPTOP', 'ana@example.com', 'windows', '2026.9.1204.0', 'connected', 'CMB'], ['noors-laptop.local', 'noor@example.com', 'mac', '2026.9.1204.0', 'connected', 'CMB'],
  ['build-server-03.datacentre.example.net', '', 'linux', '2026.4.950.0', 'connected', 'FRA'], ['Pixel', 'sam@example.net', 'android', '2.5.3', 'paused', 'SIN'],
  ['Reception tablet', 'reception@example.com', 'ios', '1.11.2', 'disconnected', 'CMB'], ['MAX-DESKTOP', 'maximiliane.von-und-zu-beispielhausen@consulting.example.net', 'windows', '2026.4.950.0', 'connected', 'AMS'], ['warehouse-scanner', 'warehouse@example.com', 'android', '2.5.3', 'connecting', 'SIN'],
];

export function start() {
  const words = dataset('Customer numbers', 18_204, 'complete', { description: 'Exported every Monday' });
  const secret = dataset('Staff records', 5200, 'complete', { secret: true, case_sensitive: true, encoding_version: 2, columns: [{ header_name: 'Name', num_cells: 2600, entry_id: uuid('col 1'), upload_status: 'complete' }, { header_name: 'Number', num_cells: 2600, entry_id: uuid('col 2'), upload_status: 'complete' }] });
  const datasets = [words, dataset('Project names', 0, 'empty', { description: 'Names that are not public yet' }), dataset('Words from the old system', 312, 'failed'), secret];
  const financial = [entry('Credit Card Number', true, 'Any credit card number with a valid checksum'), entry('IBAN', true, 'International bank account numbers'), entry('US Bank Routing Number', false, 'Nine digits with a checksum'), entry('SWIFT Code', false, 'Bank identifier codes'), entry('Magnetic Stripe Data', false, 'Track data of a card')];
  const profiles = [
    { id: uuid('profile own'), name: 'Customer data', type: 'custom', description: 'Numbers and names of customers', allowed_match_count: 3, confidence_threshold: 'medium', ocr_enabled: true, ai_context_enabled: false, context_awareness: { enabled: false, skip: { files: true } }, data_classes: [uuid('class')], data_tags: [], sensitivity_levels: [], created_at: ago(90), updated_at: ago(4),
      entries: [pattern('Customer number', 'KD-[0-9]{6}', true, 'As printed on every invoice'), pattern('Order number', '\\b(OR|RT)-20[0-9]{2}-[0-9]{4,8}\\b', false), { id: uuid('entry words'), name: 'Customer data: words', enabled: true, type: 'word_list', word_list: ['Sample Industries', 'Example Shipping', 'Test Lab', 'Placeholder and Sons'], created_at: ago(90), updated_at: ago(90) }],
      shared_entries: [borrowed(words), { ...financial[0], enabled: true }] },
    { id: uuid('profile new'), name: 'Unreleased product names that nobody outside of the company may read before spring', type: 'custom', description: null, allowed_match_count: 0, confidence_threshold: 'low', ocr_enabled: false, ai_context_enabled: false, context_awareness: null, data_classes: [], data_tags: [], sensitivity_levels: [], created_at: ago(2), updated_at: ago(2), entries: [], shared_entries: [] },
    predefined('Financial Information', financial, { allowed_match_count: 1, confidence_threshold: 'high' }),
    predefined('Social Security, Insurance, Tax, and Identifier Numbers', ['US Social Security Number', 'UK National Insurance Number', 'India Aadhaar', 'Sri Lanka National Identity Card', 'Germany Tax ID', 'France Social Security Number', 'Brazil CPF', 'Canada SIN', 'Australia Tax File Number', 'Spain DNI'].map((n, i) => entry(n, i < 2, 'Checked with its own checksum where it has one'))),
    predefined('Credentials and Secrets', ['Amazon AWS Access Key ID', 'Google Cloud API Key', 'GitHub PAT', 'SSH Private Key'].map((n) => entry(n, false, 'Keys that open other services'))),
  ];
  const rules = [
    { id: uuid('dex rule finance'), name: 'Finance team', description: 'Devices of the finance department', match: 'any(identity.groups.name[*] in {"finance"})', created_at: stamp(Date.now() - 40 * 86_400_000), updated_at: stamp(Date.now() - 86_400_000) },
    { id: uuid('dex rule laptops'), name: 'Laptops', description: '', match: 'os.name in {"macos" "windows"}', created_at: stamp(Date.now() - 12 * 86_400_000) },
  ];
  const tests = TESTS.map(([name, kind, host, interval, enabled, description], i) => ({ test_id: md5(`test ${name}`), name, description, enabled, interval, data: { host, kind, ...(kind === 'http' ? { method: 'GET' } : {}) }, targeted: i === 0, target_policies: i === 0 ? [{ id: rules[0].id, name: rules[0].name, default: false }] : [], created: ago(50 + i), updated: ago(3 + i) }));
  return { datasets, profiles, rules, tests, settings: { ocr: true, ai_context_analysis: false, payload_logging: { masking_level: 'default', public_key: '', updated_at: ago(30) } }, pending: {} };
}
