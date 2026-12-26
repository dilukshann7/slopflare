// More of a domain: questions to its DNS, records that hide each other, received mail, security insights, own pages for blocks and errors.
import { createHash } from 'node:crypto';
import { answer, chance, hours } from '../figures.mjs';

const MINUTE = 60_000, DAY = 86_400_000, hash = (seed) => createHash('md5').update(`more ${seed}`).digest('hex'), ago = (ms) => new Date(Date.now() - ms).toISOString();
const isFree = (db, zone) => db.zones.find((z) => z.id === zone)?.plan.name.startsWith('Free');
const first = (db, zone) => db.zones[0].id === zone;

/* ---------- DNS queries ---------- */

/** Name, type, answer, how often, microseconds. */
const ASKED = [
  ['', 'A', 'NOERROR', 0.24, 420], ['', 'AAAA', 'NOERROR', 0.13, 410], ['www', 'A', 'NOERROR', 0.16, 380], ['www', 'HTTPS', 'NOERROR', 0.11, 390], ['docs', 'A', 'NOERROR', 0.07, 610], ['', 'MX', 'NOERROR', 0.05, 350], ['', 'TXT', 'NOERROR', 0.04, 360], ['', 'NS', 'NOERROR', 0.02, 330],
  ['_dmarc', 'TXT', 'NOERROR', 0.03, 340], ['ssh', 'A', 'NOERROR', 0.01, 330], ['autodiscover', 'A', 'NXDOMAIN', 0.032, 300], ['autodiscover', 'AAAA', 'NXDOMAIN', 0.018, 300], ['shop', 'A', 'NXDOMAIN', 0.021, 290], ['ftp', 'A', 'NXDOMAIN', 0.012, 290], ['wpad', 'A', 'NXDOMAIN', 0.009, 280], ['mail2', 'A', 'NXDOMAIN', 0.006, 280], ['status', 'CNAME', 'NXDOMAIN', 0.004, 280], ['old-api', 'A', 'SERVFAIL', 0.003, 1_840_000], ['', 'ANY', 'REFUSED', 0.004, 120],
];
const PLACES = [['CMB', '203.0.113.53', 0.3], ['BOM', '198.51.100.53', 0.24], ['IAD', '192.0.2.53', 0.2], ['FRA', '192.0.2.153', 0.14], ['SIN', '2001:db8:53::1', 0.12]];
function queries(db, zone) {
  const { name } = db.zones.find((z) => z.id === zone), size = first(db, zone) ? 2600 : 340;
  return hours().flatMap(({ t, busy }) => ASKED.flatMap(([sub, queryType, responseCode, share, us], a) => {
    const seed = `${zone} dns ${t} ${a}`, pick = chance(seed), n = Math.round(size * busy * share * (0.7 + 0.6 * chance(`${seed} n`)));
    let sum = 0;
    const [coloName, sourceIP] = PLACES.find((p) => (sum += p[2]) > pick) ?? PLACES[0], cached = chance(`${seed} c`) < 0.8;
    return n ? [{ t, n, d: { queryName: sub ? `${sub}.${name}` : name, queryType, responseCode, coloName, sourceIP, destinationIP: a % 2 ? '192.0.2.200' : '2001:db8:ffff::200', protocol: a === 6 ? 'TCP' : 'UDP', ipVersion: sourceIP.includes(':') ? 6 : 4, responseCached: cached ? 1 : 0, responseStale: 0 }, v: { processingTimeUs: us * (0.8 + 0.5 * chance(`${seed} us`)), countNotCachedAndNotStale: cached ? 0 : n } }] : [];
  }));
}

/* ---------- Received mail ---------- */

const SENDERS = [['Mia Example <mia@example.net>', 'Question about my order'], ['Billing <billing@supplier.example>', 'Invoice 2026-1184'], ['newsletter@news.example.org', 'This week: twelve ideas for a small garden'], ['Lee <lee@example.org>', 'Re: Lunch on Friday?'], ['no-reply@shop.example', 'Your parcel is on its way'], ['alerts@monitoring.example', 'The check of www.example.com is green again']];
/** Rule, action, status, checks, error, how often. */
function kinds(db) {
  const [hello, , tickets] = db.emailRules, rule = (r) => r?.id.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5') ?? '';
  return [
    [rule(hello), 'hello', 'forward', 'delivered', ['pass', 'pass', 'pass'], '', 0.58], [rule(hello), 'hello', 'forward', 'delivered', ['pass', 'none', 'none'], '', 0.14], [rule(tickets), 'tickets', 'worker', 'delivered', ['pass', 'pass', 'pass'], '', 0.14],
    [rule(hello), 'hello', 'forward', 'deliveryFailed', ['pass', 'pass', 'pass'], '452 4.2.2 The mailbox of the recipient is full', 0.03], ['', 'info', '', 'rejected', ['fail', 'none', 'fail'], '550 5.7.1 The DMARC policy of the sender refuses this message', 0.05], ['', 'sales', 'drop', 'dropped', ['softfail', 'none', 'none'], '', 0.06],
  ];
}
function mails(db, zone) {
  if (!first(db, zone)) return [];
  const { name } = db.zones[0], all = kinds(db);
  return hours().flatMap(({ t, busy }, h) => Array.from({ length: Math.round(busy * 5) }, (_, i) => {
    const seed = `mail ${t} ${i}`, pick = chance(seed), [from, subject] = SENDERS[(h * 5 + i * 3) % SENDERS.length];
    let sum = 0;
    const [ruleMatched, to, action, status, [spf, dkim, dmarc], errorDetail] = all.find((k) => (sum += k[6]) > pick) ?? all[0], spam = action === 'drop' || status === 'rejected';
    return { t: Math.floor((t - i * 11 * MINUTE) / 1000) * 1000, n: 1, v: {}, d: { from, to: `${to}@${name}`, subject: spam ? 'You have won a prize!!!' : subject, status, action, errorDetail, eventType: 'incoming', spf, dkim, dmarc, arc: 'none', isSpam: spam ? 1 : 0, isNdr: 0, isLastEvent: 1, spamScore: spam ? 9 : 1, spamThreshold: 5, ruleMatched, messageId: `<${hash(seed).slice(0, 12)}@mail.example.net>`, sessionId: hash(`${seed} s`).slice(0, 12) } };
  }));
}

