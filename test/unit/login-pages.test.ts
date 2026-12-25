import { describe, expect, it } from 'vitest';
import { appTags, tagProblem } from '../../src/renderer/src/data/trust';
import { assign, contrast, designBody, designProblem, intervalProblem, ownAddress, pageProblem, preview, rotateText, sameDesign, sessionApps, STARTER } from '../../src/renderer/src/lib/login-pages';

describe('the preview of a page', () => {
  it('fills in made-up values as text', () => {
    const shown = preview('<p>{{ app.name }} {{user.email}} {{- ray_id -}}</p>', true);
    expect(shown).toContain('<p>Internal wiki ana@example.com 8f2a1c4b7d3e9a60</p>');
    expect(preview('{{ request.country | upcase }}|', true)).toMatch(/<\/style>\|$/);
  });
  it('shows every part of a condition', () => expect(preview('{% if user.email %}a{% else %}b{%- endif -%}c', true)).toMatch(/abc$/));
  it('leaves an older page as it is written', () => expect(preview('<p>{{ app.name }}{% if x %}</p>', false)).toContain('<p>{{ app.name }}{% if x %}</p>'));
  it('forbids everything before the first word of the page', () => {
    const shown = preview('<!DOCTYPE html><script>alert(1)</script><img src="https://example.com/x.png">', true);
    expect(shown).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">/);
    expect(shown.indexOf('Content-Security-Policy')).toBeLessThan(shown.indexOf('<script>'));
  });
});

describe('a page', () => {
  const others = [{ uid: '1', name: 'Ask the team', type: 'forbidden' }];
  it('needs a name of its own and a text', () => {
    expect(pageProblem({ name: ' ', html: 'x' }, others)).toBe('Enter a name.');
    expect(pageProblem({ name: 'ask the TEAM ', html: 'x' }, others)).toMatch('already a page');
    expect(pageProblem({ name: 'New', html: ' \n' }, others)).toMatch('Enter the HTML');
    expect(pageProblem({ name: 'New', html: STARTER }, others)).toBeNull();
  });
  it('has no scripts and no forms', () => {
    for (const html of ['<script src=x></script>', '<body onload="x()">', '<FORM>']) expect(pageProblem({ name: 'New', html }, [])).toMatch('no scripts');
    expect(pageProblem({ name: 'New', html: '<p>Is somebody online = maybe</p>' }, [])).toBeNull();
  });
});

describe('the pages of an application', () => {
  const all = [{ uid: 'a', type: 'forbidden' }, { uid: 'b', type: 'forbidden' }, { uid: 'c', type: 'identity_denied' }];
  it('replaces only the page of the same kind', () => {
    expect(assign(['a', 'c', 'unknown'], all[1], all, true)).toEqual(['c', 'unknown', 'b']);
    expect(assign(undefined, all[0], all, true)).toEqual(['a']);
  });
  it('takes only this page out', () => expect(assign(['a', 'c'], all[2], all, false)).toEqual(['a']));
  it('knows when people are sent elsewhere', () => {
    const app = { custom_deny_url: 'https://example.com/no', custom_non_identity_deny_url: '' };
    expect([ownAddress(app, 'identity_denied'), ownAddress(app, 'forbidden')]).toEqual(['https://example.com/no', undefined]);
  });
});

describe('the look of the login page', () => {
  it('checks the logo and the colours', () => {
    expect(designProblem({ logo_path: 'http://example.com/a.png' })).toMatch('https://');
    expect(designProblem({ logo_path: 'logo.png' })).toMatch('not complete');
    expect(designProblem({ text_color: 'red' })).toMatch('color of the text');
    expect(designProblem({ logo_path: '', background_color: '#C5ed1b', text_color: '' })).toBeNull();
  });
  it('sends all of it, also what this app does not know', () => {
    const old = { header_text: 'Hi', footer_text: 'Bye', new_thing: 1 };
    expect(designBody(old, { header_text: 'Hello ', footer_text: '', logo_path: '', text_color: '#ffffff' })).toEqual({ header_text: 'Hello', footer_text: '', new_thing: 1, text_color: '#ffffff' });
    expect(sameDesign(old, designBody(old, old))).toBe(true);
    expect(sameDesign(undefined, designBody(undefined, {}))).toBe(true);
  });
  it('measures how well colours can be told apart', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrast('#777777', '#808080')).toBeLessThan(1.2);
  });
});

describe('signing keys', () => {
  const now = Date.parse('2026-05-10T12:00:00Z');
  it('says what stops working, and more if they were just changed', () => {
    expect(rotateText({ last_key_rotation_at: '2026-04-01T00:00:00Z' }, 'acme.example.com', now)).toMatch('https://acme.example.com/cdn-cgi/access/certs');
    expect(rotateText({ last_key_rotation_at: '2026-04-01T00:00:00Z' }, undefined, now)).not.toMatch('two latest');
    expect(rotateText({ last_key_rotation_at: '2026-05-07T00:00:00Z' }, undefined, now)).toMatch('changed 3 days ago');
  });
  it('change every 21 to 365 days', () => expect(['20', '21', '365', '366', '', '30.5'].map((d) => !intervalProblem(d))).toEqual([false, true, true, false, false, false]));
});

it('names the applications of a session once', () => expect(sessionApps({ metadata: { apps: { a: { name: 'Wiki' }, b: { name: 'Wiki' }, c: { hostname: 'x.example.com' } } } })).toEqual(['Wiki', 'x.example.com']));

describe('tags', () => {
  it('have up to 35 letters and digits', () => {
    expect(['Human Resources', 'Büro 2', 'a'.repeat(35)].map(tagProblem)).toEqual([null, null, null]);
    for (const name of ['a'.repeat(36), 'a/b', 'a-b', '']) expect(tagProblem(name)).toMatch('35');
  });
  it('are emptied only when the last one was taken away', () => {
    expect(appTags({ name: 'x' }, { tags: ['a'] })).toEqual({ name: 'x', tags: [] });
    expect(appTags({ name: 'x' }, { tags: [] })).toEqual({ name: 'x' });
    expect(() => appTags({ tags: Array(26).fill('x') })).toThrow('25');
  });
});
