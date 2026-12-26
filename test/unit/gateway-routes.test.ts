import { describe, expect, it } from 'vitest';
import {
  conditionText, connect, describe as describeStep, differences, draw, fromCondition, insert, isLive, listAt, modelsOf, newRoute, newVersion, NODE, outputsOf, problemsOf, removeStep, routeNameProblem, setProperties, setShares, splitModel, stepNames, stepsOf, TEMPLATES, toCondition, unused,
  type Step, type Version,
} from '../../src/renderer/src/lib/gateway-routes';

const to = (elementId: string) => ({ elementId });
const model = (id: string, name: string, success: string, fallback: string): Step => ({ id, type: 'model', properties: { provider: 'openai', model: name, timeout: 60_000, retries: 2 }, outputs: { success: to(success), fallback: to(fallback) } });
/** Paying users get a limit, others the small model, which also is the last resort. */
const steps: Step[] = [
  { id: 'start', type: 'start', outputs: { next: to('plan') } },
  { id: 'plan', type: 'conditional', properties: { conditions: { 'metadata.plan': { $eq: 'paid' } } }, outputs: { false: to('small'), true: to('limit') } },
  { id: 'limit', type: 'rate', properties: { limitType: 'cost', key: 'metadata.user_id', limit: 5, window: 86_400 }, outputs: { success: to('large'), fallback: to('small') } },
  model('large', 'chat-large', 'end', 'small'),
  model('small', 'chat-small', 'end', 'end'),
  { id: 'end', type: 'end', outputs: {} },
];
const texts = (list: Step[]) => problemsOf(list).map((p) => p.text);

describe('reading a route', () => {
  it('takes the list itself, or what holds it, as text or not', () => {
    expect(stepsOf(JSON.stringify(steps))).toEqual(steps);
    expect(stepsOf({ elements: steps })).toEqual(steps);
    expect(() => stepsOf('{')).toThrow('not valid JSON');
    expect(() => stepsOf('{"a":1}')).toThrow('list of steps');
    expect(() => stepsOf([{ id: 'a' }])).toThrow('Step 1 needs an "id" and a "type"');
    expect(() => stepsOf([{ id: 'a', type: 'end' }])).toThrow('needs "outputs"');
    expect(() => stepsOf([{ id: 'a', type: 'start', outputs: { next: 'b' } }])).toThrow('The output "next" of the step "a"');
  });
  it('says what a condition means', () => {
    expect(conditionText({ 'metadata.plan': { $eq: 'free' } })).toBe('plan is “free”');
    expect(conditionText({ 'metadata.country': { $in: ['US', 'CA'] }, 'metadata.beta': true })).toBe('country is “US” or “CA” and beta is true');
    expect(conditionText({ $or: [{ 'metadata.a': { $ne: 1 } }, { $and: [{ 'metadata.b': { $contains: 'x' } }, { 'metadata.c': { $gt: 5 } }] }] })).toBe('a is not 1 or (b has “x” and c is over 5)');
    expect(conditionText({ $not: { 'metadata.a': { $eq: null } } })).toBe('not (a is nothing)');
    expect(conditionText({})).toBe('nothing is set yet');
  });
  it('shows a condition in the form only if nothing gets lost', () => {
    for (const c of [{ 'metadata.plan': { $eq: 'free' } }, { 'metadata.n': { $ne: 5 } }, { 'metadata.on': { $eq: false } }, { 'metadata.cf.user_id': { $in: ['a', 'b'] } }, { 'metadata.groups': { $contains: 'finance' } }, { 'metadata.n': { $eq: '5' } }]) expect(fromCondition(toCondition(c)!)).toEqual(c);
    for (const c of [{ $and: [] }, { 'metadata.a': { $eq: 1 }, 'metadata.b': { $eq: 2 } }, { 'metadata.a': { $gt: 1 } }, { 'metadata.a': { $gte: 1, $lte: 5 } }, { 'metadata.a': { $in: [1, 2] } }, { 'metadata.a': { $eq: null } }, {}, null]) expect(toCondition(c)).toBeNull();
    // The short form means the same.
    expect(toCondition({ 'metadata.plan': 'free' })).toEqual({ key: 'plan', op: '$eq', kind: 'text', value: 'free' });
  });
  it('puts every step in words', () => {
    expect(steps.map((s) => describeStep(s))).toEqual([
      { title: 'Request', detail: '' }, { title: 'Condition', detail: 'If plan is “paid”' }, { title: 'Budget', detail: '$5.00 per day, for each user_id' },
      { title: 'chat-large', detail: 'OpenAI, 60 s, 2 retries' }, { title: 'chat-small', detail: 'OpenAI, 60 s, 2 retries' }, { title: 'Answer', detail: '' },
    ]);
    expect(describeStep({ id: 'x', type: 'rate', properties: { limitType: 'count', key: 'metadata.team', limit: 2500, window: 7200 }, outputs: {} }).detail).toBe('2,500 requests per 2 hours, for each team');
    expect(describeStep({ id: 'x', type: 'something-new', outputs: {} })).toEqual({ title: 'something-new', detail: 'Only shown as JSON' });
    expect([...stepNames([...steps, { ...steps[4], id: 'small2' }]).values()]).toEqual(['Request', 'Condition: If plan is “paid”', 'Budget: $5.00 per day, for each user_id', 'chat-large', 'chat-small', 'Answer', 'chat-small (2)']);
    expect(outputsOf(steps[1])).toEqual([['true', 'limit'], ['false', 'small']]);
    expect(modelsOf(steps)).toEqual([{ provider: 'openai', model: 'chat-large' }, { provider: 'openai', model: 'chat-small' }]);
  });
});

