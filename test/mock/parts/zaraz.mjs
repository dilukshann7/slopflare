// Zaraz: one document per domain that every change replaces. As strict as Cloudflare's schema, and a
// little stricter: it notices when a property that the app does not know gets lost.
import { SEEDS } from '../seeds.mjs';

const HTML = `<script src="https://widget.chat.example/loader.js" data-team="acme" async></script>
<style>
  .chat-widget { bottom: 24px; }
</style>`;
const pageview = { name: 'Pageview', description: 'All page loads', loadRules: [{ match: '{{ client.__zarazTrack }}', op: 'EQUALS', value: 'Pageview' }], excludeRules: [], clientRules: [], system: 'pageload' };
const DEFAULT = { tools: {}, triggers: { Pageview: pageview }, variables: {}, settings: { autoInjectScript: true }, dataLayer: true, historyChange: true, dlp: [], debugKey: 'dbg-new-domain-1f0c', zarazVersion: 1, consent: { enabled: false } };

/** What visitors of the first domain get. */
const PUBLISHED = {
  tools: {
    aJvt: {
      name: 'Google Analytics 4', enabled: true, type: 'component', component: 'google-analytics_v4', defaultPurpose: 'Stat', blockingTriggers: [], permissions: ['access_client_kv', 'server_network_requests'],
      settings: { tid: 'G-8T4KX2EXMP', hideOriginalIP: true, ecommerce: false }, defaultFields: { content_group: 'website', currency: '{{ variables.Curr }}' },
      actions: {
        hrnc: { actionType: 'pageview', blockingTriggers: ['Staf'], firingTriggers: ['Pageview'], data: { __zaraz_setting_name: 'Page view' } },
        kLwe: { actionType: 'event', blockingTriggers: [], firingTriggers: ['News'], data: { __zaraz_setting_name: 'Newsletter', en: 'sign_up', 'up.plan': '{{ variables.Curr }}' } },
      },
    },
    fBpx: {
      name: 'Facebook Pixel', enabled: true, type: 'component', component: 'facebook-pixel', defaultPurpose: 'Advt', blockingTriggers: [], permissions: ['access_client_kv', 'server_network_requests'],
      settings: { property: '483920175566201', accessToken: 'EAAMockFacebookToken0123456789', ecommerce: true }, defaultFields: { testKey: 'TEST48213' },
      actions: { mQzr: { actionType: 'pageview', blockingTriggers: [], firingTriggers: ['Pageview'], data: { __zaraz_setting_name: 'Page view', ev: 'PageView' } }, buyC: { actionType: 'event', blockingTriggers: [], firingTriggers: ['Buyc'], data: { __zaraz_setting_name: 'Add to cart', ev: 'AddToCart' } } },
    },
    cHtm: {
      name: 'Chat widget', enabled: false, type: 'component', component: 'html', blockingTriggers: [], permissions: ['execute_unsafe_scripts'], settings: {}, defaultFields: {},
      mode: { cloud: false, ignoreSPA: true, light: false, sample: false, segment: { start: 0, end: 100 }, trigger: 'pageload' },
      actions: { '7ccae28d-5e00-4f0b-a491-519ecde998c8': { actionType: 'event', blockingTriggers: [], firingTriggers: ['Pric'], data: { __zaraz_setting_name: 'Show the chat', htmlCode: HTML } } },
    },
    oLdt: {
      name: 'LinkedIn Insight for the careers pages in every language', enabled: true, type: 'component', component: 'linkedin', blockingTriggers: [], permissions: ['access_client_kv'], settings: { pid: '5520193' }, defaultFields: {},
      neoEvents: [{ actionType: 'event', blockingTriggers: [], firingTriggers: ['Care'], data: { __zaraz_setting_name: 'Careers', conversionId: '99120' } }],
    },
  },
  triggers: {
    Pageview: pageview,
    News: { name: 'Newsletter sign-up', description: 'The form in the footer', loadRules: [{ id: 'nws1', action: 'formSubmission', settings: { selector: '#newsletter', validate: true } }], excludeRules: [] },
    Buyc: { name: 'Buy button', description: '', loadRules: [{ id: 'byc1', action: 'clickListener', settings: { type: 'css', selector: '.product button.buy', waitForTags: 500 } }, { id: 'byc2', match: '{{ system.page.url.pathname }}', op: 'STARTS_WITH', value: '/shop' }], excludeRules: [] },
    Pric: { name: 'Interested in prices', description: 'Read half of the page, or stayed for a while', loadRules: [{ id: 'prc1', match: '{{ system.page.url.pathname }}', op: 'EQUALS', value: '/pricing' }, { id: 'prc2', action: 'scrollDepth', settings: { positions: '50%' } }], excludeRules: [{ id: 'prc3', match: '{{ system.cookies.customer }}', op: 'EQUALS', value: 'true' }] },
    Care: { name: 'Careers pages', description: '', loadRules: [{ id: 'car1', match: '{{ system.page.url.pathname }}', op: 'MATCH_REGEX', value: '^/(en|de|fr)/careers' }, { id: 'car2', match: '{{ client.__zarazTrack }}', op: 'EQUALS', value: 'Pageview' }], excludeRules: [] },
    Staf: { name: 'People who work here', description: 'Must not be counted', loadRules: [{ id: 'stf1', match: '{{ system.cookies.staff }}', op: 'EQUALS', value: '1' }], excludeRules: [] },
    Wait: { name: 'A minute on the page', description: '', loadRules: [{ id: 'wai1', action: 'timer', settings: { interval: 60000, limit: 1 } }], excludeRules: [] },
    Vmat: { name: 'Cart is full', description: '', loadRules: [{ id: 'vma1', action: 'variableMatch', settings: { variable: 'cartSize', match: '10' } }], excludeRules: [] },
  },
  variables: {
    Curr: { name: 'Shop currency', type: 'string', value: 'EUR' },
    Apik: { name: 'CRM access key', type: 'secret', value: 'crm-secret-value-77aa' },
    Wrkv: { name: 'Cart total', type: 'worker', value: { escapedWorkerName: 'api-gateway', workerTag: '', mutableId: 'm.mock-api-gateway' } },
    Lang: { name: 'Site language', type: 'string', value: '{{ $lowercase(system.device.language) }}' },
  },
  settings: { autoInjectScript: true, ecommerce: true, hideIPAddress: true, hideQueryParams: false, initPath: '/i', cookieDomain: 'example.com', botScoreThreshold: 0 },
  consent: {
    enabled: true, cookieName: 'zaraz-consent', customIntroDisclaimerDismissed: true, defaultLanguage: 'en', hideModal: false, customCSS: '.cf_modal { border-radius: 16px; }',
    companyName: 'Acme Test Lab', companyEmail: 'privacy@example.com',
    consentModalIntroHTMLWithTranslations: { en: '<p>We use a few services to see what works on this site. You decide which ones. <a href="/privacy">Read more</a></p>', de: '<p>Wir nutzen einige Dienste. Sie entscheiden, welche.</p>' },
    buttonTextTranslations: { accept_all: { en: 'Accept all', de: 'Alle annehmen' }, reject_all: { en: 'Reject all', de: 'Alle ablehnen' }, confirm_my_choices: { en: 'Save my choice', de: 'Auswahl speichern' } },
    purposesWithTranslations: {
      Stat: { name: { en: 'Statistics', de: 'Statistik' }, description: { en: 'Shows us which pages people like, without knowing who they are.', de: 'Zeigt uns, welche Seiten beliebt sind.' }, order: 0 },
      Advt: { name: { en: 'Advertising', de: 'Werbung' }, description: { en: 'Lets us show our ads to people who were interested in our products.', de: 'Für passende Werbung.' }, order: 1 },
      Pers: { name: { en: 'Personal content', de: 'Persönliche Inhalte' }, description: { en: 'Remembers what you looked at last.', de: 'Merkt sich, was Sie zuletzt angesehen haben.' }, order: 2 },
    },
  },
  analytics: { enabled: true, sessionExpTime: 1800 },
  dataLayer: true, historyChange: true, debugKey: 'dbg-7Hq2mock', dlp: [], somethingNew: { from: 'Cloudflare', kept: null }, zarazVersion: 43,
};

