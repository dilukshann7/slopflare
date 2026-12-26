// Email security: messages with their details, releasing and moving them. The lists follow their definitions.
import { DETECTIONS, MESSAGES, PNG } from '../email-security.mjs';

export default async function ({ is, A, path, q, body, db, ok, fail, send }) {
  if (!path.includes('/email-security/')) return false;
  const s = (db.emailSecurity ??= { messages: structuredClone(MESSAGES), log: {}, bought: true });
  const done = (value) => { ok(value); return true; };
  const no = (status, code, message) => { fail(status, code, message); return true; };
  // How Cloudflare refuses accounts without the product is not documented, so this is a guess.
  if (!s.bought || !path.includes(db.accounts[0].id)) return no(404, 10404, 'Email Security is not enabled for this account');
  let m;
  const find = (id) => s.messages.find((x) => x.id === decodeURIComponent(id));
  const note = (id, operation, properties) => (s.log[id] ??= []).unshift({ operation, started_at: new Date().toISOString(), completed_at: new Date().toISOString(), status: 'OK', success: true, properties: { requested_by: 'ana@example.com', ...properties } });

  if (is(`GET ${A}/email-security/settings/domains`)) {
    const domain = (n, name, extra) => ({ id: `dddddddd-0000-4000-8000-00000000000${n}`, domain: name, created_at: MESSAGES.at(-1).sent_at, status: 'ACTIVE', spf_status: 'good', dmarc_status: 'good', inbox_provider: 'Google', allowed_delivery_modes: ['DIRECT'], emails_processed: { timestamp: MESSAGES[0].scanned_at, total_emails_processed: 18_420, total_emails_processed_previous: 17_105 }, ...extra });
    const all = [domain(1, 'example.com'), domain(2, 'finance.example.com', { spf_status: 'open', dmarc_status: 'none', inbox_provider: 'Microsoft', allowed_delivery_modes: ['API', 'RETRO_SCAN'], emails_processed: { timestamp: MESSAGES[0].scanned_at, total_emails_processed: 2204, total_emails_processed_previous: 0 } }), domain(3, 'example.net', { status: 'PENDING', emails_processed: null })];
    const per = Number(q.get('per_page') ?? 20), page = Number(q.get('page') ?? 1);
    ok(all.slice((page - 1) * per, page * per), { page, per_page: per, count: Math.min(per, all.length), total_count: all.length });
    return true;
  }
  if (is(`GET ${A}/email-security/analytics/monthly_report`)) {
    const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(); return [new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7), i]; });
    return done({ by_month: s.quiet ? {} : Object.fromEntries(months.filter(([, i]) => i !== 10).map(([month, i]) => [month, [['MALICIOUS', 61], ['MALICIOUS-BEC', 4], ['SUSPICIOUS', 38], ['SPOOF', 22], ['SPAM', 410], ['BULK', 690], ['NONE', 16_400]].map(([disposition, n]) => ({ disposition, total: Math.round(n * (i ? 1 : 0.8) * (1 + 0.3 * Math.sin(i * 1.7 + n))) }))])) });
  }
  if (is(`GET ${A}/email-security/submissions`)) {
    const rows = (s.submissions ??= MESSAGES.slice(0, 26).map((x, i) => ({ submission_id: `sub-${i}`, subject: x.subject, requested_at: x.scanned_at, requested_by: i % 3 ? 'noor@example.com' : 'ana@example.com', type: i % 3 ? 'User' : 'Team', original_disposition: i % 3 ? 'NONE' : x.final_disposition.replace('-BEC', ''), requested_disposition: i % 3 ? 'MALICIOUS' : 'NONE', outcome_disposition: i % 4 === 3 ? null : i % 4 ? 'SPAM' : i % 3 ? 'NONE' : x.final_disposition.replace('-BEC', ''), outcome: null, status: i % 4 === 3 ? 'in_review' : 'completed', customer_status: ['reviewed', 'escalated', 'unreviewed'][i % 3], escalated_by: i % 3 === 1 ? 'ana@example.com' : null })));
    const list = rows.filter((x) => (!q.get('type') || x.type.toUpperCase() === q.get('type')) && (!q.get('status') || x.customer_status === q.get('status')) && Date.parse(x.requested_at) >= Date.parse(q.get('start') ?? 0)), per = Number(q.get('per_page') ?? 20), page = Number(q.get('page') ?? 1);
    ok(list.slice((page - 1) * per, page * per), { page, per_page: per, count: list.length, total_count: list.length });
    return true;
  }
  if (is(`POST ${A}/email-security/submissions`)) {
    const [one] = body.messages, x = s.messages.find((y) => (body.type === 'reclassification' ? y.alert_id === one.alert_id : y.postfix_id === one.postfix_id));
    if (!x || !one.expected_disposition) return done({ results: [{ id: 'sub-x', accepted: false, error: 'The message was not found' }] });
    s.submissions?.unshift({ submission_id: `sub-new-${s.submissions.length}`, subject: x.subject, requested_at: new Date().toISOString(), requested_by: 'ana@example.com', type: 'Team', original_disposition: x.final_disposition, requested_disposition: one.expected_disposition, status: 'pending', customer_status: 'unreviewed' });
    note(x.id, 'SUBMISSION');
    return done({ results: [{ id: 'sub-new', accepted: true, error: null }] });
  }
  if (is(`GET ${A}/email-security/investigate`)) {
    if (s.slow) { send(202, { success: true, errors: [], messages: [], result: [], result_info: { count: 0, per_page: 0, page: 0, total_count: 0, next: null } }); return true; }
    const has = (x, text) => String(x ?? '').toLowerCase().includes(text.toLowerCase());
    const list = s.messages.filter((x) => Date.parse(x.scanned_at) >= Date.parse(q.get('start') ?? 0)
      && (q.get('detections_only') === 'false' || x.final_disposition !== 'NONE') && (!q.get('final_disposition') || x.final_disposition?.startsWith(q.get('final_disposition')))
      && (!q.get('delivery_status') || x.delivery_status.includes(q.get('delivery_status')))
      && (!q.get('query') || [x.subject, x.from, x.from_name, ...x.to].some((t) => has(t, q.get('query'))))).sort((a, b) => b.scanned_at.localeCompare(a.scanned_at));
    const per = Number(q.get('per_page') ?? 20), at = Number(q.get('cursor') ?? 0), rows = list.slice(at, at + per);
    send(200, { success: true, errors: [], messages: [], result: rows, result_info: { count: rows.length, per_page: per, page: 0, total_count: 0, next: at + per < list.length ? String(at + per) : null, previous: null } });
    return true;
  }
  if (is(`POST ${A}/email-security/investigate/release`)) {
    if (!Array.isArray(body?.ids) || !body.ids.length) return no(400, 10400, 'ids: at least one message is required');
    return done(body.ids.map((id) => {
      const x = find(id);
      if (!x?.is_quarantined) return { id, delivered: [], undelivered: [], failed: x?.to ?? [] };
      if (s.bounce) return { id, delivered: x.to.slice(1), undelivered: [], failed: x.to.slice(0, 1) };
      Object.assign(x, { is_quarantined: false, delivery_status: ['delivered'] });
      note(id, 'QUARANTINE_RELEASE');
      return { id, delivered: x.to, undelivered: [], failed: [] };
    }));
  }
  if ((m = is(`(GET|POST) ${A}/email-security/investigate/([^/]+)/(detections|action_log|preview|move|raw|trace)`))) {
    const id = decodeURIComponent(m[3]), x = find(m[3]);
    if (!x) return no(404, 10404, 'Message not found');
    if (m[4] === 'detections' && x.final_disposition === 'NONE') return done({ ...DETECTIONS, final_disposition: 'NONE', attachments: [], links: [], threat_categories: [], sender_info: { ip: '198.51.100.23', geo: 'LK', as_name: 'Example Mail' } });
    if (m[4] === 'detections') return done({ ...DETECTIONS, final_disposition: x.final_disposition, ...(x.final_disposition === 'SUSPICIOUS' ? { links: [] } : { attachments: [] }) });
    if (m[4] === 'action_log') return done(s.log[id] ?? []);
    if (m[4] === 'raw') return done({ raw: `From: ${x.from}\r\nTo: ${x.to.join(', ')}\r\nSubject: ${x.subject}\r\n\r\nThis text is made up.\r\n` });
    if (m[4] === 'trace') return done({ inbound: { pending: false, lines: [{ lineno: 1, logged_at: x.sent_at, message: `connect from mail.example.org[203.0.113.99]` }, { lineno: 2, logged_at: x.scanned_at, message: `from=<${x.from}>, size=48211, nrcpt=${x.to.length} (queue active)` }] }, outbound: { pending: x.is_quarantined, lines: x.is_quarantined ? [] : [{ lineno: 1, logged_at: x.scanned_at, message: `to=<${x.to[0]}>, relay=mail.example.com, status=sent (250 2.0.0 OK)` }] } });
    if (m[4] === 'preview') { note(id, 'PREVIEW'); return done({ screenshot: PNG }); }
    if (!['Inbox', 'JunkEmail', 'DeletedItems'].includes(body.destination)) return no(400, 10400, 'destination is not valid');
    if (s.unconnected) return done(x.to.map((recipient) => ({ success: false, recipient, status: 'Mailbox is not connected', destination: body.destination })));
    x.delivery_status = ['moved'];
    note(id, 'MOVE', { folder: body.destination });
    return done(x.to.map((recipient) => ({ success: true, recipient, status: 'OK', destination: body.destination })));
  }
  return false;
}
