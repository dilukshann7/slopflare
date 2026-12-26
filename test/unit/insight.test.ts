import { describe, expect, it, vi } from 'vitest';
import { alertBody, alertProblem, draftOf, filterForms, messageOf, muteUntil, readFilters, silenceOf, summary, typeName, valueName, type AlertPolicy, type AlertType } from '../../src/renderer/src/lib/alerts';
import { bounds, crowd, differences, FIRST_FILTERS, flat, listQuery, pointsOf, settle, timeOf, unknownToFigures, whenProblem, type AuditEntry } from '../../src/renderer/src/lib/audit';
import { codeOf, costOf, courseOf, dayState, outcomeOf, paceOf, sumOf, type Health } from '../../src/renderer/src/lib/logpush-health';
import { rangeOf } from '../../src/renderer/src/lib/ranges';
import { network } from '../../src/renderer/src/data/network';
import { conditions, FIRST_VIEW, hostProblem, milli, nameOf, openedName, pace, rate, sharesOf, siteName, VITALS, wayBody, wayOf, whyNone } from '../../src/renderer/src/lib/rum';
import { registrations, webhooks } from '../../src/renderer/src/data/insight';
import { aboutChange, contactChange, contactDraft, contactProblem, contactsBody, daysLeft, failure, isWorking, needsApproval, together, type Contact, type Workflow } from '../../src/renderer/src/lib/registration';
import { createBody, editBody, toForm } from '../../src/renderer/src/lib/resource';
import { questionText } from '../../src/renderer/src/lib/questions';

vi.hoisted(() => { (globalThis as { window?: unknown }).window = { slopflare: {} }; });

const [lcp, inp, cls] = VITALS;