export function graphql(query, variables, db) {
  if (!/\bZone(DnsQueries|MailReceived|MailLog)\(/.test(query)) return undefined;
  const { zone } = variables, kept = ((db.more ??= {})[zone] ??= {}), mail = () => (kept.mail ??= mails(db, zone));
  return answer(query, variables, { dnsAnalyticsAdaptiveGroups: () => (kept.dns ??= zone === db.zones[3].id ? [] : queries(db, zone)), emailRoutingAdaptiveGroups: mail, emailRoutingAdaptive: mail }, true, 'zones');
}

/* ---------- Insights and own pages ---------- */

const INSIGHTS = [
  ['www-old.example.com', 'exposed_infrastructure', 'dangling_cname_record', 'Critical', 3, 'dns/records'], ['example.com', 'insecure_configuration', 'dnssec_not_enabled', 'Moderate', 40, 'dns/settings'], ['ssh.example.com', 'exposed_infrastructure', 'unproxied_a_record', 'Moderate', 12, 'dns/records'],
  ['example.com', 'configuration_suggestion', 'security_txt_not_enabled', 'Low', 60, 'security/settings'], ['example.com', 'email_security', 'dmarc_policy_not_enforced', 'Low', 60, 'email/dmarc-management'], ['example.com', 'insecure_configuration', 'hsts_not_enabled', 'Low', 60, 'ssl-tls/edge-certificates'],
];
const TOKENS = { basic_challenge: ['::CAPTCHA_BOX::'], country_challenge: ['::CAPTCHA_BOX::'], managed_challenge: ['::CAPTCHA_BOX::'], waf_challenge: ['::CAPTCHA_BOX::'], under_attack: ['::IM_UNDER_ATTACK_BOX::'], '500_errors': ['::CLOUDFLARE_ERROR_500S_BOX::'], '1000_errors': ['::CLOUDFLARE_ERROR_1000S_BOX::'] };
const NAMES = ['basic_challenge', 'waf_block', 'waf_challenge', 'country_challenge', 'ip_block', 'under_attack', 'ratelimit_block', '500_errors', '1000_errors', 'managed_challenge'];
const state = (db) => (db.domainMore ??= {
  insights: INSIGHTS.map(([subject, issue_type, issue_class, severity, days, place], i) => ({ id: hash(`insight ${i}`), subject, issue_type, issue_class, severity, since: ago(days * DAY), timestamp: ago(DAY), status: 'active', source: 'cloudflare', dismissed: false, user_classification: null, resolve_link: `https://dash.cloudflare.com/${db.accounts[0].id}/example.com/${place}`, resolve_text: 'Fix it in the dashboard', payload: {}, has_extended_context: false })),
  scans: [{ scan_id: 'scan-1', started_at: ago(5 * 3_600_000), status: 'completed' }],
  pages: NAMES.map((id) => ({ id, description: id.replace(/_/g, ' '), required_tokens: TOKENS[id] ?? [], preview_target: `preview:${id}`, created_on: ago(400 * DAY), modified_on: ago((id === '500_errors' ? 20 : 400) * DAY), ...(id === '500_errors' ? { state: 'customized', url: 'https://example.com/errors/500.html' } : { state: 'default', url: '' }) })),
});

/** What Cloudflare works out about records at or below names that NS records hand over. */
function shadowed(records, apex) {
  const ns = records.filter((r) => r.type === 'NS' && r.name !== apex), under = (r, by) => r.id !== by.id && (r.name.endsWith(`.${by.name}`) || (r.name === by.name && r.type !== 'NS'));
  return records.map((r) => {
    const by = ns.filter((n) => under(r, n)), count = ns.includes(r) ? records.filter((x) => under(x, r)).length : 0, glue = by.length > 0 && ['A', 'AAAA'].includes(r.type) && ns.some((n) => n.content === r.name);
    return by.length || count ? { ...r, meta: { ...r.meta, ...(by.length ? { shadowed_by: by.map((n) => n.id) } : {}), ...(glue ? { is_glue: true } : {}), ...(count ? { shadowed_records_count: count } : {}) } } : r;
  });
}

export default async function ({ is, Z, q, body, db, ok, fail, paged }) {
  let m;
  const s = state(db), done = (answered) => { void answered; return true; };
  if ((m = is(`GET ${Z}/dns_records`)) && q.get('include_shadow_metadata') === 'true' && m[1] !== db.zones[3].id) return done(paged(shadowed(db.records, db.zones.find((z) => z.id === m[1])?.name)));
  if ((m = is(`POST ${Z}/dns_records(/batch)?`))) {
    // A CNAME is the only address record at its name. In a batch, the deletions come first.
    const gone = new Set((body.deletes ?? []).map((d) => d.id)), left = db.records.filter((r) => !gone.has(r.id)), address = ['A', 'AAAA', 'CNAME'];
    for (const post of m[2] ? body.posts ?? [] : [body]) if (address.includes(post.type) && left.some((r) => r.name === post.name && address.includes(r.type) && (r.type === 'CNAME' || post.type === 'CNAME'))) return done(fail(400, 81_053, 'An A, AAAA, or CNAME record with that host already exists.'));
    return false;
  }

  if ((m = is(`GET ${Z}/security-center/insights(/severity|/class)?`))) {
    const list = (first(db, m[1]) ? s.insights : []).filter((i) => i.dismissed === (q.get('dismissed') === 'true') && (!q.get('issue_type') || i.issue_type === q.get('issue_type')) && (!q.get('issue_class') || i.issue_class === q.get('issue_class')) && (!q.get('severity') || i.severity.toLowerCase() === q.get('severity')));
    if (m[2] === '/class') return done(ok([...Map.groupBy(list, (i) => i.issue_class)].map(([value, l]) => ({ value, count: l.length }))));
    return done(m[2] ? ok(['low', 'moderate', 'critical'].map((value) => ({ value, count: list.filter((i) => i.severity.toLowerCase() === value).length })).filter((c) => c.count)) : ok({ count: list.length, issues: list, page: 1, per_page: Number(q.get('per_page') ?? 25) }));
  }
  if ((m = is(`(PUT|PATCH) ${Z}/security-center/insights/(\\w+)/(dismiss|classification)`))) {
    const one = s.insights.find((i) => i.id === m[3]);
    if (!one) return done(fail(404, 1004, 'insight not found'));
    if (m[4] === 'dismiss') one.dismissed = body.dismiss;
    else {
      if (body.classification && one.user_classification) return done(fail(400, 1005, 'reset the classification to null first'));
      if (['accept_risk', 'other'].includes(body.classification) && !body.rationale) return done(fail(400, 1006, 'a rationale is required'));
      one.user_classification = body.classification;
    }
    return done(ok(null));
  }
  if (is(`GET ${Z}/security-center/insights/\\w+/audit-log`)) return done(ok([]));
  if (is(`GET ${Z}/security-center/insights/scans`)) {
    // A scan takes a moment.
    for (const scan of s.scans) if (scan.status === 'in_progress' && Date.now() - Date.parse(scan.started_at) > 3000) scan.status = 'completed';
    return done(ok({ quota: { available: 5 - s.scans.length, used: s.scans.length }, scans: s.scans }));
  }
  if (is(`POST ${Z}/security-center/insights/scans`)) {
    if (s.scans.length > 4) return done(fail(429, 1007, 'on-demand scan quota exceeded'));
    s.scans.unshift({ scan_id: `scan-${s.scans.length + 1}`, started_at: ago(0), status: 'in_progress' });
    return done(ok({ scan_id: s.scans[0].scan_id }));
  }

  if ((m = is(`(GET|PUT) ${Z}/custom_pages(?:/(\\w+))?`))) {
    if (m[3] === 'assets') return false;
    if (isFree(db, m[2])) return done(fail(400, 1228, 'Custom pages are not included in the plan of this zone.'));
    if (m[1] === 'GET') return done(ok(m[3] ? s.pages.find((p) => p.id === m[3]) : s.pages));
    const page = s.pages.find((p) => p.id === m[3]);
    if (!page || !['default', 'customized'].includes(body.state) || typeof body.url !== 'string') return done(fail(400, 1229, 'Invalid custom page'));
    if (body.state === 'customized' && body.url.includes('missing')) return done(fail(400, 1230, `The page has no ${page.required_tokens[0] ?? '<head>'}.`));
    Object.assign(page, body, { modified_on: ago(0) });
    return done(ok(page));
  }
  if (is(`POST ${Z}/invalidate_cache`)) return done(ok({ id: hash('invalidated') }));
  return false;
}
