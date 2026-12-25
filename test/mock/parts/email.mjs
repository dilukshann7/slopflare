// Email sending of the account and its domains, and the checks of DMARC and SPF.
import { SEEDS } from '../seeds.mjs';

const DAY = 86_400_000;
const LONG_KEY = 'v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAmade0up1public2key3that4no5server6uses7anywhere8and9that0is1only2here3to4look5like6a7real8one9IDAQAB';
const PREFIX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const wanted = (name) => [
  ...[1, 2, 3].map((n) => ({ type: 'MX', name: `cf-bounce.${name}`, content: `route${n}.mx.cloudflare.net`, priority: n * 23, ttl: 1 })),
  { type: 'TXT', name: `cf-bounce.${name}`, content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"', ttl: 1 },
  { type: 'TXT', name: `cf-bounce._domainkey.${name}`, content: `"${LONG_KEY}"`, ttl: 1 },
];
const dmarcOf = (name) => ({ type: 'TXT', name: `_dmarc.${name}`, content: '"v=DMARC1; p=reject;"', ttl: 1 });

const state = (db, hex, daysAgo) => {
  if (db.mail) return db.mail;
  const domain = (name, days, extra) => ({ tag: hex(`sending ${name}`), name, enabled: true, created: daysAgo(days), modified: daysAgo(days), dkim_selector: 'cf-bounce', return_path_domain: `cf-bounce.${name}`, drop_suppressed_recipients: false, preview_enabled: true, ...extra });
  db.mail = { domains: { 0: [domain('mail.example.com', 60, { drop_suppressed_recipients: true }), domain('news.example.com', 4)] }, records: {}, list: structuredClone(SEEDS['email/suppressions']), sent: 132, messages: [], dmarc: {}, mode: 'arbitrary', /** Set by a test: the token lacks the permission. */ refused: false };
  // The second one lost a record and has a wrong one.
  db.mail.records['mail.example.com'] = wanted('mail.example.com');
  db.mail.records['news.example.com'] = wanted('news.example.com').slice(1);
  for (const [name, list] of Object.entries(db.mail.records)) db.records.push(...[...list, dmarcOf(name)].map((r, i) => ({ id: hex(`mail record ${name} ${i}`), proxied: false, proxiable: false, modified_on: daysAgo(4), ...r })));
  return db.mail;
};

export default async function ({ is, A, Z, q, body, method, db, ok, fail, bytes, send, hex, daysAgo }) {
  let m;
  const done = () => true;
  if (!(is(`\\w+ ${A}/email/sending.*`) || is(`\\w+ ${Z}/email/(sending|auth).*`))) return false;
  const s = state(db, hex, daysAgo);
  const at = (id) => db.zones.findIndex((z) => z.id === id);
  if (s.refused) return done(fail(403, 10_000, 'Authentication error'));

  if (is(`GET ${A}/email/sending/limits`)) return done(ok({ quota: { unit: 'day', value: 1000 }, recipient_mode: s.mode, usage: { sent: s.sent, over_quota: s.sent >= 1000, resets_at: new Date(Math.ceil(Date.now() / DAY) * DAY).toISOString() } }));
  if (is(`GET ${A}/email/sending/reputation`)) return done(ok({
    status: 'warning', status_since: daysAgo(1.4), evaluated_at: daysAgo(0.05), grace_started_at: null,
    active_policy: { complaint: { warning_at: 0.001, at_risk_at: 0.003, minimum_denominator: 500 }, customer_bounce: { warning_at: 0.05, at_risk_at: 0.1, minimum_denominator: 500 }, spam_rejection: { warning_at: 0.05, at_risk_at: 0.1, minimum_denominator: 500 }, suspension_after_hours: 72 },
  }));

  if (is(`POST ${A}/email/sending/send`)) {
    const from = typeof body.from === 'string' ? body.from : body.from.address, to = [body.to].flat();
    if (!Object.values(s.domains).flat().some((d) => d.enabled && from.endsWith(`@${d.name}`))) return done(fail(403, 10204, 'email.sending.error.email.sender_not_configured'));
    if (s.list.some((x) => x.email === to[0])) return done(fail(400, 10205, 'email.sending.error.email.recipient_suppressed'));
    s.sent++;
    const id = `<${hex(`message ${s.messages.length}`).slice(0, 24)}@${from.split('@')[1]}>`;
    s.messages.push({ messageId: id, from, to: to[0], subject: body.subject, text: body.text, datetime: new Date().toISOString() });
    return done(ok({ message_id: id, delivered: to[0].startsWith('slow') ? [] : to, queued: to[0].startsWith('slow') ? to : [], permanent_bounces: [], suppressed_recipients: [] }));
  }
  if ((m = is(`GET ${A}/email/sending/messages/(.+)`))) {
    const id = decodeURIComponent(m[2]);
    const mine = s.messages.find((x) => x.messageId === id) ?? (id.includes('made-up-1@') ? { from: 'hello@mail.example.com', to: 'mia@example.net', subject: 'Your receipt', text: 'Thank you for your order.' } : undefined);
    if (!mine) return done(fail(404, 10_100, 'email.sending.error.message.not_found'));
    return done(bytes(`From: ${mine.from}\r\nTo: ${mine.to}\r\nSubject: ${mine.subject}\r\nMessage-ID: ${id}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${mine.text}\r\n`, 'message/rfc822'));
  }

  if (is(`GET ${A}/email/sending/suppressions`)) {
    const search = q.get('search')?.toLowerCase(), per = Number(q.get('per_page') ?? 100), from = Number(q.get('cursor') ?? 0);
    const list = s.list.filter((x) => (!q.get('reason') || x.reason === q.get('reason')) && (!search || (search.includes('@') && !search.endsWith('@') ? x.email === search : x.email.startsWith(search))));
    const next = from + per < list.length ? String(from + per) : null;
    return done(send(200, { result: list.slice(from, from + per), success: true, errors: [], messages: [], result_info: { count: Math.min(per, list.length - from), per_page: per, next_cursor: next } }));
  }
  const scopeOf = (x) => x.scope?.value ?? '';
  const put = (item) => {
    const old = s.list.find((x) => x.email === item.email.toLowerCase() && scopeOf(x) === scopeOf(item));
    if (old) return old;
    const made = { id: hex(`suppression new ${s.list.length} ${item.email}`), reason: 'manual', note: null, expires_at: null, read_only: false, created_at: new Date().toISOString(), scope: { type: 'account' }, ...item, email: item.email.toLowerCase() };
    s.list.unshift(made);
    return made;
  };
  if (is(`POST ${A}/email/sending/suppressions`)) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email ?? '')) return done(fail(400, 10_001, 'email.sending.error.invalid_request_schema: email is not a valid address'));
    const { id, scope } = put(body);
    return done(ok({ id, scope }));
  }
  if (is(`POST ${A}/email/sending/suppressions/bulk`)) {
    const items = body.items.map((item, index) => {
      if (item.email.endsWith('@invalid.example')) return { index, email: item.email, status: 'invalid', error: 'The domain does not accept mail' };
      const entry = put(item);
      if (entry.read_only) return { index, email: item.email, status: 'skipped' };
      Object.assign(entry, { note: item.note ?? entry.note, expires_at: item.expires_at ?? null });
      return { index, email: item.email, status: 'processed', id: entry.id, scope: entry.scope };
    });
    const n = (status) => items.filter((i) => i.status === status).length;
    return done(ok({ total: items.length, processed: n('processed'), invalid: n('invalid'), skipped: n('skipped'), deduplicated: 0, items }));
  }
  if ((m = is(`(GET|PATCH|DELETE) ${A}/email/sending/suppressions/([\\w-]+)`))) {
    const i = s.list.findIndex((x) => x.id === m[3]);
    if (i < 0) return done(fail(404, 10_100, 'email.sending.error.suppression.not_found'));
    if (method !== 'GET' && s.list[i].read_only) return done(fail(403, 10_102, 'email.sending.error.suppression.read_only'));
    if (method === 'DELETE') return done(ok(s.list.splice(i, 1)[0]));
    if (body?.scope) return done(fail(400, 10_001, 'email.sending.error.suppression.scope_immutable'));
    if (method === 'PATCH') Object.assign(s.list[i], body, 'note' in body ? { note: body.note || null } : {});
    return done(ok(s.list[i]));
  }

  /* ---------- Domains ---------- */

  const have = (r) => db.records.some((x) => x.type === r.type && x.name === r.name && x.content === r.content);
  const addRecords = (zone, name) => {
    const list = [...wanted(name), ...(db.records.some((r) => r.name === `_dmarc.${name}`) ? [] : [dmarcOf(name)])];
    db.records.push(...list.filter((r) => !have(r)).map((r) => ({ id: hex(`mail record ${db.records.length} ${r.type} ${r.name} ${r.content}`), proxied: false, proxiable: false, modified_on: daysAgo(0), ...r })));
  };
  if ((m = is(`(\\w+) ${Z}/email/sending/subdomains(?:/(\\w+))?(/.*)?`))) {
    const list = (s.domains[at(m[2])] ??= []), rest = m[4] ?? '';
    if (m[3] === 'preview') return done(ok({ records: [...wanted(body.name), dmarcOf(body.name)] }));
    if (!m[3] && method === 'GET') return done(ok(list));
    if (!m[3]) {
      if (/^blocked\./.test(body.name)) return done(fail(400, 2030, 'Only 30 domains of a zone can be used for email'));
      const row = { tag: hex(`sending ${body.name}`), name: body.name, enabled: true, created: daysAgo(0), modified: daysAgo(0), dkim_selector: 'cf-bounce', return_path_domain: `cf-bounce.${body.name}`, drop_suppressed_recipients: false, preview_enabled: true };
      list.push(row);
      addRecords(m[2], body.name);
      return done(ok(row));
    }
    const row = list.find((d) => d.tag === m[3]);
    if (!row) return done(fail(404, 2010, 'Sending subdomain not found'));
    if (rest === '/dns' && method === 'POST') { addRecords(m[2], row.name); return done(ok(wanted(row.name))); }
    if (rest === '/dns') return done(ok(wanted(row.name)));
    if (rest === '/dns/status') return done(ok({ status: wanted(row.name).every(have) ? 'ready' : 'misconfigured', records: wanted(row.name) }));
    if (rest === '/reputation/complaints') {
      const span = Date.parse(q.get('end_at')) - Date.parse(q.get('start_at'));
      if (!(span > 0 && span <= 7 * DAY)) return done(fail(422, 2011, 'Invalid time window'));
      return done(ok({ complaints: row.name.startsWith('mail') ? 3 : 0 }));
    }
    if (method === 'PATCH') return done(ok(Object.assign(row, body)));
    if (method === 'DELETE') { s.domains[at(m[2])] = list.filter((d) => d !== row); db.records = db.records.filter((r) => !wanted(row.name).some((w) => w.name === r.name && w.type === r.type)); return done(ok({})); }
    return done(ok(row));
  }

  /* ---------- DMARC and SPF ---------- */

  if ((m = is(`(GET|PATCH) ${Z}/email/auth/dmarc-reports`))) {
    const zone = db.zones[at(m[2])], set = (s.dmarc[zone.id] ??= { enabled: at(zone.id) === 0 });
    const cloudflare = `mailto:${PREFIX}@dmarc-reports.cloudflare.net`;
    const main = () => db.records.filter((r) => r.name === `_dmarc.${zone.name}`);
    if (method === 'GET' && !s.first) { s.first = true; const r = main()[0]; if (r) r.content = `"v=DMARC1; p=none; rua=${cloudflare},mailto:postmaster@example.com"`; }
    if (method === 'PATCH') {
      Object.assign(set, body);
      if (body.enabled && !main().length) db.records.push({ id: hex(`dmarc ${zone.id}`), type: 'TXT', name: `_dmarc.${zone.name}`, content: `"v=DMARC1; p=none; rua=${cloudflare}"`, ttl: 1, proxied: false, proxiable: false });
      else if (body.enabled && !main()[0].content.includes(PREFIX)) main()[0].content = main()[0].content.replace('rua=', `rua=${cloudflare},`);
    }
    const some = (test) => db.records.filter((r) => r.type === 'TXT' && test(r)).map(({ id, type, name, content, ttl }) => ({ id, type, name, content, ttl, resolved: null }));
    // The schema does not say that these lists hold only the records of the domain itself.
    const own = (r) => r.name.endsWith(`.${zone.name}`), dmarc = some((r) => r.name === `_dmarc.${zone.name}`);
    return done(ok({
      enabled: set.enabled, skip_wizard: true, rua_prefix: PREFIX, zone_id: zone.id, approved_sources: [], created_at: daysAgo(90), modified_at: daysAgo(9),
      ...(dmarc.length > 1 ? { status: 'multiple-dmarc-reports' } : !dmarc.length ? { status: 'missing-dmarc-report' } : {}),
      records: {
        dmarc_records: [...some((r) => own(r) && r.name.startsWith('_dmarc.') && r.name !== `_dmarc.${zone.name}`), ...dmarc], spf_records: some((r) => (r.name === zone.name || own(r)) && r.content.includes('v=spf1')), bimi_records: [],
        dkim_records: some((r) => r.name.endsWith(`_domainkey.${zone.name}`)), cname_dmarc_records: [], cname_spf_records: [{ id: hex(`site ${zone.id}`), type: 'CNAME', name: zone.name, content: 'my-site.pages.dev', ttl: 1, resolved: [] }],
        cname_dkim_records: at(zone.id) === 0 ? [{ id: hex('dkim alias'), type: 'CNAME', name: `s1._domainkey.${zone.name}`, content: 's1.domainkey.newsletter.example.net', ttl: 1, resolved: [`"${LONG_KEY}"`] }] : [],
      },
    }));
  }
  if (is(`GET ${Z}/email/auth/spf/inspect`)) {
    const record = db.records.find((r) => r.id === q.get('id'));
    if (!record) return done(fail(404, 1002, 'DNS record not found'));
    return done(ok({
      domain: 'example.com', record: record.content, total_lookups: 9,
      components: [
        { type: 'INCLUDE', value: '_spf.example.net', result: 'pass', lookup_count: 4, nested: { domain: '_spf.example.net', record: 'v=spf1 ip4:192.0.2.0/24 include:old.example.net -all', total_lookups: 3, components: [{ type: 'IP4', value: '192.0.2.0/24', result: 'pass', lookup_count: 0 }, { type: 'INCLUDE', value: 'old.example.net', result: 'pass', lookup_count: 1 }, { type: 'ALL', result: 'fail', lookup_count: 0 }], errors: [{ code: 'spf_not_found', domain: 'old.example.net', message: 'no SPF record found' }] } },
        { type: 'MX', value: '', result: 'pass', lookup_count: 1 },
        { type: 'ALL', value: '', result: 'soft_fail', lookup_count: 0 },
      ],
    }));
  }
  return false;
}

