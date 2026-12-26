import { call, useAction } from '../lib/api';
import type { Zone } from '../lib/types';
import { ask, Switch } from '../ui/kit';
import { useSetting } from './zone-settings';

/** Cloudflare's own default. Only an old setup can have another level. */
const DEFAULT_LEVEL = 'medium';
const levelKey = (zone: Zone) => `security-level:${zone.id}`;

export function AttackMode({ zone }: { zone: Zone }) {
  const query = useSetting(zone, 'security_level');
  const level = query.data?.value;
  const save = useAction((value: string) => call({ method: 'PATCH', path: `/zones/${zone.id}/settings/security_level`, body: { value } }), {
    success: (value) => (value === 'under_attack' ? 'Under attack mode turned on' : 'Under attack mode turned off'),
    refresh: [['setting', zone.id, 'security_level']], needs: 'Zone Settings' });
  const on = (save.isPending ? save.variables : level) === 'under_attack';
  const change = async (next: boolean) => {
    if (!next) return save.mutate(localStorage.getItem(levelKey(zone)) ?? DEFAULT_LEVEL);
    if (!(await ask({ title: `Turn on under attack mode for ${zone.name}?`, body: 'Every visitor sees a check before your site opens. Apps and services that use your site without a browser, such as an API, stop working.', action: 'Turn on under attack mode' }))) return;
    // Cloudflare does not remember the earlier level.
    if (typeof level === 'string') localStorage.setItem(levelKey(zone), level);
    save.mutate('under_attack');
  };
  return (
    <div className="setting">
      <div className="grow">
        <h3>Under attack mode</h3>
        <p>Checks every visitor before your site opens. Only for the time of an attack.</p>
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this setting.' : query.error.message}</p>}
      </div>
      <Switch label="Under attack mode" checked={on} disabled={!query.data || query.data.editable === false || save.isPending} onChange={change} />
    </div>
  );
}