describe('checking a route', () => {
  it('finds nothing wrong with one that works', () => {
    expect(texts(steps)).toEqual([]);
    for (const t of TEMPLATES) expect(texts(newRoute(t.id, 'openai/chat-large', '@cf/example/small'))).toEqual([]);
  });
  it('finds what cannot work', () => {
    expect(texts([])).toEqual(['The route has no start.', 'The route has no end.']);
    expect(texts(connect(steps, 'large', 'fallback', 'nowhere'))).toEqual(['chat-large: the way “Fails” leads to a step that does not exist.']);
    expect(texts(connect(steps, 'small', 'fallback', 'plan'))).toEqual(['The route goes in a circle. Every way must come to an end.']);
    expect(texts(setProperties(steps, 'large', { model: ' ', timeout: 0, retries: 1.5 }))).toHaveLength(3);
    expect(texts(setProperties(steps, 'limit', { key: 'metadata.', limit: 0, window: -1 }))).toHaveLength(3);
    expect(texts(setProperties(steps, 'plan', { conditions: { 'metadata.plan': { $eq: ' ' } } }))).toEqual(['A condition needs a label and a value to compare with.']);
    expect(texts([...steps, { ...steps[4] }])).toContain('Two steps have the ID small.');
    expect(texts([...steps.slice(0, 1), { ...steps[1], outputs: { true: to('limit') } }, ...steps.slice(2)])).toEqual(['Condition: the way “No” is missing.']);
  });
  it('lets a missing way for failures be, because Cloudflare does', () => {
    expect(texts(steps.map((s) => (s.id === 'small' ? { ...s, outputs: { success: to('end') } } : s)))).toEqual([]);
  });
  it('checks the shares of a split', () => {
    const split = (outputs: Step['outputs']): Step[] => [{ id: 'start', type: 'start', outputs: { next: to('s') } }, { id: 's', type: 'percentage', outputs }, { id: 'end', type: 'end', outputs: {} }];
    expect(texts(split({ '10%': to('end'), '90%': to('end') }))).toEqual([]);
    expect(texts(split({ '33.3%': to('end'), '66.7%': to('end') }))).toEqual([]);
    expect(texts(split({ '10%': to('end'), '80%': to('end') }))).toEqual(['Split: the shares add up to 90%. They must add up to 100%.']);
    expect(texts(split({ a: to('end') }))).toEqual(['Split: every share must be a number over 0, such as 10%.']);
    expect(() => setShares(split({}), 's', [['50', 'end'], ['50 %', 'end']])).toThrow('cannot have the same share');
    expect(setShares(split({}), 's', [['49', 'end'], ['51%', 'end']])[1].outputs).toEqual({ '49%': to('end'), '51%': to('end') });
  });
});