const SENDERS = [['Example Mail', 12_400, 0.998, 0.997, 0.998, 41], ['Newsletter Service with a long company name', 2310, 0.97, 0.2, 0.97, 12], ['Example Hosting', 640, 0.31, 0.31, 0, 3], ['', 88, 0, 0, 0, 57]];

export function graphql(query, variables, db) {
  const day = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
  const days = variables.since && variables.until ? Math.round((Date.parse(variables.until.slice(0, 10)) - Date.parse(variables.since.slice(0, 10))) / DAY) + 1 : 0;
  const place = (rows) => ({ viewer: query.includes('zones(') ? { zones: [{ rows }] } : { accounts: [{ rows }] } });
  if (query.includes('EmailSendingCounts')) {
    // Days without mail have no row.
    return place(Array.from({ length: days }, (_, i) => i).filter((i) => i % 6 !== 5).flatMap((i) => [['delivered', 120 + ((i * 37) % 60)], ['deliveryFailed', (i * 5) % 9], ...(i % 4 ? [] : [['spamRejection', 2]])].filter(([, count]) => count).map(([status, count]) => ({ count, dimensions: { date: day(i), status } }))));
  }
  if (query.includes('EmailSendingReports')) return place([{ count: 2, dimensions: { date: day(1) } }, { count: 1, dimensions: { date: day(3) } }]);
  if (query.includes('DmarcReports')) {
    const row = ([sourceOrgName, n, dmarc, spf, dkim, ipCount], part = 1) => { const total = Math.round((n * days * part) / 30); return { sum: { totalMatchingMessages: total, dmarc: Math.round(total * dmarc), spfPass: Math.round(total * spf), dkimPass: Math.round(total * dkim) }, uniq: { ipCount }, dimensions: { sourceOrgName } }; };
    if (query.includes('sourceOrgName')) return place(SENDERS.map((s) => row(s)));
    return place(Array.from({ length: days }, (_, i) => i).filter((i) => i > 0).map((i) => { const total = 420 + ((i * 53) % 190); return { sum: { totalMatchingMessages: total, dmarc: Math.round(total * 0.94), spfPass: 0, dkimPass: 0 }, dimensions: { date: day(i) } }; }));
  }
  if (query.includes('EmailMessages')) {
    const event = (n, to, subject, status, minutes, extra = {}) => ({ datetime: new Date(Date.now() - minutes * 60_000).toISOString(), from: 'hello@mail.example.com', to, subject, status, eventType: 'newEmailSending', sendingDomain: 'mail.example.com', messageId: `<made-up-${n}@mail.example.com>`, sessionId: `session-${n}-${minutes}`, errorCause: '', errorDetail: '', dkim: 'pass', spf: 'pass', dmarc: 'pass', ...extra });
    const events = [
      ...(db.mail?.messages ?? []).map((x, i) => ({ ...event(`new-${i}`, x.to, x.subject, 'delivered', 0), ...x, text: undefined })),
      event(1, 'mia@example.net', 'Your receipt', 'delivered', 34),
      event(2, 'full-inbox@example.net', 'Your receipt', 'deliveryFailed', 60, { errorCause: 'softBounce', errorDetail: '452 4.2.2 The mailbox is full' }),
      event(2, 'full-inbox@example.net', 'Your receipt', 'deferred', 190, { errorCause: 'softBounce', errorDetail: '452 4.2.2 The mailbox is full. Trying again later' }),
      event(3, 'old.address.of.a.former.customer@mail.partner-with-a-long-name.example.net', 'A subject line that says in many words what the whole message is about', 'deliveryFailed', 700, { errorCause: 'hardBounce', errorDetail: '550 5.1.1 The email account that you tried to reach does not exist' }),
      event(4, 'lee@example.org', 'News for December', 'spamRejection', 1500, { errorCause: 'spam', errorDetail: 'The message looks like spam', dkim: '', spf: '', dmarc: '' }),
      event(5, 'anna@example.org', 'Sign-in code', 'delivered', 2900),
      event(6, 'sam@example.org', '', 'delivered', 4100),
    ];
    const rows = variables.ids ? events.filter((e) => variables.ids.includes(e.messageId)) : events;
    return { viewer: { accounts: [{ events: rows }] } };
  }
  return undefined;
}
