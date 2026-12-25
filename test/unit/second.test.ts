import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { explainText } from '../../src/renderer/src/lib/errors';
import { visible } from '../../src/renderer/src/lib/format';
import { createBody, toForm } from '../../src/renderer/src/lib/resource';
import { buildPatch } from '../../src/renderer/src/lib/storage';
import { permissionName } from '../../src/renderer/src/lib/token';

describe('second check', () => {
  it('leaves the token of a new AI gateway to Cloudflare, which refuses to switch it off', () => {
    const def = SECTIONS['ai-gateway'][0];
    expect(createBody(def.fields!, { ...toForm(def.fields!), id: 'g' }, def.create!.fixed)).not.toHaveProperty('authentication');
  });
  it('does not send back build settings that were never set', () => {
    expect(buildPatch({ build_config: { build_command: null, destination_dir: null, root_dir: '' } } as never, { build_command: 'npm run build' } as never)).toEqual({ build_config: { build_command: 'npm run build', root_dir: '' } });
  });
  it('shows direction controls in names', () => expect(visible('invoice\u202efdp.exe')).toBe('invoice[U+202E]fdp.exe'));
  it('names the permission when only the text of an error is known', () => {
    expect(explainText('Authentication error', 'Workers R2 Storage')).toContain('Workers R2 Storage Edit');
    expect(explainText('File is too large', 'Workers R2 Storage')).toBe('File is too large');
  });
  it('uses the names of the token form', () => expect(['Page Shield', 'Turnstile Sites', 'Images'].map((n) => permissionName(n, 'Edit'))).toEqual(['Client-side security Edit', 'Turnstile Edit', 'Cloudflare Images Edit']));
});
