// The account itself: what it costs, how it is paid, its API tokens, its settings and the person who uses it.
import { ME } from '../members.mjs';
import { ACCOUNT_GROUPS, ACCOUNT_TOKENS, APP_TOKEN, GROUPS, OWN_TOKENS } from '../tokens.mjs';
import { SEEDS } from '../seeds.mjs';

const DAY = 86_400_000;
const today = () => Math.floor(Date.now() / DAY) * DAY, iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z'), dateOf = (t) => iso(t).slice(0, 10);
const wave = (i, base, seed) => base * (1 + 0.3 * Math.sin((i + seed) / 2.1) + 0.16 * Math.sin((i * seed) / 1.3));

/* ---------- Usage ---------- */

/** Started about 23 days ago, on a day that every month has. */
const anchor = () => { let day = today() - 23 * DAY; while (new Date(day).getUTCDate() > 28) day -= DAY; return day; };
const monthsBefore = (t, n) => { const d = new Date(t), first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n + 1, 0)).getUTCDate(); return first + (Math.min(d.getUTCDate(), last) - 1) * DAY; };
const PRODUCTS = [
  ['Workers', 'Workers Standard Requests', 'requests', 1_900_000, 10e6, 0.3 / 1e6], ['Workers', 'Workers Standard CPU Time', 'ms', 5_100_000, 30e6, 0.02 / 1e6],
  ['R2', 'R2 Standard Storage', 'GB-months', 13.4, 10, 0.015], ['R2', 'R2 Class A Operations', 'operations', 61_000, 1e6, 4.5 / 1e6],
  ['Stream', 'Stream Minutes Delivered', 'minutes', 640, 0, 0.001], ['Images', 'Images Transformations', 'transformations', 140, 5000, 0.0005],
  ['Argo', 'Argo Smart Routing', 'GB', 3.1, 1, 0.1, 'example.com'], ['Load Balancing', 'Load Balancing Queries', '', 41_000, 5e5, 1e-6, 'example.net'],
];
function charges(start, end, account, growth) {
  const rows = [];
  for (const [n, [family, name, unit, base, free, price, zone]] of PRODUCTS.entries()) {
    let used = 0, cost = 0;
    for (let i = 0, day = start; day < end; i++, day += DAY) {
      const amount = Number((wave(i, base, n + 2) * growth).toFixed(unit === 'GB' || unit === 'GB-months' ? 2 : 0)), priced = Math.round(Math.max(0, used + amount - free) - Math.max(0, used - free));
      used += amount;
      cost += priced * price;
      rows.push({
        BilledCost: priced * price, BillingAccountId: account, BillingAccountName: 'Acme Test Lab', BillingCurrency: 'USD', BillingPeriodStart: iso(start), ChargeCategory: 'Usage', ChargeClass: null, ChargeDescription: `${name} measured in ${unit || 'Count'}`, ChargePeriodStart: iso(day), ChargePeriodEnd: iso(day + DAY),
        ConsumedQuantity: amount, ConsumedUnit: unit, ContractedCost: priced * price, CumulatedContractedCost: cost, CumulatedPricingQuantity: Math.max(0, Math.round(used - free)), EffectiveCost: priced * price, ListCost: priced * price, PricingQuantity: priced, PricingUnit: unit || 'Count', ServiceFamilyName: family, ServiceName: name, SubscriptionId: 'SUBSCRIPTION1', ZoneId: null, ZoneName: zone ?? null,
      });
    }
  }
  return rows;
}

/* ---------- Tokens ---------- */

