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

  if (is(`GET ${A}/email-security/settings/domains`)) return done([{ id: 1, domain: 'example.com', created_at: MESSAGES.at(-1).sent_at }]);
  if (is(`GET ${A}/email-security/investigate`)) {
    if (s.slow) { send(202, { success: true, errors: [], messages: [], result: [], result_info: { count: 0, per_page: 0, page: 0, total_count: 0, next: null } }); return true; }
    const has = (x, text) => String(x ?? '').toLowerCase().includes(text.toLowerCase());
    const list = s.messages.filter((x) => Date.parse(x.scanned_at) >= Date.parse(q.get('start') ?? 0)
      && (!q.get('final_disposition') || x.final_disposition?.startsWith(q.get('final_disposition')))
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
  if ((m = is(`(GET|POST) ${A}/email-security/investigate/([^/]+)/(detections|action_log|preview|move)`))) {
    const id = decodeURIComponent(m[3]), x = find(m[3]);
    if (!x) return no(404, 10404, 'Message not found');
    if (m[4] === 'detections') return done({ ...DETECTIONS, final_disposition: x.final_disposition, ...(x.final_disposition === 'SUSPICIOUS' ? { links: [] } : { attachments: [] }) });
    if (m[4] === 'action_log') return done(s.log[id] ?? []);
    if (m[4] === 'preview') { note(id, 'PREVIEW'); return done({ screenshot: PNG }); }
    if (!['Inbox', 'JunkEmail', 'DeletedItems'].includes(body.destination)) return no(400, 10400, 'destination is not valid');
    if (s.unconnected) return done(x.to.map((recipient) => ({ success: false, recipient, status: 'Mailbox is not connected', destination: body.destination })));
    x.delivery_status = ['moved'];
    note(id, 'MOVE', { folder: body.destination });
    return done(x.to.map((recipient) => ({ success: true, recipient, status: 'OK', destination: body.destination })));
  }
  return false;
}