const clone = (v) => structuredClone(v);

function store(db, hex, daysAgo) {
  if (db.zaraz) return db.zaraz;
  for (const w of db.workers) w.tag ??= hex(`tag ${w.id}`);
  const live = clone(PUBLISHED), draft = clone(PUBLISHED);
  live.variables.Wrkv.value.workerTag = draft.variables.Wrkv.value.workerTag = db.workers[0].tag;
  draft.tools.aJvt.actions.wAit = { actionType: 'event', blockingTriggers: [], firingTriggers: ['Wait'], data: { __zaraz_setting_name: 'Stayed a minute', en: 'stayed_60s' } };
  draft.tools.cHtm.enabled = true;
  draft.settings.hideUserAgent = true;
  const people = (SEEDS['members/members'] ?? []).map((m) => m.user?.id).filter(Boolean);
  const notes = ['Measure the buy button', '', 'New consent texts, checked by the legal team before the campaign in spring starts', 'Facebook Pixel', 'Google Analytics 4 instead of the old Google Analytics', ...Array.from({ length: 21 }, (_, i) => `Weekly update ${21 - i}`)];
  const versions = notes.map((description, i) => {
    const config = clone(live), at = daysAgo(2 + i * 6.3);
    if (i > 0) { delete config.tools.fBpx.actions.buyC; delete config.triggers.Buyc; }
    if (i > 1) { config.consent.purposesWithTranslations.Stat.description.en = 'For our statistics.'; config.settings.hideIPAddress = false; }
    if (i > 2) config.tools.aJvt.settings.tid = 'G-0LDPROPERTY';
    if (i > 3) delete config.tools.fBpx;
    return { id: 12_345 - i * 7, description, createdAt: at, updatedAt: at, userId: i === 3 ? hex('somebody who left') : (people[i % 2] ?? hex('nobody')), config };
  });
  const empty = () => ({ live: null, draft: clone(DEFAULT), workflow: 'realtime', versions: [] });
  const main = { live, draft, workflow: 'preview', versions };
  const direct = { ...empty(), draft: clone(live), live: clone(live) };
  return (db.zaraz = { [db.zones[0].id]: main, [db.zones[1].id]: direct, [db.zones[2].id]: 'refused', other: empty, main });
}