const KEYS = ['id', 'name', 'policies', 'condition', 'expires_on', 'not_before', 'status'];
const RANGE = /^[0-9a-f:.]+\/\d{1,3}$/i;
/** As strict as Cloudflare's schema, so that a wrong request does not look like it worked. */
function wrongWith(body, groups) {
  const strange = Object.keys(body ?? {}).filter((k) => !KEYS.includes(k));
  if (strange.length) return `unknown field ${strange[0]}`;
  if (typeof body.name !== 'string' || !body.name || body.name.length > 120) return 'name must have 1 to 120 characters';
  if (!Array.isArray(body.policies) || !body.policies.length) return 'policies must not be empty';
  for (const p of body.policies) {
    if (!['allow', 'deny'].includes(p.effect) || !p.permission_groups?.length || !Object.keys(p.resources ?? {}).length) return 'a policy needs an effect, permission groups and resources';
    const found = p.permission_groups.map((g) => groups.find((x) => x.id === g.id));
    if (found.some((g) => !g)) return 'permission group not found';
    if (found.some((g) => !g.is_selectable)) return 'you may not give this permission';
    const zones = Object.entries(p.resources).every(([key, value]) => key.startsWith('com.cloudflare.api.account.zone.') || (value && typeof value === 'object'));
    const scope = Object.keys(p.resources)[0].startsWith('com.cloudflare.api.user.') ? 'com.cloudflare.api.user' : zones ? 'com.cloudflare.api.account.zone' : 'com.cloudflare.api.account';
    if (found.some((g) => !g.scopes.includes(scope))) return 'a permission group does not fit the resources';
  }
  const { in: allowed = [], not_in: blocked = [] } = body.condition?.request_ip ?? body.condition?.['request.ip'] ?? {};
  if ([...allowed, ...blocked].some((a) => !RANGE.test(a))) return 'request_ip must be in CIDR notation';
  if (body.expires_on !== undefined && !(Date.parse(body.expires_on) > Date.now())) return 'expires_on must be in the future';
  if (body.status !== undefined && !['active', 'disabled'].includes(body.status)) return 'status is not valid';
  return null;
}
const named = (policies, groups, hex) => policies.map((p, i) => ({ ...p, id: p.id ?? hex(`policy ${i} ${JSON.stringify(p.resources)}`), permission_groups: p.permission_groups.map(({ id }) => ({ id, name: groups.find((g) => g.id === id).name })) }));

/* ---------- The person ---------- */

const PERSON = { ...ME, telephone: '+1 202 555 0100', country: 'LK', zipcode: '00100', two_factor_authentication_enabled: true, suspended: false };
const PROFILE = { first_name: 'Ana', last_name: 'Example', company: 'Acme Test Lab', address: '12 Sample Street', address2: 'Floor 3', city: 'Colombo', state: '', zipcode: '00100', country: 'LK', primary_email: 'billing@example.com', vat: 'LK000000000', card_number: '0000 0000 0000 0000', validation_code: '000', payment_nonce: 'made-up-nonce' };

