// Data loss prevention, device tests (Digital Experience Monitoring) and lists by type.
import { SEEDS } from '../seeds.mjs';
import { ago, borrowed, COLOS, dataset, DEVICES, md5, stamp, start, uuid } from '../zerotrust.mjs';

const FULL_TIME = /^\d+h\d+m\d+s$/;
const wave = (i, base, swing, seed) => Math.max(0, base + Math.sin(i / 3 + seed) * swing + Math.sin(i * 1.7 + seed * 2) * swing * 0.4);
function slotsOf(q) {
  const from = Date.parse(q.get('from')), to = Date.parse(q.get('to')), step = q.get('interval') === 'minute' ? 300_000 : 3_600_000, list = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) list.push(t);
  return list;
}
function metric(times, base, swing, seed, digits = 0) {
  const slots = times.map((t, i) => ({ timestamp: stamp(t), value: Number(wave(i, base, swing, seed).toFixed(digits)) })), values = slots.map((s) => s.value);
  return { slots, avg: values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(digits)) : null, min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null };
}
const available = (times, down) => { const m = metric(times, 99, 1, 1, 1); m.slots.forEach((s, i) => { s.value = i % 9 === down ? 92.5 : 100; }); return { ...m, avg: 99.2, min: 92.5, max: 100 }; };

