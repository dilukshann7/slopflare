import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { advice, base64Bytes, fileName, missing, NEW_RUN, readRun, readSessions, runRequest, type RunForm } from '../../src/renderer/src/lib/browser-run';
import { ASSETS, assetProblem, baseModels, fineTuneProblem, readFineTunes } from '../../src/renderer/src/lib/fine-tunes';
import { parentOf, readAsn, readDomain, readHistory, readHostnames, readIp, readSubnets, readTarget, readWhois, stateText, verdictOf } from '../../src/renderer/src/lib/lookup';
import { endings, isPicture, readConverted, textName } from '../../src/renderer/src/lib/to-markdown';
import { startMock, TOKEN } from '../mock/server.mjs';

describe('what to look up', () => {
  it.each([
    ['example.com', 'domain', 'example.com'], [' WWW.Example.com. ', 'domain', 'www.example.com'], ['https://shop.example.com:8443/cart?id=1', 'domain', 'shop.example.com'], ['bücher.example', 'domain', 'xn--bcher-kva.example'], ['_dmarc.example.com', 'domain', '_dmarc.example.com'],
    ['192.0.2.1', 'ip4', '192.0.2.1'], ['http://192.0.2.1/', 'ip4', '192.0.2.1'], ['192.0.2.1:443', 'ip4', '192.0.2.1'],
    ['2001:DB8:0:0::1', 'ip6', '2001:db8::1'], ['[2001:db8::1]:443', 'ip6', '2001:db8::1'],
    ['AS64500', 'asn', 'AS64500'], ['as 64500', 'asn', 'AS64500'], ['ASN64500', 'asn', 'AS64500'], ['64500', 'asn', 'AS64500'],
  ])('understands %s', (typed, kind, value) => expect(readTarget(typed)).toEqual({ kind, value }));
  it.each(['', 'example', 'two words', 'person@example.com', '1.2.3', '192.0.2.300', '192.0.2.0/24', '2001:db8::/32', '0', 'AS4294967296', '-a.example.com', 'exa$mple.com'])('refuses "%s"', (typed) => expect(readTarget(typed)).toHaveProperty('problem'));
  it('asks nothing about names and addresses that exist only in private networks', () => {
    for (const typed of ['10.0.0.1', '192.168.1.1', '127.0.0.1', '::1', 'fd00::1', 'fe80::1']) expect(readTarget(typed)).toEqual({ problem: expect.stringContaining('private networks') });
    expect(readTarget('printer.local')).toEqual({ problem: expect.stringContaining('only inside a network') });
  });
  it('finds itself again in the address of the page', () => {
    for (const typed of ['example.com', '192.0.2.1', '2001:db8::1', 'AS64500']) expect((readTarget(typed) as { value: string }).value).toBe(typed);
  });
});