export default async function ({ is, A, path, q, body, headers, db, ok, fail, paged, bytes, hex, daysAgo }) {
  const s = (db.account ??= { user: structuredClone(PERSON), account: structuredClone(ACCOUNT_TOKENS), own: structuredClone(OWN_TOKENS), made: 0, memberships: [
    { id: hex('membership 1'), status: 'accepted', account: { id: db.accounts[0].id, name: db.accounts[0].name }, roles: ['Super Administrator - All Privileges'] },
    { id: hex('membership 2'), status: 'accepted', account: { id: db.accounts[1].id, name: db.accounts[1].name }, roles: ['Administrator Read Only', 'Billing'] },
    { id: hex('membership 3'), status: 'pending', account: { id: hex('partner'), name: 'Partner Shop' }, roles: ['Domain DNS'] },
  ] });
  const done = (value, info) => { ok(value, info); return true; }, no = (status, code, message) => { fail(status, code, message); return true; };
  let m;

  /* Costs */
  if ((m = is(`GET ${A}/billable-usage/info`))) return done(m[1] === db.accounts[0].id && !s.contract ? { covered: true, subscriptions: [{ id: 'SUBSCRIPTION1', start_timestamp: iso(monthsBefore(anchor(), 7)), billing_cycle_anchor_timestamp: iso(monthsBefore(anchor(), 7)) }] } : { covered: false, subscriptions: [] });
  if ((m = is(`GET ${A}/billable-usage`))) {
    if (m[1] !== db.accounts[0].id || s.contract || s.unused) return done([]);
    const from = q.get('from'), to = q.get('to');
    if (!from && !to) return done(charges(anchor(), today(), m[1], 1));
    // Without the day on which a period starts, Cloudflare answers with nothing.
    for (let n = 0; n <= 7; n++) { const start = monthsBefore(anchor(), n); if (dateOf(start) >= from && dateOf(start) <= to) return done(charges(start, n ? monthsBefore(anchor(), n - 1) : today(), m[1], 1 - n * 0.06)); }
    return done([]);
  }
  const bills = () => { if (!db.products.has('billing/history')) db.products.set('billing/history', structuredClone(SEEDS['billing/bills'])); return db.products.get('billing/history'); };
  const mine = (id) => id === db.accounts[0].id;
  if ((m = is(`GET ${A}/billing/unpaid-invoice`))) return done({ invoices: mine(m[1]) && !s.paid ? bills().filter((b) => b.amount_to_pay > 0) : [] });
  if ((m = is(`GET ${A}/billing/bad-debt`))) return done(mine(m[1]) && s.debt ? s.debt : { already_paid: 0, bad_debt_status: '', invoices: [], total_debt_amount: 0 });
  if ((m = is(`GET ${A}/billing/history`))) { paged(mine(m[1]) ? bills() : []); return true; }
  if ((m = is(`GET ${A}/receipts/(\\w+)/pdf`))) {
    if (s.noReceipts || !bills().some((b) => b.receipt_id === m[2])) return no(403, 10000, 'Authentication error');
    bytes(Buffer.from('%PDF-1.4\n% A made-up receipt\n%%EOF\n'), 'application/pdf');
    return true;
  }
  if ((m = is(`GET ${A}/billing/profile`))) return done(mine(m[1]) ? { ...PROFILE, next_bill_date: daysAgo(-7) } : {});
  if ((m = is(`GET ${A}/payment-methods`))) {
    const soon = new Date(Date.now() + (s.cardEnds ?? 290) * DAY), methods = [{ id: hex('card'), type: 'CREDIT_CARD', last_four: '4242', expiration_date: `${String(soon.getUTCMonth() + 1).padStart(2, '0')}/${soon.getUTCFullYear()}`, default: true, payment_nonce: 'made-up-nonce', address: '12 Sample Street' }, { id: hex('paypal'), type: 'PAYPAL', payment_email: 'billing@example.com', default: false }];
    paged(mine(m[1]) ? methods : []);
    return true;
  }
  if ((m = is(`GET ${A}/billing/credits`))) return done(mine(m[1]) ? { eligible: true, has_record: true, currency: 'USD', original_amount_cents: 25_000, confirmed_balance_cents: 18_240, percent_consumed: 27, valid_from: daysAgo(90), valid_to: daysAgo(-275), days_remaining: 275 } : { eligible: false, has_record: false });

  /* API tokens. A token of an account cannot see those of a person. */
  const auth = headers.authorization?.slice(7);
  if (is('GET /user/tokens/verify') && s.shared) return no(401, 1000, 'Invalid API Token');
  if (is(`GET ${A}/tokens/verify`)) return s.shared ? done({ id: s.account[0].id, status: 'active' }) : no(401, 1000, 'Invalid API Token');
  if (s.shared && /^\/(user|memberships)(\/|$)/.test(path)) return no(403, 9109, 'Unauthorized to access requested resource');
  if ((m = is(`GET (?:${A}|/user)/tokens/permission_groups`))) return done(m[1] ? ACCOUNT_GROUPS : GROUPS);
  if ((m = is(`(GET|POST|PUT|DELETE) (?:${A}|(/user))/tokens(?:/([0-9a-f]{32}))?(/value)?`))) {
    const [, verb, account, , id, value] = m, list = account ? s.account : s.own, groups = account ? ACCOUNT_GROUPS : GROUPS;
    if (account && !mine(account)) return verb === 'GET' && !id ? (paged([]), true) : no(404, 1003, 'Token not found');
    if (!account && s.noOwn) return no(403, 9109, 'Unauthorized to access requested resource');
    const secret = () => `${account ? 'cfat' : 'cfut'}_${hex(`secret ${++s.made}`)}${hex(`more ${s.made}`).slice(0, 16)}`;
    if (!id) {
      if (verb === 'GET') { paged(list.filter((t) => t.status !== 'expired' || q.get('include_expired') === 'true')); return true; }
      if (verb !== 'POST') return false;
      const wrong = wrongWith(body, groups);
      if (wrong) return no(400, 1001, `Invalid request: ${wrong}`);
      const text = secret(), { condition, ...rest } = body, made = { id: hex(`made ${s.made}`), status: 'active', issued_on: daysAgo(0), modified_on: daysAgo(0), creator_email_at_creation: ME.email, token_prefix: text.slice(0, 4), token_suffix: text.slice(-4), ...rest, ...(condition && !s.losesLimits && { condition }), policies: named(body.policies, groups, hex) };
      list.unshift(made);
      return done({ ...made, value: text });
    }
    const found = list.find((t) => t.id === id);
    if (!found) return no(404, 1003, 'Token not found');
    // The app itself uses this one.
    const own = found.id === (s.shared ? s.account[0].id : APP_TOKEN);
    if (value) {
      if (verb !== 'PUT') return false;
      const text = secret();
      Object.assign(found, { token_prefix: text.slice(0, 4), token_suffix: text.slice(-4), modified_on: daysAgo(0) });
      if (own) { db.logins[text] = db.logins[auth]; delete db.logins[auth]; }
      return done(text);
    }
    if (verb === 'GET') return done(found);
    if (verb === 'DELETE') { list.splice(list.indexOf(found), 1); if (own) delete db.logins[auth]; return done({ id }); }
    if (verb !== 'PUT') return false;
    const wrong = wrongWith(body, groups);
    if (wrong) return no(400, 1001, `Invalid request: ${wrong}`);
    // PUT replaces: whatever the app forgets to send is gone.
    for (const k of ['condition', 'expires_on', 'not_before']) delete found[k];
    Object.assign(found, body, { status: body.status ?? 'active', modified_on: daysAgo(0), policies: named(body.policies, groups, hex) });
    return done(found);
  }

  /* The account */
  if ((m = is(`(GET|PUT) ${A}`))) {
    const account = db.accounts.find((a) => a.id === m[2]);
    if (!account) return no(404, 1003, 'Account not found');
    account.created_on ??= daysAgo(1460);
    account.settings ??= { enforce_twofactor: false, abuse_contact_email: null };
    if (m[1] === 'GET') return done(account);
    if (body.id !== account.id || !body.name || !body.type) return no(400, 1001, 'Invalid request: id, name and type are required');
    if (Buffer.byteLength(body.name) > 65) return no(400, 1001, 'Invalid request: the name is too long');
    if (Object.values(body.settings ?? {}).includes(null)) return no(400, 1001, 'Invalid request: settings may not be null');
    if (!s.stubborn) { account.name = body.name; account.settings = body.settings ?? {}; }
    return done(account);
  }

  /* The person */
  if (is('GET /user')) return db.iam?.anonymous ? false : done(s.user);
  if (is('PATCH /user')) {
    if (Object.keys(body).some((k) => !['first_name', 'last_name', 'telephone', 'country', 'zipcode'].includes(k))) return no(400, 1001, 'Invalid request: unknown field');
    return done(Object.assign(s.user, body));
  }
  if (is('GET /memberships')) { paged(s.memberships.filter((x) => !q.get('status') || x.status === q.get('status'))); return true; }
  if ((m = is('(PUT|DELETE) /memberships/(\\w+)'))) {
    const found = s.memberships.find((x) => x.id === m[2]);
    if (!found) return no(404, 1003, 'Membership not found');
    if (m[1] === 'DELETE') { s.memberships = s.memberships.filter((x) => x !== found); return done({ id: found.id }); }
    if (!['accepted', 'rejected'].includes(body.status)) return no(400, 1001, 'Invalid request: status is not valid');
    found.status = body.status;
    return done(found);
  }
  return false;
}