/** What Cloudflare returns: private values are left out. */
function open(config) {
  const out = clone(config);
  for (const v of Object.values(out.variables)) if (v.type === 'secret') delete v.value;
  return out;
}

function problem(config, before, live) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return 'Expected an object';
  for (const key of ['tools', 'triggers', 'variables', 'settings', 'dataLayer', 'debugKey', 'zarazVersion']) if (config[key] === undefined) return `${key}: Required`;
  if (typeof config.settings.autoInjectScript !== 'boolean') return 'settings.autoInjectScript: Required';
  for (const [id, t] of Object.entries(config.tools)) {
    const at = `tools.${id}`;
    if (!/^[A-Za-z0-9]+$/.test(id)) return `${at}: Invalid ID`;
    for (const key of ['enabled', 'blockingTriggers', 'name', 'defaultFields', 'component', 'settings', 'permissions', 'type']) if (t[key] === undefined) return `${at}.${key}: Required`;
    if (config.consent?.tcfCompliant && t.defaultPurpose && (t.type === 'custom-mc' || t.component === 'html') && !(t.vendorName && t.vendorPolicyUrl)) return `${at}.vendorName: Required`;
    if (!t.actions && !t.neoEvents) return `${at}: Either actions or neoEvents is required`;
    for (const [key, v] of [...Object.entries(t.settings), ...Object.entries(t.defaultFields)]) if (!['string', 'boolean'].includes(typeof v)) return `${at}.${key}: Expected string or boolean`;
    for (const a of [...Object.values(t.actions ?? {}), ...(t.neoEvents ?? [])]) {
      if (!a.actionType || !a.data || !Array.isArray(a.blockingTriggers)) return `${at}: Invalid action`;
      if (!a.firingTriggers?.length) return `${at}.firingTriggers: Array must contain at least 1 element(s)`;
      for (const trigger of [...a.firingTriggers, ...a.blockingTriggers]) if (!config.triggers[trigger]) return `${at}: Unknown trigger ${trigger}`;
    }
  }
  const NEEDED = { clickListener: ['type', 'selector', 'waitForTags'], formSubmission: ['selector', 'validate'], scrollDepth: ['positions'], timer: ['interval', 'limit'], elementVisibility: ['selector'], variableMatch: ['variable', 'match'] };
  for (const [id, t] of Object.entries(config.triggers)) {
    if (!t.name || !Array.isArray(t.loadRules) || !Array.isArray(t.excludeRules)) return `triggers.${id}: Invalid trigger`;
    for (const r of [...t.loadRules, ...t.excludeRules]) {
      if (!r.id && !t.system) return `triggers.${id}: Rule without an ID`;
      if (r.action ? NEEDED[r.action]?.some((key) => r.settings?.[key] === undefined) ?? true : !r.match || !r.op || typeof r.value !== 'string') return `triggers.${id}: Invalid rule`;
      if (r.action === 'timer' && (!Number.isInteger(r.settings.interval) || r.settings.interval < 50 || !Number.isInteger(r.settings.limit) || r.settings.limit < 0)) return `triggers.${id}: Number is too small`;
      if (r.action === 'clickListener' && !Number.isInteger(r.settings.waitForTags)) return `triggers.${id}: Expected integer`;
    }
  }
  for (const [id, v] of Object.entries(config.variables)) {
    if (!v.name || !['string', 'secret', 'worker'].includes(v.type)) return `variables.${id}: Invalid variable`;
    // The schema requires every value. A draft is let through, because the app cannot know its private values.
    if (v.type === 'secret' ? !v.value && (live || before.variables[id]?.type !== 'secret') : !v.value) return `variables.${id}.value: Required`;
    if (v.type === 'worker' && v.value.mutableId && v.value.mutableId !== before.variables[id]?.value?.mutableId) return `variables.${id}: mutableId is read-only`;
  }
  if (config.consent && typeof config.consent.enabled !== 'boolean') return 'consent.enabled: Required';
  for (const [id, p] of Object.entries(config.consent?.purposesWithTranslations ?? {})) if (!p.name || !p.description || !Number.isInteger(p.order)) return `consent.${id}: Invalid purpose`;
  const lost = Object.keys(before).find((key) => !(key in config));
  return lost && `Mock: the property ${lost} got lost`;
}