describe('questions about an account', () => {
  it('declare only what they use', () => {
    const { text, used } = questionText({ account: 'a' }, 'Try', { now: 'data(limit: 1, filter: { datetime_geq: $since, siteTag: $site }) { count }', before: false }, { site: 'string!' });
    expect(used).toEqual(['since', 'site']);
    expect(text).toMatch(/^query Try\(\$account: string!, \$since: Time!, \$site: string!\) \{/);
    expect(text).not.toContain('before');
    expect(questionText({ zone: 'z' }, 'Try', { now: 'data(limit: 1) { count }' }).text).toMatch(/^query Try\(\$zone: string!\) \{\s+viewer \{ zones\(filter: \{ zoneTag: \$zone \}\)/);
  });
});

describe('Web Analytics', () => {
  it('rates page speed, and says nothing about what was not measured', () => {
    expect([rate(lcp, 2_500_000), rate(lcp, 2_500_001), rate(lcp, 4_000_001), rate(inp, 200_000), rate(cls, 0), rate(cls, 0.3)]).toEqual(['good', 'fair', 'poor', 'good', 'good', 'poor']);
    expect([rate(lcp, 0), rate(inp, -1), rate(cls, -1), rate(lcp, null), rate(lcp, undefined)]).toEqual([null, null, null, null, null]);
    expect([lcp.show(1_840_000), inp.show(264_400), cls.show(0.043)]).toEqual(['1.8 s', '264 ms', '0.04']);
    expect([milli(1500), milli(-1), milli(undefined), pace(999.6)]).toEqual([1.5, null, null, '1000 ms']);
    expect(sharesOf({ lcpGood: 5, lcpPoor: 2 }, 'lcp')).toEqual([5, 0, 2]);
  });
  it('asks for one site or for all, with filters, and without bots', () => {
    const all = conditions(FIRST_VIEW), one = conditions({ ...FIRST_VIEW, site: 'tag', people: false, filters: [{ field: 'path', op: 'has', value: '50%' }, { field: 'country', op: 'not', value: 'LK' }] });
    expect(all.now).toBe('datetime_geq: $since, datetime_leq: $until, bot: 0');
    expect(one.now).toBe('datetime_geq: $since, datetime_leq: $until, siteTag: $site, AND: [{ requestPath_like: $f0 }, { countryName_neq: $f1 }]');
    expect(one.before).toMatch(/^datetime_geq: \$before, datetime_lt: \$since, siteTag/);
    expect(one.variables).toMatchObject({ site: 'tag', f0: '%50\\%%', f1: 'LK' });
  });
  it('names what the figures write in code', () => {
    expect(['navigate', 'back-forward-cache', 'BackForwardCache', 'soft-navigation', 'something-new', ''].map(openedName)).toEqual(['Link or address', 'Back or forward, kept by the browser', 'Back or forward, kept by the browser', 'Changed without loading', 'Something-new', 'Unknown']);
    expect([nameOf('country', 'LK'), nameOf('country', ''), nameOf('referrer', ''), nameOf('system', 'MacOSX'), nameOf('device', 'mobile'), nameOf('site', 'gone', [])]).toEqual(['Sri Lanka', 'Unknown', 'Direct or unknown', 'macOS', 'Phone', 'A site that is gone']);
  });

  const zone = { site_tag: 't', auto_install: true, ruleset: { id: 'r', zone_name: 'example.com', zone_tag: 'z', enabled: true } };
  it('knows how a site is measured', () => {
    expect([wayOf(zone), wayOf({ ...zone, ruleset: { ...zone.ruleset, enabled: false } }), wayOf({ auto_install: false })]).toEqual(['auto', 'off', 'manual']);
    expect([siteName(zone), siteName({ rules: [{ host: 'www.example.org' }] }), siteName({ site_tag: 't' })]).toEqual(['example.com', 'www.example.org', 't']);
  });
  it('says of which sites the code has to be added by hand when nothing was counted', () => {
    const off = { ...zone, ruleset: { ...zone.ruleset, enabled: false } }, own = { auto_install: false, rules: [{ host: 'shop.example.org' }] };
    expect(whyNone([zone, zone])).toBe('Cloudflare adds the code by itself. Visits show up here a few minutes later.');
    expect(whyNone([zone, own])).toContain('does not add the code to shop.example.org by itself');
    expect(whyNone([own])).toBe('Visits are counted once the code of this site is on your pages. You find it in the settings of the site.');
    expect(whyNone([own, own, own, own])).toContain('4 of the sites');
    expect([whyNone([off]), whyNone([off, off])]).toEqual(['This site is not measured. You can change that in the settings of the site.', 'These sites are not measured. You can change that in the settings of the site.']);
  });
  it('sends the domain with every change, and "enabled" only where Cloudflare takes it', () => {
    expect(wayBody(zone, 'auto')).toEqual({ zone_tag: 'z', auto_install: true, enabled: true, lite: false });
    expect(wayBody(zone, 'lite')).toEqual({ zone_tag: 'z', auto_install: true, enabled: true, lite: true });
    expect(wayBody(zone, 'manual')).toEqual({ zone_tag: 'z', auto_install: false });
    expect(wayBody(zone, 'off')).toEqual({ zone_tag: 'z', auto_install: true, enabled: false, lite: false });
  });
  it.each([['www.example.com', true], ['münchen.example', true], ['', false], ['https://example.com', false], ['example.com/path', false], ['*.example.com', false], ['localhost', false]])('takes the hostname "%s": %s', (host, fine) => expect(hostProblem(host) === null).toBe(fine));
});

describe('the audit log', () => {
  const now = Date.parse('2026-12-25T10:30:00Z');
  it('counts back in days, and takes whole days of local time', () => {
    expect(bounds({ days: 7 }, now)).toEqual({ since: '2026-12-18T10:30:00.000Z', before: '2026-12-25T10:30:00.000Z' });
    const own = bounds({ from: '2026-11-02', to: '2026-11-03' }, now);
    expect(Date.parse(own.before) - Date.parse(own.since)).toBe(2 * 86_400_000);
    // Today is not over.
    expect(bounds({ from: '2026-12-20', to: '2026-12-31' }, now).before).toBe('2026-12-25T10:30:00.000Z');
  });
  it('refuses dates that make no sense', () => {
    expect([{ from: '2026-12-01', to: '2026-12-02' }, { from: '', to: '2026-12-02' }, { from: '2026-12-03', to: '2026-12-02' }, { from: '2027-02-01', to: '2027-02-02' }, { from: '2024-01-01', to: '2024-02-01' }].map((w) => whenProblem(w, now))).toEqual([null, 'Choose both dates.', 'The first date has to be before the second one.', 'This is in the future.', 'Cloudflare keeps the log for 18 months.']);
  });
  it('sends filters to Cloudflare, each condition once', () => {
    expect(listQuery(FIRST_FILTERS)).toEqual({ 'action_type.not': ['view'] });
    expect(listQuery([{ field: 'person', op: 'is', value: 'a@example.com' }, { field: 'zone', op: 'not', value: 'example.com' }, { field: 'status', op: 'is', value: '403' }])).toEqual({ actor_email: ['a@example.com'], 'zone_name.not': ['example.com'], raw_status_code: ['403'] });
    expect(listQuery([...FIRST_FILTERS, { field: 'action', op: 'not', value: 'create' }])).toEqual({ 'action_type.not': ['view', 'create'] });
    expect(settle([...FIRST_FILTERS, { field: 'action', op: 'not', value: 'create' }, { field: 'action', op: 'is', value: 'update' }])).toEqual([...FIRST_FILTERS, { field: 'action', op: 'not', value: 'create' }, { field: 'action', op: 'is', value: 'update' }]);
    expect(settle([...FIRST_FILTERS, ...FIRST_FILTERS, { field: 'action', op: 'is', value: 'create' }, { field: 'action', op: 'is', value: 'update' }])).toEqual([...FIRST_FILTERS, { field: 'action', op: 'is', value: 'update' }]);
    expect(unknownToFigures([...FIRST_FILTERS, { field: 'ip', op: 'is', value: '192.0.2.1' }]).map((f) => f.field)).toEqual(['ip']);
  });
  it('opens exactly the time that a bar stands for, wherever the computer is', () => {
    const home = process.env.TZ;
    try {
      for (const zone of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
        process.env.TZ = zone;
        // In the evening in America, the newest bar has the date of tomorrow.
        const now = Date.parse('2026-12-26T03:00:00Z'), days = bounds({ days: 7 }, now), slots = pointsOf(days.since, days.before), last = slots.points.length - 1;
        expect(whenProblem(timeOf(slots, last), now), zone).toBeNull();
        expect(bounds(timeOf(slots, last), now), zone).toEqual({ since: '2026-12-26T00:00:00.000Z', before: '2026-12-26T03:00:00.000Z' });
        expect(bounds(timeOf(slots, 1), now), zone).toEqual({ since: '2026-12-20T00:00:00.000Z', before: '2026-12-21T00:00:00.000Z' });
        const year = bounds({ days: 365 }, now), weeks = pointsOf(year.since, year.before);
        expect(bounds(timeOf(weeks, 0), now), zone).toEqual({ since: '2025-12-26T00:00:00.000Z', before: '2026-01-02T00:00:00.000Z' });
      }
    } finally {
      if (home === undefined) delete process.env.TZ;
      else process.env.TZ = home;
    }
  });
  it('lets an area and a product take the place of each other, because Cloudflare adds them up', () => {
    const area = { field: 'area', op: 'is', value: 'dns' } as const, product = { field: 'product', op: 'is', value: 'workers' } as const, without = { field: 'product', op: 'not', value: 'dnssec' } as const;
    expect([settle([product, area]), settle([area, product]), settle([without, area])]).toEqual([[area], [product], [without, area]]);
  });
  it.each([[1, 'hour', 25], [30, 'day', 31], [365, 'week', 53]])('draws %i days by %s', (days, unit, count) => {
    const { since, before } = bounds({ days }, now), found = pointsOf(since, before);
    expect([found.unit, found.points.length]).toEqual([unit, count]);
    expect(found.points[0]).toBeLessThanOrEqual(Date.parse(since));
    expect(found.points.at(-1)! + found.step).toBeGreaterThanOrEqual(Date.parse(before));
  });
  it('finds a person by the address, and a program by its token', () => {
    const by = (actorEmail: string, actorTokenName: string, actorType: string, count: number) => ({ count, dimensions: { actorEmail, actorTokenName, actorType } });
    expect(crowd([by('a@example.com', '', 'user', 3), by('a@example.com', 'CI', 'user', 2), by('', 'Backup', 'account', 4), by('', '', 'system', 1)])).toEqual([{ id: 'person a@example.com', label: 'a@example.com', value: 5 }, { id: 'token Backup', label: 'Backup', value: 4 }, { id: 'actor system', label: 'Cloudflare system', value: 1 }]);
  });
  it('compares two changes of an item field by field, the older one first', () => {
    const entry = (time: string, resource: object): AuditEntry => ({ id: time, action: { time }, resource });
    const [old, next] = [entry('2026-01-01T00:00:00Z', { response: { success: true, result: { name: 'a', ttl: 1, tags: ['x'], deep: { on: true } } } }), entry('2026-01-02T00:00:00Z', { response: { success: true, result: { name: 'a', ttl: 300, tags: ['x', 'y'], deep: { on: false }, note: '' } } })];
    const expected = [{ field: 'ttl', before: '1', after: '300' }, { field: 'tags', before: 'x', after: 'x, y' }, { field: 'deep.on', before: 'true', after: 'false' }, { field: 'note', before: undefined, after: '' }];
    expect(differences(old, next)).toEqual(expected);
    expect(differences(next, old)).toEqual(expected);
    // What was sent and what came back are different things.
    expect(differences(old, entry('2026-01-03T00:00:00Z', { request: { ttl: 1 } }))).toBeNull();
    expect(differences(old, old)).toEqual([]);
    expect(Object.fromEntries(flat({ list: [{ a: 1 }, { a: 2 }], none: null }))).toEqual({ 'list.0.a': '1', 'list.1.a': '2', none: 'null' });
  });
});

describe('notifications', () => {
  const type: AlertType = { type: 'pages_event_alert', display_name: 'Project updates', filter_options: [{ Key: 'project_id', Range: '1-n', AvailableValues: null }, { Key: 'environment', Range: '0-1', AvailableValues: [{ ID: 'ENVIRONMENT_PREVIEW', Description: '' }] }, { Key: 'limit', Range: '1-1' }, { Key: 'something_new', Optional: false }] };
  const forms = filterForms(type);
  it('turns what Cloudflare says about filters into fields', () => {
    expect(forms.map((f) => [f.key, f.kind, f.needed, f.source, f.options])).toEqual([['project_id', 'checks', true, 'projects', undefined], ['environment', 'select', false, undefined, [['ENVIRONMENT_PREVIEW', 'Preview']]], ['limit', 'number', true, undefined, undefined], ['something_new', 'lines', true, undefined, undefined]]);
    expect(forms[3].label).toBe('Something new');
    expect([filterForms(undefined), filterForms({ type: 'x', display_name: 'X', filter_options: null })]).toEqual([[], []]);
  });
  it('reads codes', () => expect(['TUNNEL_STATUS_TYPE_DOWN', 'EVENT_DEPLOYMENT_FAILED', 'INCIDENT_IMPACT_MAJOR', 'worker_requests', 'Unhealthy', '99.7', 'CMB'].map(valueName)).toEqual(['Down', 'Deployment failed', 'Major', 'Worker requests', 'Unhealthy', '99.7', 'CMB']));

  const old: AlertPolicy = { id: 'a', name: 'Builds', description: 'Note', alert_type: 'pages_event_alert', alert_interval: '30m', enabled: false, filters: { project_id: ['p'], unknown: ['kept'] }, mechanisms: { email: [{ id: 'a@example.com' }], webhooks: [{ id: 'w' }], pagerduty: [{ id: 'pd' }] } };
  it('keeps everything that was not changed', () => {
    const { id: _id, ...same } = old;
    expect(alertBody(draftOf(old), old)).toEqual(same);
    const changed = alertBody({ ...draftOf(old), name: ' New ', emails: 'b@example.com, a@example.com', filters: { project_id: ['p', 'q', ' '], limit: [''], unknown: ['kept'] } }, old);
    expect(changed).toEqual({ ...same, name: 'New', filters: { project_id: ['p', 'q'], unknown: ['kept'] }, mechanisms: { ...same.mechanisms, email: [{ id: 'b@example.com' }, { id: 'a@example.com' }] } });
  });
  it('starts a new one turned on', () => expect(alertBody({ ...draftOf(), type: 'x', name: 'X', emails: 'a@example.com' })).toEqual({ name: 'X', alert_type: 'x', enabled: true, mechanisms: { email: [{ id: 'a@example.com' }] } }));
  it('says it when somebody takes out the last webhook, the note or the filters', () => expect(alertBody({ ...draftOf(old), webhooks: [], note: '', filters: {} }, old)).toMatchObject({ description: '', filters: {}, mechanisms: { webhooks: [], pagerduty: [{ id: 'pd' }] } }));
  it.each([
    [{}, null], [{ type: '' }, /Choose what/], [{ name: ' ' }, /name/], [{ filters: { limit: ['5'], something_new: ['x'] } }, /Pages projects/], [{ filters: { project_id: ['p'], limit: ['-1'], something_new: ['x'] } }, /above zero/],
    [{ emails: 'nobody' }, /not an email/], [{ emails: '', webhooks: [], pagerduty: [] }, /where it should be sent/],
  ])('checks %j', (change, wrong) => {
    const found = alertProblem({ ...draftOf(old), filters: { project_id: ['p'], limit: ['5'], something_new: ['x'] }, ...change }, forms);
    if (wrong) expect(found).toMatch(wrong); else expect(found).toBeNull();
  });
  it('takes filters as JSON only in the shape that Cloudflare needs', () => {
    expect([readFilters(' '), readFilters('{"zones":["a"]}')]).toEqual([{}, { zones: ['a'] }]);
    for (const bad of ['{', '[]', '{"zones":"a"}', '{"limit":[5]}']) expect(() => readFilters(bad)).toThrow(/filter/i);
  });

  it('is muted until the last end that is still ahead', () => {
    const now = Date.parse('2026-12-25T10:00:00Z'), one = (id: string, end_time: string, policy_id = 'a') => ({ id, policy_id, start_time: '2026-12-25T00:00:00Z', end_time });
    const list = [one('over', '2026-12-25T09:00:00Z'), one('soon', '2026-12-25T11:00:00Z'), one('later', '2026-12-25T12:00:00Z'), one('other', '2026-12-26T12:00:00Z', 'b')];
    expect([silenceOf(list, 'a', now)?.id, silenceOf(list, 'c', now), silenceOf(undefined, 'a', now)]).toEqual(['later', undefined, undefined]);
    expect([muteUntil('12', '', now), muteUntil('own', '', now), muteUntil('own', '2026-12-25T09:00:00Z', now)]).toEqual([{ until: '2026-12-25T22:00:00.000Z' }, { problem: 'Enter a date and a time.' }, { problem: 'This time is over already.' }]);
  });
  it('shows only the text of a message', () => {
    expect(messageOf('<style>p{}</style><h1>Hello</h1><p>A &amp; B<br>C</p><script>alert(1)</script>').text).toBe('Hello\nA & B\nC');
    expect(messageOf('{"text":"Down","name":"Pool","n":3,"data":{"x":1}}')).toEqual({ text: 'Down', facts: [['Name', 'Pool'], ['N', '3']] });
    expect([messageOf('{oops').text, messageOf('a < b and c > d').text, messageOf().text]).toEqual(['{oops', 'a < b and c > d', '']);
    expect([summary({ id: '1', sent: '', alert_body: 'one\n\ntwo' }), summary({ id: '1', sent: '', description: 'Note' })]).toEqual(['one two', 'Note']);
    expect([typeName({ A: [type] }, 'pages_event_alert'), typeName(undefined, 'some_type')]).toEqual(['Project updates', 'Some type']);
  });
  it('keeps secret headers of a webhook without knowing them', () => {
    const row = { id: 'w', name: 'Pager', headers: [{ name: 'X-Team', value: 'web', secret: false }, { name: 'Authorization', secret: true }] }, form = toForm(webhooks.fields!, row);
    const save = (headers: string) => webhooks.edit!.prepare!(editBody(webhooks.fields!, { ...form, headers }, row, webhooks.edit!), { row, picked: {} });
    expect(form.headers).toBe('X-Team: web\nAuthorization: ********');
    expect(save(form.headers as string)).toEqual({ name: 'Pager', headers: row.headers });
    expect(save('authorization: ********\nX-Key: abc')).toEqual({ name: 'Pager', headers: [{ name: 'authorization', secret: true }, { name: 'X-Key', value: 'abc', secret: true }] });
    expect(save('')).toEqual({ name: 'Pager', headers: [] });
    expect(() => save('X-New: ********')).toThrow('Enter the value');
    expect(() => save('no colon')).toThrow('is no header');
    expect(createBody(webhooks.fields!, { ...toForm(webhooks.fields!), name: 'A', url: 'https://hooks.example.com', headers: '' })).toEqual({ name: 'A', url: 'https://hooks.example.com' });
  });
});

describe('a registered domain', () => {
  const contact: Contact = { email: 'a@example.com', phone: '+1.5125550100', fax: '+1.5125550199', postal_info: { name: 'Ada Example', organization: 'Example Ltd', address: { street: '1 Main Street', city: 'Austin', state: 'TX', postal_code: '78701', country_code: 'US' } } };
  const draft = contactDraft(contact);
  it('sends only what was changed', () => {
    expect(contactChange(draft, draft)).toBeNull();
    expect(contactChange({ ...draft, phone: ' +1.5125550111 ', city: 'Dallas' }, draft)).toEqual({ phone: '+1.5125550111', postal_info: { address: { city: 'Dallas' } } });
    // An organization can go away. Everything else has to stay.
    expect(contactChange({ ...draft, organization: ' ' }, draft)).toEqual({ postal_info: { organization: null } });
  });
  it('knows what the old owner has to approve', () => {
    expect([{ phone: '+1.5' }, { postal_info: { address: { city: 'x' } } }, { email: 'b@example.com' }, { postal_info: { name: 'B' } }, { postal_info: { organization: null } }].map(needsApproval)).toEqual([false, false, true, true, true]);
  });
  it.each([[{}, null], [{ name: ' ' }, 'Name is required.'], [{ email: 'nobody' }, 'This is not an email address.'], [{ phone: '2025550123' }, 'Write the phone number'], [{ organization: '' }, null], [{ phone: '+1.2025550123' }, null]])('checks %j', (change, wrong) => {
    const found = contactProblem({ ...draft, ...change }, draft);
    if (wrong) expect(found).toContain(wrong); else expect(found).toBeNull();
  });
  it('leaves alone what Cloudflare had in another form', () => {
    const odd = { ...draft, phone: '555 1234', state: '' };
    expect(contactProblem({ ...odd, city: 'Dallas' }, odd)).toBeNull();
  });
  it('puts equal contacts together, and names the ones that change', () => {
    const other = { ...contact, email: 'tech@example.com' }, all = { registrant: contact, administrator: structuredClone(contact), technical: other };
    expect(together(all).map((g) => g.roles)).toEqual([['registrant', 'administrator'], ['technical']]);
    const change = { phone: '+1.5125550111' };
    expect(contactsBody(all, ['registrant', 'administrator'], change)).toEqual({ contacts: { registrant: change, administrator: change } });
    expect(contactsBody(all, ['registrant', 'administrator', 'technical'], change)).toEqual({ contacts: change });
  });
  it('says how a change goes on', () => {
    const now = Date.parse('2026-11-05T00:00:00Z'), flow = (state: Workflow['state'], more: Partial<Workflow> = {}): Workflow => ({ state, updated_at: '2026-11-04T00:00:00Z', ...more });
    expect(aboutChange(flow('action_required', { context: { confirmation_sent_to: ['new@example.com', 'old@example.com'] } }), now)).toMatchObject({ kind: 'approve', text: expect.stringContaining('to new@example.com and old@example.com. Both of them') });
    expect([aboutChange(null, now), aboutChange(flow('succeeded'), now), aboutChange(flow('failed', { error: { code: 'cor_cancelled' } }), now), aboutChange(flow('failed', { updated_at: '2026-01-01T00:00:00Z', error: { code: 'x' } }), now)]).toEqual([null, null, null, null]);
    expect(aboutChange(flow('failed', { error: { code: 'x', message: 'Bad address.' } }), now)).toEqual({ kind: 'failed', text: 'The last change of the contact data did not work. Bad address.' });
    // The answer to a change can say without an error that it has failed.
    expect([failure(flow('succeeded')), failure(flow('in_progress')), failure(null), failure(flow('failed', { error: { message: 'The registry refused it.' } })), failure(flow('failed'))]).toEqual([undefined, undefined, undefined, 'This did not work. The registry refused it.', 'This did not work. Cloudflare gave no reason.']);
    expect(registrations.actions!.map((a) => a.failed?.(flow('failed', { error: { message: 'The registry refused it.' } })))).toEqual(Array(2).fill('This did not work. The registry refused it.'));
    expect([isWorking(flow('pending')), isWorking(flow('blocked')), isWorking(null)]).toEqual([true, false, false]);
    expect([daysLeft({ domain_name: 'a', status: 'active', expires_at: '2026-11-15T00:00:00Z' }, now), daysLeft({ domain_name: 'a', status: 'active' }, now)]).toEqual([10, null]);
  });
});

describe('health of a Logpush job', () => {
  const range = rangeOf('24h', Date.parse('2026-12-25T10:30:00Z')), at = '2026-12-25T10:00:00Z';
  const point = (success: number, final: number, records: number, uploads: number): Health['points'][number] => ({ sum: { records, uploads, bytes: records * 10, bytesCompressed: records }, avg: { uploadDuration: 1.5 }, dimensions: { time: at, success, final } });
  const health = { range, before: [], codes: [], points: [point(1, 1, 100, 4), point(0, 0, 50, 2), point(0, 1, 25, 1)] };
  it('counts an attempt that is made again neither as sent nor as lost', () => {
    expect(health.points.map((p) => outcomeOf(p.dimensions))).toEqual(['sent', 'retried', 'lost']);
    expect([sumOf(health.points, 'sent', 'records'), sumOf(health.points, 'lost', 'records'), sumOf(health.points, 'retried', 'uploads')]).toEqual([100, 25, 2]);
    expect([courseOf(health, 'sent', 'bytes').at(-1), courseOf(health, 'sent', 'bytes')[0], paceOf(health).course.at(-1), paceOf(health).course[0]]).toEqual([1000, 0, 1.5, null]);
    const slow = { ...point(1, 0, 1, 1), avg: { uploadDuration: 11.5 } };
    expect([paceOf({ ...health, points: [...health.points, slow] }).all, paceOf({ ...health, points: [] }).all]).toEqual([3.5, null]);
  });
  it('says that everything arrived only if nothing is missing and nothing is on its way', () => {
    const say = (sent: number, lost: number, retried: number) => { const { status, label } = dayState({ sent, lost, retried }); return `${status}: ${label}`; };
    // A destination that has just broken: Cloudflare still repeats, and has not given up a single file.
    expect(say(0, 0, 240)).toBe('warning: Still trying');
    expect([say(500, 0, 0), say(500, 0, 12), say(0, 60, 240), say(3, 1, 0), say(999_999, 1, 0)]).toEqual(['active: All arrived', 'warning: Some retried', 'failed: 0% arrived', 'failed: 75% arrived', 'failed: >99.9% arrived']);
  });
  it('explains the codes of Cloudflare and of the destination', () => {
    expect([1102, 403, 503, 418].map((c) => codeOf(c).name)).toEqual(['No connection in time', '403 Not allowed', '503 Error at the destination', 'Status 418']);
    expect(codeOf(0, 'odd').advice).toBe('odd');
  });
  it('costs only what is above the free amount of each kind', () => {
    expect(costOf({ own: 25e9, other: 1 })).toBe(0);
    expect(costOf({ own: 40e9, other: 60e9 })).toBeCloseTo(0.45 + 3.5);
  });
});

describe('a flow rule', () => {
  const def = network.find((d) => d.id === 'flow')!, add = (change: object) => { const body = createBody(def.fields!, { ...toForm(def.fields!), name: 'office', prefixes: '203.0.113.0/24', ...change }); return def.create!.prepare!(body, { picked: {} }); };
  it('sends what belongs to its kind', () => {
    expect(add({ bandwidth_threshold: '1000000' })).toEqual({ name: 'office', prefixes: ['203.0.113.0/24'], type: 'threshold', bandwidth_threshold: 1_000_000, duration: '1m', automatic_advertisement: false });
    expect(add({ type: 'zscore' })).toEqual({ name: 'office', prefixes: ['203.0.113.0/24'], type: 'zscore', zscore_target: 'bits', zscore_sensitivity: 'low', automatic_advertisement: false });
  });
  it('needs a limit and a name without spaces, and asks before it announces anything', () => {
    expect(() => add({})).toThrow('Enter a limit');
    expect(() => add({ bandwidth_threshold: '0' })).toThrow('1 or more');
    expect(() => add({ name: 'two words', bandwidth_threshold: '5' })).toThrow('no spaces');
    expect(def.create!.confirm!({ automatic_advertisement: true, prefixes: ['203.0.113.0/24'] })).toContain('203.0.113.0/24 to the whole internet');
    expect([def.create!.confirm!({ automatic_advertisement: false }), def.edit!.confirm!({ automatic_advertisement: true }, { automatic_advertisement: true })]).toEqual([undefined, undefined]);
  });
  it('asks again for networks that a rule which announces by itself did not have before', () => {
    const row = { automatic_advertisement: true, prefixes: ['203.0.113.0/24'] }, ask = (body: object) => def.edit!.confirm!({ automatic_advertisement: true, ...body }, row);
    expect(ask({ prefixes: ['203.0.113.0/24', '198.51.100.0/24'] })).toContain('Cloudflare announces 198.51.100.0/24 to the whole internet');
    expect([ask({ prefixes: ['203.0.113.0/24'], name: 'x' }), ask({ prefixes: [] }), def.edit!.confirm!({ automatic_advertisement: false, prefixes: ['198.51.100.0/24'] }, row)]).toEqual([undefined, undefined, undefined]);
    expect(def.edit!.confirm!({ automatic_advertisement: true, prefixes: row.prefixes }, { ...row, automatic_advertisement: false })).toContain('203.0.113.0/24');
  });
});
