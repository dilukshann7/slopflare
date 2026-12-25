// Browser Run, Cloudflare's data about domains and IP addresses, fine-tuned models and files to Markdown.
// Tests set `db.lookup` to { browser: 'refused' | 'busy' | 'spent' | 'slow', sessions: 'none', intel: 'refused' | 'spent' | 'noWhois', tunes: 'none' }.
import { crc32, deflateSync } from 'node:zlib';

const uuid = (hex, seed) => hex(seed).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');

/* ---------- Browser Run ---------- */

/** A picture of a made-up page. */
function picture(width, height, full) {
  const tall = full ? height * 3 : height, rows = Buffer.alloc((width * 3 + 1) * tall, 255);
  const box = (x, y, w, h, color) => { for (let r = Math.max(0, y); r < Math.min(tall, y + h); r++) for (let c = Math.max(0, x); c < Math.min(width, x + w); c++) rows.set(color, r * (width * 3 + 1) + 1 + c * 3); };
  const side = Math.round(width * 0.08), inner = width - side * 2;
  box(0, 0, width, 64, [22, 40, 58]);
  box(side, 24, 120, 16, [255, 255, 255]);
  box(0, 64, width, Math.round(height * 0.34), [226, 236, 241]);
  box(side, 110, Math.round(inner * 0.6), 34, [22, 40, 58]);
  box(side, 162, Math.round(inner * 0.45), 14, [120, 136, 150]);
  box(side, 200, 150, 40, [216, 96, 54]);
  for (let y = 64 + Math.round(height * 0.34) + 40, i = 0; y < tall - 60; y += 190, i++) for (let c = 0, n = width > 700 ? 3 : 1; c < n; c++) {
    const w = Math.round((inner - (n - 1) * 24) / n), x = side + c * (w + 24);
    box(x, y, w, 100, [[214, 226, 214], [236, 222, 204], [216, 218, 236]][(i + c) % 3]);
    box(x, y + 114, Math.round(w * 0.7), 12, [60, 74, 88]);
    box(x, y + 136, Math.round(w * 0.9), 8, [176, 186, 194]);
  }
  for (let r = 0; r < tall; r++) rows[r * (width * 3 + 1)] = 0;
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(tall, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const PDF = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
const FORMATS = new Set(['content', 'screenshot', 'markdown', 'accessibilityTree', 'pdf', 'links', 'scrape', 'json']);

function snapshot({ url, formats, viewport = { width: 1920, height: 1080 }, screenshotOptions = {} }) {
  const at = new URL(url), title = 'Garden tools that last';
  const made = {
    content: () => `<!DOCTYPE html>\n<html lang="en">\n  <head><title>${title}</title></head>\n  <body>\n    <h1>${title}</h1>\n    <p>Spades, rakes and shears with a repair service.</p>\n    <a href="${at.origin}/shop">Shop</a>\n    <a href="${at.origin}/repairs">Repairs</a>\n  </body>\n</html>\n`,
    markdown: () => `# ${title}\n\nSpades, rakes and shears with a repair service.\n\n- [Shop](${at.origin}/shop)\n- [Repairs](${at.origin}/repairs)\n`,
    links: () => ['/shop', '/shop/spades', '/repairs', '/about', '/shop'].map((p) => at.origin + p),
    screenshot: () => picture(viewport.width, viewport.height, screenshotOptions.fullPage).toString('base64'),
    pdf: () => Buffer.from(PDF).toString('base64'),
  };
  return { result: Object.fromEntries(formats.map((f) => [f, made[f]?.()])), meta: { status: at.pathname === '/missing' ? 404 : 200, title, finalUrl: url } };
}

/* ---------- Domains and IP addresses ---------- */

const RISKY = /^(login-)?account-check\./;
/** The score and a suspicion can speak of a risk that is on no list. */
const DOUBTFUL = /^parcel-desk\./, SUSPECTED = /^qzkvxw\./;
const category = (id, name, super_category_id) => ({ id, name, super_category_id });
const date = (daysAgo, n) => daysAgo(n).slice(0, 10);

function domainFacts(domain) {
  const bad = RISKY.test(domain), sub = domain.split('.').length > 2 && !bad, high = DOUBTFUL.test(domain) || SUSPECTED.test(domain);
  return {
    domain, application: {}, additional_information: { suspected_malware_family: SUSPECTED.test(domain) ? 'conficker' : '' }, risk_score: bad ? 0.94 : high ? 0.81 : 0.04, ...(bad || high ? {} : { popularity_rank: 48_213 }),
    content_categories: sub ? [] : [category(155, 'Technology', 26), category(122, 'Home & Garden', 18)], risk_types: bad ? [category(131, 'Phishing', 21)] : [], inherited_risk_types: [],
    inherited_content_categories: sub ? [category(155, 'Technology', 26)] : [], inherited_from: sub ? domain.slice(domain.indexOf('.') + 1) : '',
    resolves_to_refs: ['192.0.2.24', '198.51.100.7', '2001:db8:24::7'].map((value, i) => ({ id: `ipv4-addr--${i}`, value })),
  };
}

const whois = (domain, daysAgo) => ({
  domain, punycode: domain, extension: domain.split('.').pop(), found: true, registrar: 'Example Registrar, Inc.', registrant: '', registrant_org: 'Garden Tools Example Ltd', registrant_country: 'NL', created_date: daysAgo(5210), updated_date: daysAgo(122), expiration_date: daysAgo(-268),
  nameservers: ['ada.ns.example.net', 'lou.ns.example.net'], status: ['clienttransferprohibited', 'clientdeleteprohibited'], dnssec: true,
});

const NETWORK = { description: 'EXAMPLENET-HOSTING', country: 'NL', type: 'hosting_provider' };

/* ---------- Fine-tuned models ---------- */

function tunes(hex, daysAgo) {
  const MISTRAL = '@cf/mistral/mistral-7b-instruct-v0.2-lora', QWEN = '@cf/qwen/qwen2.5-coder-32b-instruct';
  const row = (name, model, description, days, files) => ({ id: uuid(hex, `tune ${name}`), name, model, description, created_at: daysAgo(days), modified_at: daysAgo(days), public: false, files });
  return [
    row('support-answers', MISTRAL, 'Answers to customers in our tone', 64, ['adapter_config.json', 'adapter_model.safetensors']),
    row('product-texts-2026', MISTRAL, 'Short product descriptions for the shop', 12, ['adapter_config.json']),
    row('commit-messages', QWEN, '', 3, []),
  ];
}
const PUBLIC = [['cf-public-magicoder', 'Coding tasks in multiple languages'], ['cf-public-jigsaw-classification', 'Toxic comment classification'], ['cf-public-cnn-summarization', 'Article summarization']];
const shown = ({ files, ...row }) => row;

const SUPPORTED = { pdf: 'application/pdf', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif', bmp: 'image/bmp', html: 'text/html', htm: 'text/html', xml: 'application/xml', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ods: 'application/vnd.oasis.opendocument.spreadsheet', odt: 'application/vnd.oasis.opendocument.text', csv: 'text/csv', numbers: 'application/vnd.apple.numbers' };

export default async function ({ is, A, q, body, raw, headers, db, ok, fail, send, hex, daysAgo }) {
  const state = (db.lookup ??= {});
  let m;

  if (is(`(GET|POST|DELETE) ${A}/browser-run/.*`) && state.browser === 'refused') return fail(403, 10000, 'Authentication error'), true;
  if (is(`POST ${A}/browser-run/snapshot`)) {
    if (state.browser === 'busy') return fail(429, 2001, 'Rate limit exceeded'), true;
    if (state.browser === 'spent') return fail(429, 429, 'Error processing the request: Unable to create new browser: code: 429: message: Browser time limit exceeded for today'), true;
    if (state.browser === 'slow') return fail(422, 6002, 'TimeoutError: Navigation timeout of 30000 ms exceeded'), true;
    if (!body?.url || !Array.isArray(body.formats) || new Set(body.formats).size < 2 || !body.formats.every((f) => FORMATS.has(f))) return fail(400, 7001, 'formats: choose at least two different formats'), true;
    send(200, { success: true, errors: [], ...snapshot(body) });
    return true;
  }
  const sessions = (state.open ??= state.sessions === 'none' ? [] : [
    { sessionId: uuid(hex, 'browser 1'), startTime: Date.now() - 95_000, lastUpdated: Date.now() - 3000, connectionId: uuid(hex, 'connection 1'), connectionStartTime: Date.now() - 95_000, webSocketDebuggerUrl: 'wss://example.com/devtools?jwt=made-up' },
    { sessionId: uuid(hex, 'browser 2'), startTime: Date.now() - 610_000, lastUpdated: Date.now() - 44_000, webSocketDebuggerUrl: 'wss://example.com/devtools?jwt=made-up' },
  ]);
  // This list comes without the usual envelope.
  if (is(`GET ${A}/browser-run/devtools/session`)) return send(200, sessions), true;
  if ((m = is(`DELETE ${A}/browser-run/devtools/browser/([\\w-]+)`))) {
    const at = sessions.findIndex((s) => s.sessionId === m[2]);
    if (at < 0) return fail(404, 6003, 'Session not found'), true;
    sessions.splice(at, 1);
    return send(200, { status: 'closing' }), true;
  }

  if (is(`GET ${A}/intel/.*`)) {
    if (state.intel === 'refused') return fail(403, 10000, 'Authentication error'), true;
    if (state.intel === 'spent') return fail(429, 1001, 'You have used all requests of this month'), true;
  }
  if (is(`GET ${A}/intel/domain`)) return ok(domainFacts(q.get('domain'))), true;
  if (is(`GET ${A}/intel/whois`)) {
    const domain = q.get('domain');
    if (state.intel === 'noWhois') return fail(400, 1002, 'WHOIS is not part of your plan'), true;
    return ok(domain.split('.').length > 2 ? { domain, punycode: domain, extension: '', found: false, registrar: '', registrant: '', nameservers: [], dnssec: false } : whois(domain, daysAgo)), true;
  }
  if (is(`GET ${A}/intel/domain-history`)) return ok([{ domain: q.get('domain'), categorizations: [{ categories: [{ id: 122, name: 'Home & Garden' }], start: date(daysAgo, 2100), end: date(daysAgo, 410) }, { categories: [{ id: 155, name: 'Technology' }, { id: 122, name: 'Home & Garden' }], start: date(daysAgo, 410) }] }]), true;
  if (is(`GET ${A}/intel/ip`)) {
    const ip = q.get('ipv4') ?? q.get('ipv6'), bad = ip === '203.0.113.66';
    return ok([{ ip, belongs_to_ref: { id: 'autonomous-system--1', value: '64500', ...NETWORK }, risk_types: bad ? [category(80, 'Command and Control & Botnet', 21)] : [], ptr_lookup: { ptr_domains: ip.includes('.') ? [`host-${ip.replaceAll('.', '-')}.example.net`] : [] } }]), true;
  }
  if (is(`GET ${A}/intel/dns`)) {
    const page = Number(q.get('page') ?? 1), per = Number(q.get('per_page') ?? 20), total = 73;
    const all = Array.from({ length: total }, (_, i) => ({ hostname: i ? `shop-${i}.example.org` : 'www.example.com', first_seen: date(daysAgo, 29 - (i % 20)), last_seen: date(daysAgo, i % 3) }));
    return ok({ count: total, page, per_page: per, reverse_records: all.slice((page - 1) * per, page * per) }), true;
  }
  if ((m = is(`GET ${A}/intel/asn/(\\d+)`))) return ok({ asn: Number(m[2]), ...NETWORK }), true;
  if ((m = is(`GET ${A}/intel/asn/(\\d+)/subnets`))) {
    const subnets = Array.from({ length: 118 }, (_, i) => (i < 100 ? `198.51.100.${i * 2}/31` : `2001:db8:${(i - 99).toString(16)}::/48`));
    return send(200, { asn: Number(m[2]), count: 164, ip_count_total: 262_144, page: 1, per_page: 118, subnets }), true;
  }

  const own = (state.list ??= state.tunes === 'none' ? [] : tunes(hex, daysAgo));
  // The documentation shows this list inside another one.
  if (is(`GET ${A}/ai/finetunes`)) return ok([own.map(shown)]), true;
  if (is(`GET ${A}/ai/finetunes/public`)) return ok(PUBLIC.map(([name, description]) => ({ id: uuid(hex, name), name, model: '@cf/mistral/mistral-7b-instruct-v0.1', description, created_at: daysAgo(620), modified_at: daysAgo(620), public: true }))), true;
  if (is(`POST ${A}/ai/finetunes`)) {
    if (!body?.name || !body.model) return fail(400, 5006, 'name and model are required'), true;
    if (own.some((t) => t.name === body.name)) return fail(400, 5007, 'A finetune with this name already exists'), true;
    const row = { id: uuid(hex, `tune ${body.name}`), name: body.name, model: body.model, description: body.description ?? '', created_at: daysAgo(0), modified_at: daysAgo(0), public: false, files: [] };
    own.push(row);
    return ok(shown(row)), true;
  }
  if ((m = is(`DELETE ${A}/ai/finetunes/([\\w-]+)`))) {
    const at = own.findIndex((t) => t.id === m[2]);
    if (at < 0) return fail(404, 5008, 'Finetune not found'), true;
    const [row] = own.splice(at, 1);
    return ok({ id: row.id, name: row.name }), true;
  }
  if ((m = is(`GET ${A}/ai/finetunes/([\\w-]+)/finetune-assets/([\\w.]+)`))) {
    if (!own.find((t) => t.id === m[2])?.files.includes(m[3])) return fail(404, 5009, 'Asset not found'), true;
    return ok({ file_name: m[3], file_url: 'https://example.com/made-up?X-Amz-Signature=made-up' }), true;
  }
  const form = /^multipart\/form-data/.test(headers['content-type'] ?? '') && is(`POST ${A}/ai/(tomarkdown|finetunes/[\\w-]+/finetune-assets)`) ? await new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData() : undefined;
  if ((m = is(`POST ${A}/ai/finetunes/([\\w-]+)/finetune-assets`))) {
    const tune = own.find((t) => t.id === m[2]), name = form?.get('file_name');
    if (!tune || typeof form?.get('file') === 'string' || !['adapter_config.json', 'adapter_model.safetensors'].includes(name)) return fail(400, 5010, 'file and file_name are required'), true;
    tune.files.push(name);
    return ok({ id: uuid(hex, `${tune.id} ${name}`), bucket_name: 'finetunes', file_name: name, finetune_id: tune.id }), true;
  }
  if (is(`GET ${A}/ai/tomarkdown/supported`)) return ok(Object.entries(SUPPORTED).map(([e, mimeType]) => ({ extension: `.${e}`, mimeType }))), true;
  if (is(`POST ${A}/ai/tomarkdown`)) {
    const files = (form?.getAll('files') ?? []).filter((f) => typeof f !== 'string');
    if (!files.length) return fail(400, 5011, 'No files were sent'), true;
    return ok(files.map((f) => (/broken/.test(f.name) ? { id: hex(f.name), name: f.name, mimeType: f.type, format: 'error', error: 'The file could not be parsed' } : { id: hex(f.name), name: f.name, mimeType: f.type, format: 'markdown', tokens: 42, data: `# ${f.name}\n\nThis text was in the file.\n` }))), true;
  }
  return false;
}