export default async function ({ is, Z, q, body, raw, headers, db, ok, fail, send, res, hex, daysAgo }) {
  // `failExport` and `noPublish` of a domain are set by checks.
  const all = store(db, hex, daysAgo);
  let m;
  if (!(m = is(`(?:GET|PUT|POST) ${Z}/settings/zaraz/(config|default|export|history|history/configs|publish|workflow)`))) return false;
  const [route, zone, what] = m, get = route.startsWith('GET ');
  if (all[zone] === 'refused') { fail(403, 10000, 'Authentication error'); return true; }
  const z = (all[zone] ??= all.other());

  if (get && what === 'config') ok(open(z.draft));
  else if (get && what === 'default') ok(clone(DEFAULT));
  else if (get && what === 'workflow') ok(z.workflow);
  // Not in Cloudflare's usual envelope.
  else if (get && what === 'export') { if (z.failExport) fail(500, 9500, 'Internal error'); else if (z.live) { res.setHeader('content-disposition', 'attachment; filename=zaraz-mock.json'); send(200, z.live); } else fail(404, 7003, 'No published configuration'); }
  else if (get && what === 'history/configs') ok(Object.fromEntries(q.get('ids').split(',').map((id) => { const v = z.versions.find((x) => x.id === Number(id)); return [id, v ? { ...v, description: undefined, config: open(v.config) } : null]; })));
  else if (get && what === 'history') { const from = Number(q.get('offset') ?? 0); ok(z.versions.slice(from, from + Number(q.get('limit') ?? 10)).map(({ config: _config, ...v }) => v)); }
  else if (route.startsWith('PUT') && what === 'config') {
    const wrong = problem(body, z.draft, z.workflow === 'realtime');
    if (wrong) { fail(400, 9400, wrong); return true; }
    const next = clone(body);
    // Not documented: in a draft, the mock keeps the value of a private variable that comes without one, and counts it.
    for (const [id, v] of Object.entries(next.variables)) {
      if (v.type === 'secret' && !v.value) { v.value = z.draft.variables[id].value; db.zarazMissing = (db.zarazMissing ?? 0) + 1; }
      if (v.type === 'worker') v.value.mutableId ??= `m.mock-${v.value.escapedWorkerName}`;
    }
    z.draft = next;
    if (z.workflow === 'realtime') z.live = clone(next);
    ok(open(next));
  } else if (route.startsWith('PUT') && what === 'workflow') {
    const word = raw.toString();
    if (!headers['content-type']?.startsWith('text/plain') || !['realtime', 'preview'].includes(word)) { fail(400, 9400, 'Invalid workflow'); return true; }
    z.workflow = word;
    ok(word);
  } else if (route.startsWith('PUT') && what === 'history') {
    const version = Number.isInteger(body) && z.versions.find((v) => v.id === body);
    if (!version) { fail(400, 9400, 'Invalid configuration ID'); return true; }
    z.draft = clone(version.config);
    if (z.workflow === 'realtime') z.live = clone(version.config);
    ok(open(z.draft));
  } else if (route.startsWith('POST') && what === 'publish') {
    if (z.noPublish) { fail(403, 10000, 'Authentication error'); return true; }
    if (raw.length && typeof body !== 'string') { fail(400, 9400, 'Expected string'); return true; }
    z.live = clone(z.draft);
    z.versions.unshift({ id: (z.versions[0]?.id ?? 12_000) + 1, description: body ?? '', createdAt: daysAgo(0), updatedAt: daysAgo(0), userId: z.versions[0]?.userId ?? hex('nobody'), config: clone(z.draft) });
    ok('Config has been published successfully');
  } else return false;
  return true;
}