describe('changing a route', () => {
  it('keeps what the app does not know', () => {
    const odd = steps.map((s) => (s.id === 'large' ? { ...s, position: { x: 1 }, properties: { ...s.properties, temperature: 0.2 }, outputs: { ...s.outputs, success: { elementId: 'end', color: 'red' } } } : s)) as Step[];
    const next = connect(setProperties(odd, 'large', { retries: 0 }), 'large', 'success', 'small');
    expect(next[3]).toEqual({ ...odd[3], properties: { ...odd[3].properties, retries: 0 }, outputs: { success: { elementId: 'small', color: 'red' }, fallback: to('small') } });
    expect(odd[3].properties).toMatchObject({ retries: 2 });
  });
  it.each(['model', 'conditional', 'rate', 'percentage'] as const)('puts a new step into a way: %s', (kind) => {
    const made = insert(steps, 'limit', 'success', kind), step = made.steps.find((s) => s.id === made.id)!;
    expect(made.steps).toHaveLength(steps.length + 1);
    expect(made.steps.find((s) => s.id === 'limit')!.outputs).toEqual({ success: to(made.id), fallback: to('small') });
    expect(Object.values(step.outputs).map((o) => o.elementId)).toEqual(kind === 'model' ? ['end', 'large'] : ['large', 'large']);
    expect(problemsOf(made.steps).every((p) => p.step === made.id)).toBe(true);
    // Taking it out again leaves the route as it was.
    expect(removeStep(made.steps, made.id).steps).toEqual(steps);
    expect(insert(made.steps, 'start', 'next', kind).id).not.toBe(made.id);
  });
  it('takes a step out with everything that only it led to', () => {
    const { steps: left, gone } = removeStep(steps, 'plan');
    expect(gone.map((s) => s.id)).toEqual(['plan', 'limit', 'large']);
    expect(left.map((s) => s.id)).toEqual(['start', 'small', 'end']);
    expect(texts(left)).toEqual([]);
    expect(texts(removeStep(steps, 'small').steps)).toEqual([]);
  });
  it('names steps that nothing leads to', () => {
    expect(unused(steps)).toEqual([]);
    expect(unused(connect(steps, 'plan', 'true', 'small')).map((s) => s.id)).toEqual(['limit', 'large']);
  });
  it('says what is different in another version', () => {
    expect(differences(steps, steps)).toEqual([]);
    expect(differences(steps, setProperties(steps, 'large', { model: 'chat-new' }))).toEqual(['Uses the model chat-new from OpenAI, which it did not use before.', 'Does not use the model chat-large from OpenAI any more.']);
    expect(differences(steps, setProperties(steps, 'limit', { limit: 2 }))).toEqual(['Changes: budget ($5.00 per day, for each user_id) to budget ($2.00 per day, for each user_id).']);
    expect(differences(steps, removeStep(steps, 'limit').steps)).toEqual(expect.arrayContaining(['Removes: budget ($5.00 per day, for each user_id).', 'Goes on in another way after condition (If plan is “paid”).']));
    const a = newRoute('split', 'openai/a', 'openai/b'), b = setShares(a, 'split_1', [['50.1', 'model_1'], ['49.9', 'model_2']]);
    expect(differences(a, b)).toEqual(['Splits as 50.1% / 49.9%, before as 90% / 10%.']);
  });
  it('notices another first step, and models that change places', () => {
    expect(differences(steps, connect(steps, 'start', 'next', 'small'))).toEqual(['Begins with the model chat-small, before with condition (If plan is “paid”).']);
    const [large, small] = ['large', 'small'].map((id) => steps.find((s) => s.id === id)!.properties!), swapped = setProperties(setProperties(steps, 'large', { model: small.model }), 'small', { model: large.model });
    expect(differences(steps, swapped)).toEqual([expect.stringMatching(/^Changes: the model chat-large to the model chat-small, OpenAI/), expect.stringMatching(/^Changes: the model chat-small to the model chat-large, OpenAI/)]);
    // The old model is still used by another step, so only the name of the new one would say too little.
    const twice = setProperties(steps, 'small', { model: large.model });
    expect(differences(twice, setProperties(twice, 'small', { model: 'chat-new' }))).toEqual(['Uses the model chat-new from OpenAI, which it did not use before.', expect.stringMatching(/^Changes: the model chat-large to the model chat-new/)]);
  });
  it('is never silent about a difference', () => {
    const twins = newRoute('split', 'openai/a', 'openai/a'), swapped = connect(twins, 'start', 'next', twins.find((s) => s.type === 'model')!.id);
    expect(differences(twins, swapped)).not.toEqual([]);
    const again = steps.map((s) => (s.id === 'start' ? { ...s, outputs: { next: { elementId: 'copy' } } } : s)).concat({ ...steps.find((s) => s.id === 'plan')!, id: 'copy' });
    expect(differences(again, connect(again, 'start', 'next', 'plan'))).toEqual(['Its steps are linked in another way.']);
    expect(differences(steps, [...steps].reverse())).toEqual([]);
  });
});

