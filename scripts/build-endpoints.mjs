// Builds the API Explorer's endpoint catalog from Cloudflare's OpenAPI schema.
// Usage: node scripts/build-endpoints.mjs [path/to/openapi.json]
// With no argument the schema (about 32 MB) is downloaded from GitHub.
import { readFile, writeFile } from 'node:fs/promises';

const SOURCE = 'https://raw.githubusercontent.com/cloudflare/api-schemas/main/openapi.json';
const file = process.argv[2];
const spec = JSON.parse(file ? await readFile(file, 'utf8') : await (await fetch(SOURCE)).text());

const deref = (node) => {
  for (let i = 0; node?.$ref && i < 8; i++) {
    node = node.$ref.slice(2).split('/').reduce((a, k) => a[k.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
  }
  return node ?? {};
};

const endpoints = [];
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const op = item[method];
    if (!op || op.deprecated) continue;
    const query = [...(item.parameters ?? []), ...(op.parameters ?? [])]
      .map(deref)
      .filter((p) => p.in === 'query')
      .map((p) => p.name + (p.required ? '*' : ''));
    const types = Object.keys(deref(op.requestBody).content ?? {});
    const entry = [method.toUpperCase(), path, op.summary ?? '', op.tags?.[0] ?? ''];
    const body = !types.length ? '' : types.includes('application/json') ? 'json' : types[0];
    if (query.length || body) entry.push(query.join(','));
    if (body) entry.push(body);
    endpoints.push(entry);
  }
}
endpoints.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
const out = new URL('../src/renderer/src/data/endpoints.json', import.meta.url);
await writeFile(out, '[\n' + endpoints.map((e) => JSON.stringify(e)).join(',\n') + '\n]\n');
console.log(`${endpoints.length} endpoints written`);