describe('answers about domains', () => {
  it('joins what a name has and what it takes from its domain', () => {
    expect(readDomain({ risk_types: [{ id: 131, name: 'Phishing' }], inherited_risk_types: [{ name: 'Phishing' }, { name: 'Malware' }], content_categories: [{ name: 'Technology' }, { name: 'Phishing' }], inherited_content_categories: [{ name: 'Technology' }], inherited_from: 'example.com', risk_score: 0, popularity_rank: 7, resolves_to_refs: [{ id: 'a', value: '192.0.2.1' }, {}], application: { name: 'SHOP' }, additional_information: { suspected_malware_family: '' } }))
      .toEqual({ risks: ['Phishing', 'Malware'], categories: ['Technology'], from: 'example.com', score: 0, rank: 7, pointsTo: ['192.0.2.1'], application: 'SHOP' });
  });
  it('does not invent what is missing', () => {
    const nothing = { risks: [], categories: [], from: undefined, score: undefined, rank: undefined, pointsTo: [], application: undefined };
    expect(readDomain(null)).toEqual(nothing);
    expect(readDomain({ inherited_from: 'example.com' })).toEqual(nothing);
  });
  it('sees no risk only when nothing in the answer speaks of one', () => {
    const verdict = (answer: object) => { const { risks, score } = readDomain(answer); return verdictOf(risks, score); };
    expect([{}, { risk_score: 0 }, { risk_score: 0.5 }].map(verdict)).toEqual(['clean', 'clean', 'clean']);
    expect(verdict({ risk_score: 0.95 })).toBe('none');
    expect(verdict({ risk_types: [{ name: 'Phishing' }], risk_score: 0.95 })).toBe('malicious');
    expect(verdict({ risk_types: [], additional_information: { suspected_malware_family: 'conficker' } })).toBe('malicious');
    expect(readDomain({ additional_information: { suspected_malware_family: 'conficker' } }).risks).toEqual(['Suspected malware: conficker']);
  });
  it('reads a registration', () => {
    expect(readWhois({ found: true, registrar: 'Example Registrar', registrant: 'REDACTED FOR PRIVACY', registrant_country: 'nl', created_date: '2009-02-17T22:07:54.000Z', expiration_date: 'soon', expiration_date_raw: '2033-02-17T22:07:54Z', nameservers: ['NS1.example.net.', 'ns1.example.net'], status: ['clientTransferProhibited https://icann.org/epp#clientTransferProhibited', 'servertransferprohibited'], dnssec: false }))
      .toEqual({ found: true, registrar: 'Example Registrar', owner: 'Not public', country: 'NL', created: '2009-02-17T22:07:54.000Z', updated: undefined, expires: '2033-02-17T22:07:54Z', nameservers: ['ns1.example.net'], states: ['Cannot be moved to another registrar'], dnssec: false });
    expect(readWhois({ found: false }).found).toBe(false);
  });
  it('explains the states of a domain, and keeps those it does not know', () => {
    expect(['client hold', 'serverHold', 'ok', 'redemptionPeriod', 'somethingNew (https://example.com)'].map(stateText)).toEqual(['Switched off', 'Switched off', 'Active', 'Deleted, and can still be restored', 'somethingNew']);
  });
  it('knows the name above', () => expect(['www.example.com', 'a.b.example.com', 'example.com'].map(parentOf)).toEqual(['example.com', 'b.example.com', undefined]));
  it('does not take an ending such as co.uk for a domain', () => {
    expect(['example.co.uk', 'example.com.au', 'example.ac.nz'].map(parentOf)).toEqual([undefined, undefined, undefined]);
    expect(['www.example.co.uk', 'shop.co.example', 'www.co.com'].map(parentOf)).toEqual(['example.co.uk', 'co.example', 'co.com']);
  });
  it('lists earlier categories, the newest first', () => {
    const answer = [{ categorizations: [{ categories: [{ name: 'Garden' }], start: '2020-01-01', end: '2024-05-01' }, { categories: [], start: '2019-01-01' }, { categories: [{ name: 'Technology' }], start: '2024-05-01' }] }];
    const periods = [{ categories: ['Technology'], from: '2024-05-01', to: undefined }, { categories: ['Garden'], from: '2020-01-01', to: '2024-05-01' }];
    expect(readHistory(answer)).toEqual(periods);
    expect(readHistory(answer[0])).toEqual(periods);
    expect(readHistory(null)).toEqual([]);
  });
});

describe('answers about addresses and networks', () => {
  it('reads an address', () => {
    expect(readIp([{ ip: '192.0.2.1', belongs_to_ref: { value: '64500', description: 'EXAMPLENET', country: 'NL', type: 'isp' }, risk_types: [], ptr_lookup: { ptr_domains: ['host.example.net'] } }])).toEqual({ network: { asn: 'AS64500', name: 'EXAMPLENET', country: 'NL', kind: 'Internet provider' }, risks: [], names: ['host.example.net'] });
    expect(readIp([])).toEqual({ network: undefined, risks: [], names: [] });
  });
  it('reads a network in both documented forms', () => {
    expect(readAsn(64500)).toMatchObject({ asn: 'AS64500', name: undefined });
    expect(readAsn({ asn: 64500, description: 'EXAMPLENET', country: 'NL', type: 'something_new' })).toEqual({ asn: 'AS64500', name: 'EXAMPLENET', country: 'NL', kind: 'something_new' });
  });
  it('reads ranges and names', () => {
    expect(readSubnets({ count: 2, ip_count_total: 512, subnets: ['192.0.2.0/24', '198.51.100.0/24'] })).toEqual({ count: 2, addresses: 512, list: ['192.0.2.0/24', '198.51.100.0/24'] });
    expect(readSubnets(null)).toEqual({ count: 0, addresses: undefined, list: [] });
    expect(readHostnames({ reverse_records: [{ hostname: 'www.example.com.', first_seen: '2026-12-01', last_seen: '2026-12-20' }, {}] })).toEqual([{ name: 'www.example.com', first: '2026-12-01', last: '2026-12-20' }]);
  });
});