describe('versions', () => {
  const v = (version_id: string, list: Step[] = steps, active = 'false'): Version => ({ version_id, active, created_at: '', data: JSON.stringify(list) });
  it('finds the version that was just saved', () => {
    expect(newVersion([v('1')], [v('2'), v('1')], steps)).toBe('2');
    expect(newVersion([v('1')], [v('1')], steps)).toBeNull();
    const other = removeStep(steps, 'plan').steps;
    expect(newVersion([v('1')], [v('3', other), v('2'), v('1')], steps)).toBe('2');
    expect(newVersion([v('1')], [v('3'), v('2'), v('1')], steps)).toBeNull();
  });
  it('knows which one is live', () => {
    expect([isLive(v('1', steps, 'true')), isLive(v('1', steps, 'false'))]).toEqual([true, false]);
    // What is deployed counts more than the mark of a version.
    expect(isLive(v('1', steps, 'true'), { id: 'r', name: 'r', deployment: { deployment_id: 'd', version_id: '2', created_at: '' } })).toBe(false);
  });
  it('reads lists wherever Cloudflare puts them', () => {
    expect(listAt({ data: { routes: [1] } }, 'routes')).toEqual([1]);
    expect([listAt({ routes: [1] }, 'routes'), listAt([1], 'routes'), listAt({ data: { routes: [] } }, 'routes'), listAt({ data: { routes: null } }, 'routes')]).toEqual([[1], [1], [], []]);
    // What cannot be read must not look like an empty list.
    for (const odd of [undefined, {}, { data: {} }]) expect(() => listAt(odd, 'routes')).toThrow('cannot read');
  });
  it('checks names, which stand in the requests of apps', () => {
    expect([routeNameProblem('support-v2', ['x']), routeNameProblem('', []), routeNameProblem('a b', []), routeNameProblem('a/b', []), routeNameProblem('x', ['x'])].map((t) => t === null)).toEqual([true, false, false, false, false]);
    expect([splitModel('openai/gpt'), splitModel('@cf/meta/llama'), splitModel('workers-ai/@cf/meta/llama'), splitModel('gpt')]).toEqual([{ provider: 'openai', model: 'gpt' }, { provider: 'workers-ai', model: '@cf/meta/llama' }, { provider: 'workers-ai', model: '@cf/meta/llama' }, { provider: '', model: 'gpt' }]);
  });
});

describe('the picture', () => {
  const overlaps = (list: Step[]) => { const { nodes } = draw(list), hits: string[] = []; nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => { if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) hits.push(`${a.step.id} ${b.step.id}`); })); return hits; };
  const y = (list: Step[]) => Object.fromEntries(draw(list).nodes.map((n) => [n.step.id, n.y]));
  it('leads down, without a step on top of another', () => {
    expect(overlaps(steps)).toEqual([]);
    const at = y(steps);
    for (const s of steps) for (const [, target] of outputsOf(s)) expect(at[target], `${s.id} to ${target}`).toBeGreaterThan(at[s.id]);
    const { width, height, nodes, edges } = draw(steps);
    expect(nodes.every((n) => n.x >= 0 && n.y >= 0 && n.x + n.width <= width && n.y + n.height <= height)).toBe(true);
    expect(edges).toHaveLength(9);
    expect(edges.every((e) => !/NaN|undefined/.test(e.path))).toBe(true);
    // Four steps beside each other fit into the smallest window.
    expect(width).toBeLessThan(4 * NODE.width);
  });
  it('also draws what cannot work', () => {
    for (const list of [[], steps.slice(0, 1), steps.slice(1), connect(steps, 'small', 'fallback', 'plan'), connect(steps, 'large', 'fallback', 'large'), connect(steps, 'plan', 'true', 'small'), connect(steps, 'start', 'next', 'nowhere')]) {
      const { width, height, nodes } = draw(list);
      expect([width, height, ...nodes.flatMap((n) => [n.x, n.y])].every(Number.isFinite), JSON.stringify(list.map((s) => s.id))).toBe(true);
      expect(overlaps(list)).toEqual([]);
    }
  });
  it('draws a wide one', () => {
    const wide: Step[] = [{ id: 'start', type: 'start', outputs: { next: to('s') } }, { id: 's', type: 'percentage', outputs: Object.fromEntries([10, 15, 20, 25, 30].map((n, i) => [`${n}%`, to(`m${i}`)])) }, ...[0, 1, 2, 3, 4].map((i) => model(`m${i}`, `model ${i}`, 'end', 'last')), model('last', 'last', 'end', 'end'), { id: 'end', type: 'end', outputs: {} }];
    expect(overlaps(wide)).toEqual([]);
    const at = Object.fromEntries(draw(wide).nodes.map((n) => [n.step.id, n.x]));
    // The largest share stands first.
    expect(['m4', 'm3', 'm2', 'm1', 'm0'].map((id) => at[id])).toEqual([...['m4', 'm3', 'm2', 'm1', 'm0'].map((id) => at[id])].sort((a, b) => a - b));
  });
});
