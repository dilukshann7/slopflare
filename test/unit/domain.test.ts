import { describe, expect, it } from 'vitest';
import { acls, checkPeer, detections, newSecret, peers, rangeProblem, tsigs } from '../../src/renderer/src/data/domain';
import { changeRules, expiry, fromRname, hasSecurityFile, peersProblem, readApo, readSnippet, sameFile, securityBody, SNIPPET_STARTERS, snippetNameProblem, snippetUpload, soaBody, toRname, toSecurityForm, toSoaForm, zoneName, type SnippetRule } from '../../src/renderer/src/lib/domain';
import { formProblem, toForm } from '../../src/renderer/src/lib/resource';

describe('sign-in forms', () => {
  it('say in a whole sentence what is missing', () => {
    expect(formProblem(detections.fields!, toForm(detections.fields!), 'create')).toBe('Place of the user name is required.');
    for (const { fields } of [detections, acls, tsigs, peers]) for (const { label } of fields!) expect(label).not.toMatch(/ is$/);
  });
});

const module = (name: string, text?: string) => ({ name, type: 'application/javascript+module', text });

describe('snippets', () => {
  it('refuses names that Cloudflare does not take, or that would replace something', () => {
    expect(snippetNameProblem('add_headers_2')).toBeNull();
    for (const name of ['', 'My_snippet', 'with-dash', 'with space', 'ä', 'snippet_rules']) expect(snippetNameProblem(name), name).toBeTruthy();
    expect(snippetNameProblem('old', ['Old'])).toContain('already');
  });

  it('reads the code, whatever the part of the answer is called', () => {
    expect(readSnippet({ modules: [module('files', 'x')], entrypoint: 'main.js' })).toEqual({ file: 'main.js', text: 'x' });
    expect(readSnippet({ modules: [module('files', 'x')] })).toEqual({ file: 'main.js', text: 'x' });
    expect(readSnippet({ modules: [module('snippet.js', 'x')] })).toEqual({ file: 'snippet.js', text: 'x' });
    expect(readSnippet({ text: 'export default {}', entrypoint: 'a.js' })).toEqual({ file: 'a.js', text: 'export default {}' });
    expect(readSnippet({ modules: [module('files')] })).toBeNull();
    expect(readSnippet({})).toBeNull();
  });
  it('only shows a snippet with several files, because saving one would lose the others', () => {
    const code = readSnippet({ modules: [module('files', 'a'), module('files', 'b')], entrypoint: 'main.js' });
    expect(code?.text).toBe('a');
    expect(code?.locked).toContain('2 files');
    expect(readSnippet({ modules: [module('lib.js', 'a'), module('main.js', 'b')], entrypoint: 'main.js' })).toMatchObject({ file: 'main.js', text: 'b' });
  });

  it('sends the file as the documentation says, without changing the code', async () => {
    const text = 'export default {\n  // Umlaut: ü\r\n};\n\n';
    const { text: body, contentType } = snippetUpload({ file: 'main.js', text });
    const form = await new Response(body, { headers: { 'content-type': contentType! } }).formData();
    expect([...form.keys()]).toEqual(['metadata', 'files']);
    expect(JSON.parse(form.get('metadata') as string)).toEqual({ main_module: 'main.js' });
    const file = form.get('files') as File;
    expect([file.name, file.type]).toEqual(['main.js', 'application/javascript+module']);
    expect(await file.text()).toBe(text);
  });
  it('separates the parts with something else every time', () => {
    const one = snippetUpload({ file: 'a.js', text: '' }).contentType;
    expect(one).toMatch(/^multipart\/form-data; boundary=[\w-]{20,70}$/);
    expect(snippetUpload({ file: 'a.js', text: '' }).contentType).not.toBe(one);
  });
  it('starts with modules', () => {
    for (const { code } of Object.values(SNIPPET_STARTERS)) expect(code).toMatch(/^export default \{\n {2}async fetch\(request\)/);
  });
});

describe('snippet rules', () => {
  const now: SnippetRule[] = [
    { id: '1', snippet_name: 'a', expression: 'true', description: '', enabled: true, last_updated: '2026-01-01' },
    { id: '2', snippet_name: 'b', expression: '(http.host eq "x")', description: null, enabled: false },
    { id: '3', snippet_name: 'c', expression: 'false' },
  ];
  const others = [{ snippet_name: 'a', expression: 'true', description: '', enabled: true }, { snippet_name: 'c', expression: 'false' }];

  it('keeps every other rule, in its place, without what Cloudflare sets itself', () => {
    expect(changeRules(now, now[1], { ...now[1], enabled: true })).toEqual([others[0], { snippet_name: 'b', expression: '(http.host eq "x")', enabled: true }, others[1]]);
    expect(changeRules(now, now[1], null)).toEqual(others);
    expect(changeRules(now, null, { snippet_name: 'd', expression: 'true', enabled: true })).toHaveLength(4);
    expect(changeRules([], null, { snippet_name: 'd', expression: 'true' })).toEqual([{ snippet_name: 'd', expression: 'true' }]);
  });
  it('stops when something else happened in the meantime', () => {
    expect(() => changeRules(now, { ...now[0], expression: 'false' }, null)).toThrow('changed elsewhere');
    expect(() => changeRules(now, { snippet_name: 'gone', expression: 'true' }, null)).toThrow('no longer in the list');
    expect(() => changeRules(now, null, { snippet_name: 'a', expression: 'false' })).toThrow('has a rule already');
  });
  it('finds a rule although it got a new ID', () => expect(changeRules(now.map((r) => ({ ...r, id: `new ${r.id}` })), now[0], null)).toHaveLength(2));
});

describe('security.txt', () => {
  const time = Date.parse('2026-12-01T00:00:00Z');
  const form = { ...toSecurityForm(), contact: 'security@example.com\n+44 20 7946 0000\nhttps://example.com/report', expires: '2027-06-01' };

  it('completes contacts and leaves empty fields out', () => {
    expect(securityBody(form, null, time)).toEqual({ enabled: false, contact: ['mailto:security@example.com', 'tel:+442079460000', 'https://example.com/report'], expires: '2027-06-01T23:59:59Z' });
  });
  it('returns an unchanged file exactly, with its time and its state', () => {
    const file = { enabled: true, contact: ['mailto:a@example.com'], expires: '2027-06-01T08:30:00Z', policy: ['http://example.com/old'], preferred_languages: 'en, de', hiring: null };
    expect(securityBody(toSecurityForm(file), file, time)).toEqual(sameFile(file));
    expect(sameFile(file)).not.toHaveProperty('hiring');
  });
  it('explains what is wrong', () => {
    const wrong = (change: object) => () => securityBody({ ...form, ...change }, null, time);
    expect(wrong({ contact: '' })).toThrow('at least one contact');
    expect(wrong({ contact: 'ask me' })).toThrow('“ask me”');
    expect(wrong({ policy: 'http://example.com' })).toThrow('https://');
    expect(wrong({ encryption: 'my key' })).toThrow('Key for encrypted mail');
    expect(wrong({ expires: '' })).toThrow('Choose the day');
    expect(wrong({ expires: '2026-11-30' })).toThrow('in the future');
    expect(wrong({ preferred_languages: 'English language' })).toThrow('short code');
    expect(wrong({ policy: `https://example.com/${'x'.repeat(2048)}` })).toThrow('too long');
  });
  it('accepts keys that are not web addresses', () => expect(securityBody({ ...form, encryption: 'openpgp4fpr:5F2DE5521C63A801AB59CCB603D49DE44B29100F' }, null, time).encryption).toHaveLength(1));
  it('knows whether there is a file, and whether it is still good', () => {
    expect([null, {}, { contact: null }, { contact: [] }].map(hasSecurityFile)).toEqual([false, false, false, false]);
    expect([undefined, '2026-11-30T00:00:00Z', '2026-12-20T00:00:00Z', '2027-06-01T00:00:00Z'].map((t) => expiry(t, time))).toEqual(['expired', 'expired', 'soon', 'later']);
  });
});

describe('DNS settings', () => {
  const soa = { mname: null, rname: 'john\\.doe.example.com', refresh: 10_000, retry: 2400, expire: 604_800, min_ttl: 1800, ttl: 3600 };

  it('writes the contact as an SOA record needs it, and back', () => {
    expect(toRname('john.doe@example.com')).toBe('john\\.doe.example.com');
    expect(fromRname('john\\.doe.example.com')).toBe('john.doe@example.com');
    expect(fromRname('dns.cloudflare.com.')).toBe('dns@cloudflare.com');
    expect(fromRname('')).toBe('');
  });
  it('keeps an unchanged record', () => {
    expect(soaBody(toSoaForm(soa), soa)).toEqual(soa);
    expect(soaBody(toSoaForm({ ...soa, rname: 'dns.cloudflare.com.' }), { ...soa, rname: 'dns.cloudflare.com.' }).rname).toBe('dns.cloudflare.com.');
  });
  it('checks the limits and what has to fit together', () => {
    const wrong = (change: object) => () => soaBody({ ...toSoaForm(soa), ...change }, soa);
    expect(wrong({ refresh: '599' })).toThrow('Refresh must be a whole number from 600 to 86,400.');
    expect(wrong({ ttl: '1.5' })).toThrow('TTL of this record');
    expect(wrong({ retry: '20000' })).toThrow('Retry must not be longer');
    expect(wrong({ rname: 'nobody' })).toThrow('email address');
    expect(wrong({ mname: 'not a name' })).toThrow('nameserver');
  });
  it('reads the setting for WordPress, which can be a word', () => {
    expect(readApo('off')).toBeNull();
    expect(readApo(null)).toBeNull();
    expect(readApo({ enabled: true })).toEqual({ enabled: true });
  });
});

describe('zone transfers', () => {
  const peers = [{ id: '1', name: 'One', ip: '192.0.2.1', tsig_id: 'k' }, { id: '2', name: 'Two', ip: '192.0.2.2', tsig_id: 'k' }, { id: '3', name: 'Three' }];

  it('names a domain with a dot at the end', () => expect([zoneName('example.com'), zoneName('example.com.')]).toEqual(['example.com.', 'example.com.']));
  it('checks peers that are used together', () => {
    expect(peersProblem(['1', '2'], peers, 'in')).toBeNull();
    expect(peersProblem(['3'], peers, 'out')).toBeNull();
    expect(peersProblem([], peers, 'out')).toContain('at least one');
    expect(peersProblem(['1', '3'], peers, 'out')).toContain('TSIG');
    expect(peersProblem(['3'], peers, 'in')).toContain('Three');
    expect(peersProblem(Array.from({ length: 31 }, (_, i) => String(i)), [], 'out')).toContain('30');
  });
  it('checks address ranges', () => {
    for (const good of ['192.0.2.53', '192.0.2.0/28', '192.0.2.0/24', '2001:db8::/64', '2001:db8::1']) expect(rangeProblem(good), good).toBeNull();
    for (const bad of ['', 'example.com', '192.0.2.0/33', '10.0.0.0/8', '2001:db8::/48', '192.0.2.0/28/1', '300.0.0.1']) expect(rangeProblem(bad), bad).toBeTruthy();
    expect(() => acls.create!.prepare!({ name: 'x', ip_range: '10.0.0.0/8' }, { picked: {} })).toThrow('too large');
  });
  it('checks a peer', () => {
    expect(checkPeer({ name: 'x' })).toEqual({ name: 'x' });
    expect(checkPeer({ name: 'x', ip: '2001:db8::1', port: 53 }).port).toBe(53);
    expect(() => checkPeer({ name: 'x', ip: 'ns1.example.com' })).toThrow('not an IP address');
    expect(() => checkPeer({ name: 'x', port: 70_000 })).toThrow('Port');
  });
  it('makes a secret of the right length, but keeps one that was entered', () => {
    const make = (body: object) => tsigs.create!.prepare!({ name: 'tsig.example.com.', algo: 'hmac-sha512.', ...body }, { picked: {} }) as { secret: string };
    expect(atob(make({}).secret)).toHaveLength(64);
    expect(make({}).secret).not.toBe(make({}).secret);
    expect(make({ secret: 'mine' }).secret).toBe('mine');
    expect(atob(newSecret('hmac-sha256.'))).toHaveLength(32);
    expect(() => make({ name: 'my key' })).toThrow('domain name');
  });
  it('never keeps the secret of a key in a list', () => expect(tsigs.hide).toEqual(['secret']));
});