describe('a page in Browser Run', () => {
  const ask = (change: Partial<RunForm>) => runRequest({ ...NEW_RUN, address: 'example.com', ...change });

  it('asks for two formats at least, and sends only the options that count', () => {
    expect(ask({})).toEqual({ url: 'https://example.com/', risky: false, body: { url: 'https://example.com/', formats: ['screenshot', 'content'], viewport: { width: 1440, height: 900 }, gotoOptions: { waitUntil: 'load' }, screenshotOptions: { fullPage: false } } });
    expect(ask({ formats: ['content'], size: 'phone' })).toMatchObject({ body: { formats: ['content', 'links'], viewport: { width: 390, isMobile: true } } });
    const pdf = ask({ formats: ['pdf', 'markdown'], landscape: true, paper: 'letter', size: 'own', width: '800', height: '600' });
    expect(pdf).toMatchObject({ body: { formats: ['pdf', 'markdown'], viewport: { width: 800, height: 600 }, pdfOptions: { format: 'letter', landscape: true, printBackground: true } } });
    expect(pdf).not.toHaveProperty('body.screenshotOptions');
  });
  it('refuses what Cloudflare cannot open', () => {
    for (const address of ['', 'two words', 'ftp://example.com', 'https://user:pw@example.com', 'localhost:3000', 'http://192.168.0.1', 'nas.local', 'intranet']) expect(ask({ address }), address).toHaveProperty('problem');
    expect(ask({ formats: [] })).toHaveProperty('problem');
    for (const width of ['', '199', '4001', '800.5', 'wide']) expect(ask({ size: 'own', width }), width).toHaveProperty('problem');
    expect(ask({ size: 'computer', width: '' })).not.toHaveProperty('problem');
  });
  it('notices private addresses', () => {
    expect(ask({ address: 'https://example.com/reset/abc' })).toMatchObject({ risky: true });
    expect(ask({ address: 'https://example.com/?token=1' })).toMatchObject({ risky: true });
    expect(ask({ address: 'https://news.example.com/unsubscribe?u=4f1c&id=9a2' })).toMatchObject({ risky: true });
  });
  it('keeps only what was asked for, and says what is missing', () => {
    const run = readRun({ screenshot: 'AAAA', content: '<p>', links: ['https://example.com/a', 'https://example.com/a', 5] }, { url: 'https://example.com/', formats: ['screenshot', 'pdf', 'links'], at: 1, ms: 2 });
    expect(run).toEqual({ url: 'https://example.com/', at: 1, ms: 2, picture: 'AAAA', pdf: undefined, markdown: undefined, html: undefined, links: ['https://example.com/a'] });
    expect(missing(run, ['screenshot', 'pdf', 'links'])).toEqual(['PDF']);
    expect(readRun({}, { url: 'https://example.com', formats: ['links'], at: 1, ms: 2, meta: { status: 404, title: ' ', finalUrl: 'https://example.com/' } })).toMatchObject({ status: 404, title: undefined, arrived: undefined });
    expect(readRun({}, { url: 'https://example.com/', formats: ['links'], at: 1, ms: 2, meta: { status: 200, title: 'Shop', finalUrl: 'https://www.example.com/' } })).toMatchObject({ title: 'Shop', arrived: 'https://www.example.com/' });
    expect(missing(readRun(null, { url: 'https://example.com/', formats: ['content'], at: 1, ms: 2 }), ['content'])).toEqual(['HTML']);
  });
  it('knows the size of a file, and puts nothing private into its name', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'abcd']) expect(base64Bytes(Buffer.from(text).toString('base64'))).toBe(text.length);
    expect(fileName('https://example.com/reset/abc?token=1', 'page.pdf')).toBe('example.com-page.pdf');
  });
  it('says what to do', () => {
    expect(advice(429, 'Browser time limit exceeded for today')).toContain('midnight');
    expect(advice(429, 'Rate limit exceeded')).toContain('10 seconds');
    expect(advice(422, 'Navigation timeout of 30000 ms exceeded')).toContain('in time');
    expect(advice(500, 'Unknown')).toBeUndefined();
  });
  it('lists open browsers without their secret addresses', () => {
    const list = readSessions([{ sessionId: 'a', startTime: 1, webSocketDebuggerUrl: 'wss://example.com/?jwt=x' }, { sessionId: 'b', startTime: 2, connectionId: 'c' }, { sessionId: 'over', startTime: 3, endTime: 4 }, {}]);
    expect(list).toEqual([{ id: 'b', started: 2, used: true }, { id: 'a', started: 1, used: false }]);
    expect(readSessions({})).toEqual([]);
  });
});