export default async function ({ is, A, q, body, raw, db, ok, fail }) {
  if (!db.accounts?.length) return false;
  if (!db.zerotrust) {
    db.zerotrust = start();
    // Cloudflare may answer with the short form, but does not take it.
    db.zerotrust.tests[1].interval = '10m';
  }
  const s = db.zerotrust;
  let m;
  const missing = (what) => { fail(404, 1003, `${what} not found`); return true; };
  const done = (value, status) => { ok(value, status); return true; };

  /* ---------- Data loss prevention ---------- */
  if (is(`GET ${A}/dlp/settings`)) return done(s.settings);
  if (is(`PATCH ${A}/dlp/settings`)) { Object.assign(s.settings, body); return done(s.settings); }
  const patterns = () => s.profiles.flatMap((p) => (p.type === 'custom' ? p.entries.filter((e) => e.type === 'custom') : []));
  if (is(`GET ${A}/dlp/limits`)) return done({ max_custom_regex_entries: 25, used_custom_regex_entries: patterns().length, max_dataset_cells: 1_000_000, used_dataset_cells: s.datasets.reduce((n, d) => n + d.num_cells, 0), max_document_fingerprints: 25, used_document_fingerprints: 0 });
  const valid = (regex) => { try { new RegExp(regex); } catch { return false; } return !/[*+]/.test(regex.replace(/\\./g, '').replace(/\[[^\]]*\]/g, '')); };
  if (is(`POST ${A}/dlp/patterns/validate`)) return done({ valid: valid(body.regex) });

  if (is(`GET ${A}/dlp/profiles`)) return done(s.profiles);
  if (is(`POST ${A}/dlp/profiles/custom`)) {
    if (s.profiles.some((p) => p.name === body.name)) { fail(409, 1010, 'A profile with this name already exists'); return true; }
    const made = { id: uuid(`profile ${body.name} ${s.profiles.length}`), type: 'custom', description: null, allowed_match_count: 0, confidence_threshold: 'low', ocr_enabled: false, ai_context_enabled: false, data_classes: [], data_tags: [], sensitivity_levels: [], shared_entries: [], created_at: ago(0), updated_at: ago(0), ...body };
    made.entries = (body.entries ?? []).map((e) => ({ id: uuid(`${made.id} ${e.name}`), name: e.name, enabled: e.enabled, ...(e.words ? { type: 'word_list', word_list: e.words } : { type: 'custom', pattern: e.pattern, description: e.description ?? null }) }));
    s.profiles.unshift(made);
    return done(made);
  }
  const everyEntry = () => new Map([...s.profiles.flatMap((p) => [...(p.entries ?? []), ...(p.shared_entries ?? [])]), ...s.datasets.map((d) => borrowed(d))].map((e) => [e.id, e]));
  if ((m = is(`(PUT|DELETE) ${A}/dlp/profiles/custom/([\\w-]+)`))) {
    const at = s.profiles.findIndex((p) => p.id === m[3] && p.type === 'custom');
    if (at < 0) return missing('Profile');
    if (m[1] === 'DELETE') { s.profiles.splice(at, 1); return done({}); }
    const old = s.profiles[at], known = everyEntry();
    if ((body.shared_entries ?? []).some((e) => !known.has(e.entry_id))) { fail(400, 1004, 'shared_entries: unknown entry'); return true; }
    // Like Cloudflare, a property that the request leaves out goes back to its default, except for the ones that are documented to stay.
    s.profiles[at] = { id: old.id, type: 'custom', created_at: old.created_at, updated_at: ago(0), allowed_match_count: 0, confidence_threshold: 'low', ocr_enabled: false, ai_context_enabled: false, context_awareness: null, description: null, data_classes: old.data_classes, data_tags: old.data_tags, sensitivity_levels: old.sensitivity_levels, ...body, entries: old.entries, shared_entries: (body.shared_entries ?? []).map((e) => ({ ...known.get(e.entry_id), enabled: e.enabled })) };
    return done(s.profiles[at]);
  }
  if ((m = is(`PUT ${A}/dlp/profiles/predefined/([\\w-]+)/config`))) {
    const p = s.profiles.find((x) => x.id === m[2]);
    if (!p) return missing('Profile');
    Object.assign(p, { allowed_match_count: body.allowed_match_count ?? 0, confidence_threshold: body.confidence_threshold ?? 'low', ocr_enabled: body.ocr_enabled ?? false, ai_context_enabled: body.ai_context_enabled ?? false });
    for (const e of p.entries) e.enabled = (body.enabled_entries ?? []).includes(e.id);
    return done({ ...p, entries: undefined, enabled_entries: body.enabled_entries });
  }

  if (is(`GET ${A}/dlp/entries`)) return done([...everyEntry().values()].map((e) => ({ ...e, upload_status: null })));
  if (is(`POST ${A}/dlp/entries`)) {
    const p = s.profiles.find((x) => x.id === body.profile_id);
    if (!p) return missing('Profile');
    if (patterns().length >= 25) { fail(400, 1020, 'You have reached the limit of 25 custom entries'); return true; }
    const made = { id: uuid(`entry ${body.name} ${Date.now()}`), type: 'custom', name: body.name, enabled: body.enabled, description: body.description ?? null, pattern: body.pattern, profile_id: p.id, created_at: ago(0), updated_at: ago(0) };
    p.entries.push(made);
    return done(made);
  }
  if ((m = is(`PUT ${A}/dlp/entries/(custom|predefined)/([\\w-]+)`))) {
    const found = s.profiles.flatMap((p) => p.entries ?? []).find((e) => e.id === m[3] && e.type === m[2]);
    if (!found) return missing('Entry');
    Object.assign(found, m[2] === 'custom' ? { name: body.name, enabled: body.enabled, description: body.description ?? null, pattern: body.pattern } : { enabled: body.enabled });
    return done(found);
  }
  if ((m = is(`DELETE ${A}/dlp/entries/([\\w-]+)`))) {
    const p = s.profiles.find((x) => x.entries?.some((e) => e.id === m[2]));
    if (!p) return missing('Entry');
    p.entries = p.entries.filter((e) => e.id !== m[2]);
    return done(null);
  }

  // A file counts as read a few seconds after it has arrived.
  for (const d of s.datasets) if (s.pending[d.id] && Date.now() > s.pending[d.id].at) { const { version, words } = s.pending[d.id]; Object.assign(d.uploads.find((u) => u.version === version), { status: 'complete', num_cells: words }); Object.assign(d, { status: 'complete', num_cells: words, updated_at: ago(0) }); delete s.pending[d.id]; }
  if (is(`GET ${A}/dlp/datasets`)) return done(s.datasets);
  if (is(`POST ${A}/dlp/datasets`)) {
    if (s.datasets.some((d) => d.name === body.name)) { fail(409, 1010, 'A dataset with this name already exists'); return true; }
    const made = { ...dataset(body.name, 0, 'empty', { created_at: ago(0), updated_at: ago(0) }), ...body };
    s.datasets.unshift(made);
    return done({ dataset: made, version: 1, max_cells: 1_000_000, encoding_version: 1 });
  }
  if ((m = is(`(PUT|DELETE) ${A}/dlp/datasets/([\\w-]+)`))) {
    const at = s.datasets.findIndex((d) => d.id === m[3]);
    if (at < 0) return missing('Dataset');
    if (m[1] === 'DELETE') { s.datasets.splice(at, 1); return done(null); }
    return done(Object.assign(s.datasets[at], body, { updated_at: ago(0) }));
  }
  if ((m = is(`POST ${A}/dlp/datasets/([\\w-]+)/upload`))) {
    const d = s.datasets.find((x) => x.id === m[2]);
    if (!d) return missing('Dataset');
    const version = Math.max(0, ...d.uploads.map((u) => u.version)) + 1;
    d.uploads.push({ version, num_cells: 0, status: 'empty' });
    return done({ version, max_cells: 1_000_000, encoding_version: 1, columns: [] });
  }
  if ((m = is(`POST ${A}/dlp/datasets/([\\w-]+)/upload/(\\d+)`))) {
    const d = s.datasets.find((x) => x.id === m[2]), upload = d?.uploads.find((u) => u.version === Number(m[3]));
    if (!upload) return missing('Version');
    const words = raw.toString('utf8').split(/\r?\n/).filter((w) => w.trim()).length;
    Object.assign(upload, { status: 'processing' });
    d.status = 'processing';
    s.pending[d.id] = { version: upload.version, words, at: Date.now() + 2500 };
    return done(d);
  }

  /* ---------- Device tests ---------- */
  const dex = `${A}/dex`;
  if (is(`GET ${dex}/devices/dex_tests`)) return done(s.tests);
  const wrong = (t) => (s.tests.some((x) => x.name === t.name && x.test_id !== t.test_id) ? 'A test with this name already exists' : !FULL_TIME.test(t.interval) ? 'interval must look like 0h30m0s' : undefined);
  const targets = (list) => (list ?? []).map(({ id }) => { const r = s.rules.find((x) => x.id === id); return { id, name: r?.name, default: false }; });
  if (is(`POST ${dex}/devices/dex_tests`)) {
    const made = { test_id: md5(`test ${body.name} ${Date.now()}`), description: '', ...body, target_policies: targets(body.target_policies), targeted: !!body.target_policies?.length, created: ago(0), updated: ago(0) };
    if (wrong(made)) { fail(400, 1101, wrong(made)); return true; }
    s.tests.unshift(made);
    return done(made);
  }
  if ((m = is(`(PUT|DELETE) ${dex}/devices/dex_tests/(\\w+)`))) {
    const at = s.tests.findIndex((t) => t.test_id === m[3]);
    if (at < 0) return missing('Test');
    if (m[1] === 'DELETE') { s.tests.splice(at, 1); return done({ dex_tests: s.tests }); }
    const old = s.tests[at], next = { test_id: old.test_id, created: old.created, updated: ago(0), ...body, target_policies: body.target_policies ? targets(body.target_policies) : old.target_policies };
    if (wrong(next)) { fail(400, 1101, wrong(next)); return true; }
    s.tests[at] = { ...next, targeted: next.target_policies.length > 0 };
    return done(s.tests[at]);
  }
  const withTests = (r) => ({ ...r, targeted_tests: s.tests.filter((t) => t.target_policies.some((p) => p.id === r.id)).map(({ name, enabled, data, test_id }) => ({ name, enabled, data, test_id })) });
  if (is(`GET ${dex}/rules`)) return done({ rules: s.rules.map(withTests) });
  if (is(`POST ${dex}/rules`)) { const made = { id: uuid(`dex rule ${body.name} ${Date.now()}`), description: '', ...body, created_at: stamp(Date.now()) }; s.rules.push(made); return done(withTests(made)); }
  if ((m = is(`(PATCH|DELETE) ${dex}/rules/([\\w-]+)`))) {
    const at = s.rules.findIndex((r) => r.id === m[3]);
    if (at < 0) return missing('Rule');
    if (m[1] === 'DELETE') { s.rules.splice(at, 1); return done(true); }
    return done(withTests(Object.assign(s.rules[at], body)));
  }
  if (is(`GET ${dex}/colos`)) return done(COLOS.map(([airportCode, city, countryCode]) => ({ airportCode, city, countryCode })));

  if ((m = is(`GET ${dex}/(http|traceroute)-tests/(\\w+)`))) {
    const t = s.tests.find((x) => x.test_id === m[3]), kind = m[2];
    if (!t) return missing('Test');
    if (!t.enabled) return done({ name: t.name, kind, [`${kind}Stats`]: null, [`${kind}StatsByColo`]: [] });
    const times = slotsOf(q);
    const stats = (slow, devices) => (kind === 'http'
      ? { availabilityPct: available(times, 4), resourceFetchTimeMs: metric(times, 420 * slow, 110, slow), serverResponseTimeMs: metric(times, 180 * slow, 40, slow + 1), dnsResponseTimeMs: metric(times, 24 * slow, 9, slow + 2), uniqueDevicesTotal: devices, httpStatusCode: times.map((time, i) => ({ timestamp: stamp(time), status200: 60 + (i % 7), status300: i % 3, status400: i % 11 === 0 ? 4 : 0, status500: i % 9 === 4 ? 5 : 0 })) }
      : { availabilityPct: available(times, 4), roundTripTimeMs: metric(times, 38 * slow, 12, slow), packetLossPct: metric(times, 0.8, 0.8, slow, 1), hopsCount: metric(times, 9, 2, slow), uniqueDevicesTotal: devices });
    return done({ name: t.name, kind, host: t.data.host, interval: t.interval, [`${kind}Stats`]: stats(1, 71), [`${kind}StatsByColo`]: COLOS.map(([colo, , , n], i) => ({ colo, ...stats(1 + i * 0.35, n) })) });
  }
  const device = ([name, email, platform, version, status, colo], i) => ({ deviceId: uuid(`device ${name}`), deviceName: name, personEmail: email, platform, version, status, colo, mode: 'warp+doh', timestamp: stamp(Date.now() - i * 240_000 - 30_000) });
  if ((m = is(`GET ${dex}/traceroute-tests/(\\w+)/network-path`))) {
    const quiet = q.get('deviceId') === uuid('device Pixel');
    return done({ id: m[2], kind: 'traceroute', networkPath: { slots: quiet ? [] : slotsOf(q).slice(-24).map((t, i) => ({ id: uuid(`run ${t}`), timestamp: stamp(t), clientToAppRttMs: 30 + (i % 9), clientToCfEgressRttMs: 12, clientToCfIngressRttMs: 9, clientToIspRttMs: 4 })) } });
  }
  if ((m = is(`GET ${dex}/traceroute-test-results/([\\w-]+)/network-path`))) {
    const hop = (ttl, ipAddress, name, aso, city, rttMs, packetLossPct) => ({ ttl, ipAddress, name, aso, asn: 64_496, rttMs, packetLossPct, mile: 'client-to-app', location: city ? { city, state: null, zip: null } : null });
    return done({ resultId: m[2], hops: [hop(1, '192.168.1.1', null, null, null, 2, 0), hop(2, '203.0.113.1', 'access-router.isp.example.net', 'Example Telecom', 'Colombo', 9, 0), hop(3, null, null, null, null, null, 100), hop(4, '198.51.100.17', 'core1.sin.isp.example.net', 'Example Telecom', 'Singapore', 31, 3.3), hop(5, '192.0.2.10', '192.0.2.10', null, null, 38, 0)] });
  }

  if (is(`GET ${dex}/fleet-status/live`)) {
    const count = (list) => list.map(([value, uniqueDevicesTotal]) => ({ value, uniqueDevicesTotal }));
    return done({ deviceStats: { uniqueDevicesTotal: 71, byStatus: count([['connected', 58], ['disconnected', 8], ['paused', 4], ['connecting', 1]]), byPlatform: count([['windows', 34], ['mac', 21], ['android', 7], ['linux', 5], ['ios', 4]]), byVersion: count([['2026.9.1204.0', 41], ['2026.4.950.0', 18], ['2.5.3', 7], ['1.11.2', 4], ['2024.6.415.0', 1]]), byColo: count(COLOS.map(([code, , , n]) => [code, n])), byMode: count([['warp+doh', 71]]) } });
  }
  if (is(`GET ${dex}/fleet-status/devices`)) {
    if (Date.parse(q.get('to')) - Date.parse(q.get('from')) > 3_600_000) { fail(400, 1102, 'last_seen supports a time range of up to 60 minutes'); return true; }
    return done(q.get('page') === '1' ? DEVICES.map(device) : []);
  }
  if ((m = is(`GET ${dex}/devices/([\\w-]+)/fleet-status/live`))) {
    const i = DEVICES.findIndex((d) => uuid(`device ${d[0]}`) === m[2]);
    if (i < 0) return done(null);
    const wifi = i % 2 === 0;
    return done({ ...device(DEVICES[i], i), cpuPct: 23.4, ramUsedPct: 61.2, diskUsagePct: 48.9, batteryPct: wifi ? 82 : null, batteryCharging: false, connectionType: wifi ? 'wifi' : 'ethernet', networkSsid: wifi ? 'Head office' : null, wifiStrengthDbm: wifi ? -58 : null, networkSentBps: 41_200, networkRcvdBps: 390_000, tunnelType: 'masque', ispIpv4: { aso: 'Example Telecom', asn: 64_496, location: { city: 'Colombo', country_iso: 'LK' } }, cpuPctByApp: [{ name: 'Browser', cpu_pct: 9.1 }, { name: 'Mail', cpu_pct: 2 }], ramUsedPctByApp: [{ name: 'Browser', ram_used_pct: 22.4 }] });
  }
  if ((m = is(`GET ${dex}/devices/([\\w-]+)/fleet-status/over-time`))) {
    const times = slotsOf(q), line = (base, swing, seed, digits = 0) => metric(times, base, swing, seed, digits).slots;
    return done({ over_time: { cpu_pct: line(28, 16, 1, 1), ram_used_pct: line(60, 6, 2, 1), battery_pct: line(70, 25, 3).map((p) => ({ ...p, value: Math.min(100, p.value) })), disk_usage_pct: line(48.9, 0.2, 4, 1), network_rcvd_bps: line(380_000, 260_000, 5), network_sent_bps: line(52_000, 30_000, 6), status: times.map((t, i) => ({ timestamp: stamp(t), value: i % 12 === 5 ? 'disconnected' : 'connected' })) }, top_networks: [{ name: 'Head office', count: 40 }] });
  }
  if (is(`GET ${dex}/tests/overview`)) {
    const row = (t, i) => ({ id: t.test_id, name: t.name, kind: t.data.kind, host: t.data.host, enabled: t.enabled, interval: t.interval, description: t.description, httpResults: t.data.kind === 'http' && t.enabled ? { resourceFetchTime: { avgMs: 410 + i * 700, history: [] } } : null, tracerouteResults: t.data.kind === 'traceroute' ? { roundTripTime: { avgMs: 38, history: [] } } : null });
    return done({ overviewMetrics: { testsTotal: s.tests.length, avgHttpAvailabilityPct: 99.2, avgTracerouteAvailabilityPct: 100 }, tests: s.tests.map(row) });
  }

  /* ---------- Connections to other services ---------- */
  // New access data replaces the old, and Cloudflare tries it before it answers. The rest is the same as for other products.
  if ((m = is(`PATCH ${A}/devices/posture/integration/([\\w-]+)`)) && body.config) {
    if (body.config.access_client_id && !body.config.access_client_secret) { fail(400, 1201, 'could not sign in to the service'); return true; }
    const row = db.products.get('devices/posture/integration')?.find((c) => c.id === m[2]);
    if (row) row.config = {};
  }

  /* ---------- Lists of one type, for posture checks ---------- */
  if (is(`GET ${A}/gateway/lists`) && q.get('type')) return done((db.products.get('gateway/lists') ?? SEEDS['gateway/lists']).filter((l) => l.type === q.get('type')));
  return false;
}
