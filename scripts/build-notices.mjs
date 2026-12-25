// Collects the licenses of everything that ends up in the app. Usage: node scripts/build-notices.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
/** Packages whose code or files are bundled. The others only build or test the app. */
const BUNDLED = ['react', 'react-dom', '@tanstack/react-query', 'lucide-react', 'codemirror', 'electron-updater', '@codemirror/lang-javascript', '@codemirror/lang-sql', '@codemirror/state', '@codemirror/view', '@fontsource-variable/host-grotesk', '@fontsource-variable/jetbrains-mono'];

/** For packages that name the MIT license but come without its text. */
const mit = (by) => `MIT License\n\nCopyright (c) ${by}\n\n${readFileSync(join(root, 'LICENSE'), 'utf8').split(/\r?\n\r?\n/).slice(2).join('\n\n')}`;

const found = new Map();
(function collect(names) {
  for (const name of names) {
    if (found.has(name)) continue;
    const dir = join(root, 'node_modules', name), pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
    const by = typeof pkg.author === 'string' ? pkg.author.replace(/ <.*/, '') : pkg.author?.name;
    if (!file && (pkg.license !== 'MIT' || !by)) throw new Error(`${name} has no license file`);
    found.set(name, { version: pkg.version, license: pkg.license, text: (file ? readFileSync(join(dir, file), 'utf8') : mit(by)).trim() });
    collect(Object.keys(pkg.dependencies ?? {}).filter((d) => existsSync(join(root, 'node_modules', d))));
  }
})(BUNDLED);

const CLOUDFLARE = `BSD 3-Clause License

Copyright (c) 2022, Cloudflare
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

const part = (title, text) => `## ${title}\n\n\`\`\`\n${text}\n\`\`\`\n`;
const all = [...found].sort(([a], [b]) => a.localeCompare(b)).map(([name, p]) => part(`${name} ${p.version} (${p.license})`, p.text));
writeFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), `# Third-party notices

Slopflare contains the software and fonts below. Electron and Chromium bring their own notices in the program folder (\`LICENSE.electron.txt\` and \`LICENSES.chromium.html\`).

${[part('Cloudflare API schemas (BSD-3-Clause)', CLOUDFLARE).replace('\n\n', '\n\nThe list of endpoints in the API explorer comes from https://github.com/cloudflare/api-schemas.\n\n'), ...all].join('\n')}`);
console.log(`${found.size + 1} notices: ${[...new Set([...found.values()].map((p) => p.license))].join(', ')}`);