describe('fine-tuned models', () => {
  const row = { id: '1', name: 'b', model: '@cf/x', description: '', created_at: '2026-12-01T00:00:00Z' };
  const read = { id: '1', name: 'b', model: '@cf/x', description: undefined, created: '2026-12-01T00:00:00Z' };

  it('reads the list in every documented form', () => {
    for (const answer of [row, [row], [[row]]]) expect(readFineTunes(answer)).toEqual([read]);
    for (const answer of [null, [], [[]], {}]) expect(readFineTunes(answer)).toEqual([]);
  });
  it('checks the form', () => {
    const problem = (change: object, existing = [read]) => fineTuneProblem({ name: 'new', model: '@cf/x', description: '', ...change }, existing);
    expect(problem({})).toBeUndefined();
    for (const change of [{ name: ' ' }, { name: 'B' }, { name: 'two words' }, { name: 'a/b' }, { name: 'cf-public-x' }, { model: '' }]) expect(problem(change), JSON.stringify(change)).toBeTruthy();
    expect(problem({}, Array.from({ length: 100 }, (_, i) => ({ ...read, name: `n${i}` })))).toContain('100');
  });
  it('offers only models that take an adapter', () => expect(baseModels([{ name: 'b', properties: [{ property_id: 'lora', value: 'true' }] }, { name: 'c', properties: [{ property_id: 'lora', value: 'false' }] }, { name: 'a', properties: [{ property_id: 'lora', value: true }] }, { name: 'd' }])).toEqual(['a', 'b']));
  it('takes only the two files with their exact names', () => {
    const [config, model] = ASSETS;
    expect(assetProblem(config, { name: 'adapter_config.json', size: 900 })).toBeUndefined();
    expect(assetProblem(config, { name: 'adapter_config (1).json', size: 900 })).toContain('adapter_config.json');
    expect(assetProblem(model, { name: 'adapter_model.safetensors', size: 0 })).toContain('empty');
    expect(assetProblem(model, { name: 'adapter_model.safetensors', size: 300e6 })).toContain('300 MB');
  });
});

describe('files to Markdown', () => {
  it('reads the list of formats', () => expect(endings([{ extension: '.PDF' }, { extension: '.pdf' }, { extension: 'docx' }, { extension: '.*' }, null])).toEqual(['docx', 'pdf']));
  it('knows which files AI looks at', () => expect(['a.PNG', 'b.svg', 'c.pdf', 'png'].map(isPicture)).toEqual([true, true, false, false]));
  it('sees a failure in an answer that worked', () => {
    expect(readConverted([{ format: 'markdown', data: '# A', tokens: '12' }])).toEqual({ text: '# A', tokens: 12 });
    expect(readConverted([{ format: 'error', error: 'Not readable' }])).toEqual({ error: 'Not readable' });
    for (const answer of [[], null, [{ format: 'markdown' }]]) expect(readConverted(answer)).toEqual({ error: expect.any(String) });
  });
  it('names the text after its file', () => expect(['report.final.pdf', 'notes', '.csv'].map(textName)).toEqual(['report.final', 'notes', 'text']));
});

describe('with the mock', () => {
  let mock: Awaited<ReturnType<typeof startMock>>, client: CloudflareClient, base: string;
  beforeAll(async () => {
    mock = await startMock();
    client = new CloudflareClient(() => TOKEN, mock.base);
    base = `/accounts/${mock.db.accounts[0].id}`;
  });
  afterAll(() => mock.close());

  it('gets a picture and a PDF of any size inside one JSON answer', async () => {
    const request = runRequest({ ...NEW_RUN, address: 'example.com', formats: ['screenshot', 'pdf'], fullPage: true });
    if ('problem' in request) throw new Error(request.problem);
    const res = await client.request({ method: 'POST', path: `${base}/browser-run/snapshot`, body: request.body });
    const run = readRun(res.result, { url: request.url, formats: ['screenshot', 'pdf'], at: 0, ms: 0 });
    expect(Buffer.from(run.picture!, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(Buffer.from(run.pdf!, 'base64').subarray(0, 4).toString()).toBe('%PDF');
  });
  it('reads lists that come without the usual envelope', async () => {
    expect(readSessions((await client.request({ path: `${base}/browser-run/devtools/session` })).result)).toHaveLength(2);
    expect(readSubnets((await client.request({ path: `${base}/intel/asn/64500/subnets` })).result)).toMatchObject({ count: 164, addresses: 262_144 });
  });
});
