/** Made-up mail that Email security held back, and the lists that decide about it. */
import { createHash } from 'node:crypto';

const uuid = (seed) => createHash('md5').update(`mail ${seed}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const ahead = (days) => ago(-days);

const MAIL = [
  ['Your mailbox is full, sign in to keep your messages', 'IT Service Desk', 'support@examp1e.example', ['noor@example.com'], 'MALICIOUS', 'quarantined', ['Credential harvester', 'Link to a look-alike site'], ['Credential Harvester'], ['fail', 'none', 'fail'], 0.1],
  ['Urgent payment today, please keep this between us', 'Ana Example', 'ana.example@mail.example.org', ['accounts-payable-shared-mailbox@finance.example.com'], 'MALICIOUS-BEC', 'quarantined', ['Name of a protected person with another address'], ['Business Email Compromise'], ['pass', 'none', 'none'], 0.6],
  ['Rechnung 2026-1187', 'Buchhaltung', 'invoice@supplier.example.net', ['accounts-payable-shared-mailbox@finance.example.com', 'kit@example.net'], 'SUSPICIOUS', 'quarantined', ['Attachment with a password', 'New sender'], ['Suspicious Attachment'], ['pass', 'pass', 'none'], 1.2],
  ['Document shared with you: Salary review', 'HR', 'hr@example.com', ['noor@example.com', 'kit@example.net', 'sam@example.net'], 'SPOOF', 'delivered', ['Sender is one of your own domains, but SPF and DKIM fail'], [], ['fail', 'fail', 'fail'], 2.4],
  ['Last chance: 70 % off everything', 'Deals of the week', 'news@deals.example.org', ['kit@example.net'], 'SPAM', 'delivered', ['Known advertising'], [], ['pass', 'pass', 'pass'], 3],
  ['The platform newsletter for October with all the talks, recordings and slides from the conference', 'Platform weekly', 'weekly@newsletter.example.org', ['noor@example.com'], 'BULK', 'quarantined', ['Mass mail'], [], ['pass', 'pass', 'pass'], 4.5],
  ['', '', 'no-reply@parcel.example.net', ['sam@example.net'], 'MALICIOUS', 'moved', ['Malware link'], ['Malware'], ['none', 'none', 'none'], 6],
  ['Minutes of Monday’s meeting', 'Kit Sample', 'kit@example.net', ['noor@example.com'], 'NONE', 'delivered', [], [], ['pass', 'pass', 'pass'], 0.3],
];
export const MESSAGES = [...Array(34)].map((_, i) => {
  const [subject, from_name, from, to, final_disposition, status, detection_reasons, threat_categories, [spf, dkim, dmarc], days] = MAIL[i % MAIL.length];
  const round = Math.floor(i / MAIL.length), at = ago(days + round * 4.3);
  const postfix_id = `4N${createHash('md5').update(`postfix ${i}`).digest('base64url').slice(0, 14)}`;
  return {
    alert_id: final_disposition === 'NONE' ? null : `alert-${i}`, message_id: `<${i}.made-up@mail.example.org>`, id: `${postfix_id}-${at.slice(0, 19)}-${10_000_000 + i}`, postfix_id, subject: round && subject ? `${subject} (${round + 1})` : subject || null, from, from_name: from_name || null, to, to_name: [], client_recipients: to, envelope_from: from, replyto: i % 7 === 1 ? 'ana.example@pay.example.org' : null,
    final_disposition, delivery_status: [status], is_quarantined: status === 'quarantined', is_phish_submission: false, sent_at: at, scanned_at: at, ts: at, detection_reasons, threat_categories, validation: { spf, dkim, dmarc, comment: null }, properties: {}, post_delivery_operations: [], action_log: [],
  };
});

export const DETECTIONS = {
  action: 'QUARANTINED', headers: [], validation: {}, findings: [],
  // The second name has a mark that turns its end around, so that a program looks like a PDF file.
  attachments: [{ filename: 'Rechnung-2026-1187.zip', content_type: 'application/zip', size: 48_211, detection: 'SUSPICIOUS', encrypted: true }, { filename: 'Rechnung-\u202efdp.exe', content_type: 'application/octet-stream', size: 91_204, detection: 'MALICIOUS', encrypted: false }],
  links: [{ href: 'https://login.examp1e.example/session?next=mailbox&id=9f31c2', text: 'Keep my messages' }, { href: 'http://203.0.113.99/update', text: null }],
  sender_info: { ip: '203.0.113.99', geo: 'NL', as_name: 'Example Hosting B.V.', as_number: 64_500, pld: 'examp1e.example' }, threat_categories: [{ id: 1, name: 'Credential Harvester', description: 'The message leads to a page that asks for a password.' }],
};
/** A small picture, as a stand-in for the message. */
export const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const dated = (days) => ({ created_at: ago(days), modified_at: ago(days), last_modified: ago(days) });
const allow = (n, pattern, pattern_type, extra, days) => ({ id: uuid(`allow ${n}`), pattern, pattern_type, is_regex: false, is_trusted_sender: false, is_acceptable_sender: true, is_exempt_recipient: false, verify_sender: true, comments: null, expires_at: null, ...dated(days), ...extra });
const block = (n, pattern, pattern_type, extra, days) => ({ id: uuid(`block ${n}`), pattern, pattern_type, is_regex: false, comments: null, expires_at: null, ...dated(days), ...extra });
export const LISTS = {
  allowed: [
    allow(1, 'weekly@newsletter.example.org', 'EMAIL', { comments: 'Newsletter of the platform team' }, 90),
    allow(2, 'training.example.net', 'DOMAIN', { is_trusted_sender: true, is_acceptable_sender: false, comments: 'Training with made-up attacks', expires_at: ahead(12) }, 18),
    allow(3, '203.0.113.0/28', 'IP', { verify_sender: false, comments: 'Printers that send scans' }, 400),
    allow(4, '.*@docs\\.example\\.org', 'EMAIL', { is_regex: true }, 60),
    allow(5, 'abuse@example.com', 'EMAIL', { is_exempt_recipient: true, is_acceptable_sender: false, comments: 'Gets reports about bad mail' }, 500),
  ],
  blocked: [
    block(1, 'news@deals.example.org', 'EMAIL', {}, 3), block(2, 'examp1e.example', 'DOMAIN', { comments: 'Looks like our domain' }, 25),
    block(3, '198.51.100.44', 'IP', { expires_at: ago(4) }, 95), block(4, '.*@.*\\.lottery\\.example', 'EMAIL', { is_regex: true, comments: 'All lottery mail' }, 300),
  ],
  domains: [
    { id: uuid('domain 1'), pattern: 'partners.example', is_regex: false, is_similarity: true, is_recent: false, comments: 'Sales partner', ...dated(45) },
    { id: uuid('domain 2'), pattern: 'new-shop.example.org', is_regex: false, is_similarity: false, is_recent: true, comments: null, ...dated(6) },
  ],
  names: [
    { id: 101, name: 'Ana Example', email: 'ana@example.com', is_email_regex: false, provenance: 'A1S_INTERNAL', directory_id: null, comments: 'Managing director', ...dated(200) },
    { id: 102, name: 'Noor Sample', email: 'noor@example.com', is_email_regex: false, provenance: 'SNOOPY-AZURE_AD', directory_id: 7, comments: null, ...dated(120) },
    { id: 103, name: 'Maximiliane von und zu Beispielhausen', email: 'maximiliane.von-und-zu-beispielhausen@consulting.example.net', is_email_regex: false, provenance: 'A1S_INTERNAL', directory_id: null, comments: null, ...dated(33) },
  ],
};
