import { SECTIONS } from '../data/resources';
import { call, useAction } from '../lib/api';
import { ask, Async, Card, Empty, ErrorBox, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import type { FigureProps } from './zone-analytics';
import { Visits } from './web-analytics';
import { useSetting } from './zone-settings';

const LIST = SECTIONS['web-analytics'][0];

/** What browsers of real visitors measured, from Web Analytics. */
export function RealVisitors({ zone, period }: Pick<FigureProps, 'zone' | 'period'>) {
  const { query, key } = useResource(LIST), setting = useSetting(zone, 'rum');
  const site = query.data?.rows.find((r) => r.ruleset?.zone_tag === zone.id);
  const save = useAction((value: 'on' | 'off') => call({ method: 'PATCH', path: `/zones/${zone.id}/settings/rum`, body: { value } }), {
    success: (value) => (value === 'on' ? 'Real visitors are measured' : 'Real visitors are no longer measured'), refresh: [['setting', zone.id, 'rum'], key], needs: 'Zone Settings' });
  // Cloudflare can have turned it on by itself, with a value of its own.
  const on = save.isPending ? save.variables === 'on' : String(setting.data?.value ?? 'off').toLowerCase() !== 'off';
  const change = async (next: boolean) => {
    if (next || (await ask({ title: 'Stop measuring real visitors?', body: 'Visits and page speed are not counted from then on. You can turn it on again at any time.', action: 'Stop measuring' }))) save.mutate(next ? 'on' : 'off');
  };
  return (
    <div className="stack">
      <Card>
        <Async query={setting} rows={1} needs="Zone Settings Read">
          {({ editable }) => (
            <div className="setting">
              <div className="grow">
                <h3>Measure real visitors</h3>
                <p>Cloudflare adds a small script to your pages. It counts visits and measures how fast pages load, without cookies.{zone.plan.name.startsWith('Free') && ' On the Free plan, Cloudflare turns this on by itself and then leaves out visitors from the EU, the UK and Switzerland.'}</p>
              </div>
              <Switch label="Measure real visitors" checked={on} disabled={editable === false || save.isPending} onChange={change} />
            </div>
          )}
        </Async>
      </Card>
      {site ? <Visits key={site.site_tag} site={site} period={period} />
        : query.error && !query.data ? <ErrorBox error={query.error} needs="Account Settings Read" retry={() => query.refetch()} />
        : query.data && setting.data && <Card><Empty title={on ? 'Nothing was measured yet' : 'Real visitors are not measured'}>{on ? 'The first visits appear some minutes after somebody opens a page.' : 'Turn it on to see how many people come, and how fast your pages are for them.'}</Empty></Card>}
    </div>
  );
}
