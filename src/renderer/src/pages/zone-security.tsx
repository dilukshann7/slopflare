import { ChevronLeft } from 'lucide-react';
import { useMemo } from 'react';
import { PHASES } from '../data/phases';
import { ZONE } from '../data/resources';
import { call, get, useAction } from '../lib/api';
import type { Resource, Row } from '../lib/resource';
import { AGENTS, botBody, replaced, withAgents } from '../lib/rules';
import type { Zone } from '../lib/types';
import { ask, Async, Card, Empty, Switch } from '../ui/kit';
import { ResourceCard } from '../ui/resource';
import { RuleList } from '../ui/rule-editor';
import { LeakedPasswords, SecurityTxt } from './domain-settings';
import { PayPerCrawl } from './pay-per-crawl';
import { AiCrawlers } from './zone-crawlers';
import { DdosProtection } from './zone-ddos';
import { Events } from './zone-events';
import { Insights } from './zone-insights';
import { ManagedRules } from './zone-managed';
import { Parts, type PartProps } from './zone-parts';
import { PageResources } from './zone-scripts';
import { SecuritySettings, useBots, useScriptMonitoring } from './zone-security-settings';
import './rules.css';

export function Security(props: PartProps) {
  const { zone } = props;
  // Two pages with an address of their own that the settings lead to.
  const below = ['leaked-passwords', 'security-txt'].find((p) => p === props.part);
  return (
    <div className="stack rule-tabs">
      <Parts
        {...props} part={below ? 'settings' : props.part} list={[]}
        custom={[
          { id: 'events', title: 'Events', show: () => <Events zone={zone} /> },
          { id: 'insights', title: 'Insights', show: () => <Insights zone={zone} /> },
          ...PHASES.filter((p) => p.where === 'security').map((p) => ({ id: p.id, title: p.title, show: () => <RuleList key={p.id} zone={zone} phase={p} /> })),
          { id: 'managed', title: 'Managed rules', show: () => <ManagedRules zone={zone} /> },
          { id: 'ddos', title: 'DDoS protection', show: () => <DdosProtection zone={zone} /> },
          ...ZONE.security.map((def) => ({ id: def.id, title: def.title, show: () => (def.id === 'scripts' ? <Scripts def={def} zone={zone} /> : <ResourceCard key={def.id} def={def} zone={zone} />) })),
          { id: 'bots', title: 'Bots', show: () => <><Bots zone={zone} /><p className="ai-quiet">These settings are for all crawlers of a kind. <button type="button" className="link go" onClick={() => props.onPart('ai-crawlers')}>See who comes, and block single ones</button></p></> },
          { id: 'ai-crawlers', title: 'AI crawlers', show: () => <AiCrawlers zone={zone} onPart={props.onPart} /> },
          // Few domains can use it, so it is reached from the AI crawlers and from the search.
          ...(props.part === 'pay-per-crawl' ? [{ id: 'pay-per-crawl', title: 'Pay per crawl', show: () => <PayPerCrawl zone={zone} /> }] : []),
          { id: 'settings', title: 'Settings', show: () => (below ? (
            <>
              <button type="button" className="link go snippet-back" onClick={() => props.onPart('settings')}><ChevronLeft size={14} /> Security settings</button>
              {below === 'security-txt' ? <SecurityTxt zone={zone} /> : <LeakedPasswords zone={zone} />}
            </>
          ) : <SecuritySettings {...props} />) },
        ]}
      />
    </div>
  );
}

/* ---------- Bots ---------- */

interface BotSetting {
  id: string;
  label: string;
  about: string;
  /** Without options the setting is on or off. */
  options?: [string, string][];
  /** Values for on and off, when they are not true and false. */
  states?: [string, string];
  /** One of the programs that the setting above is about. */
  of?: string;
}
const SBFM: [string, string][] = [['allow', 'Allow'], ['managed_challenge', 'Managed challenge'], ['block', 'Block']];
const AI: [string, string][] = [['disabled', 'Allow'], ['only_on_ad_pages', 'Block on pages with ads'], ['block', 'Block']];
const BOTS: [string, BotSetting[]][] = [
  ['Bot protection', [
    { id: 'fight_mode', label: 'Bot Fight Mode', about: 'Challenges requests that look like known bots, on the whole domain.' },
    { id: 'sbfm_definitely_automated', label: 'Definitely automated visits', about: 'Requests that are certainly sent by a program.', options: SBFM },
    { id: 'sbfm_likely_automated', label: 'Likely automated visits', about: 'Requests that are probably sent by a program.', options: SBFM },
    { id: 'sbfm_verified_bots', label: 'Verified bots', about: 'Known good bots, such as search engines.', options: [['allow', 'Allow'], ['block', 'Block']] },
    { id: 'sbfm_static_resource_protection', label: 'Protect static files too', about: 'Also checks images, scripts and styles. This can block real visitors.' },
    { id: 'optimize_wordpress', label: 'Optimize for WordPress', about: 'Lets WordPress reach its own pages.' },
  ]],
  ['AI crawlers', [
    { id: 'ai_training', label: 'AI training', about: 'Crawlers that collect content to train models.', options: [['disabled', 'Allow'], ['disallow', 'Ask not to, in robots.txt'], ['only_on_ad_pages', 'Block on pages with ads'], ['block', 'Block']] },
    { id: 'ai_search', label: 'AI search', about: 'Crawlers that collect content to answer questions later.', options: AI },
    { id: 'ai_user', label: 'AI agents', about: 'Programs that visit a page while helping a person. A change here also changes the agents below.', options: AI },
    ...AGENTS.map(([id, label]): BotSetting => ({ id, label, about: '', options: AI, of: 'ai_agents' })),
    { id: 'ai_bots_protection', label: 'AI bots', about: 'Crawlers of AI companies.', options: AI },
    { id: 'crawler_protection', label: 'AI Labyrinth', about: 'Leads crawlers that ignore your wishes into a maze of generated pages.', states: ['enabled', 'disabled'] },
    { id: 'bot_preference_sync_enabled', label: 'Tell crawlers in robots.txt', about: 'Adds your choices for AI crawlers to robots.txt.' },
    { id: 'is_robots_txt_managed', label: 'Managed robots.txt', about: 'Cloudflare adds rules for AI crawlers to robots.txt.' },
  ]],
  ['Detection', [
    { id: 'content_bots_protection', label: 'Block content bots', about: 'Blocks automated visits, except for safe verified bots.', states: ['block', 'disabled'] },
    { id: 'enable_js', label: 'JavaScript detections', about: 'Adds a small invisible script to your pages to recognize bots.' },
    { id: 'auto_update_model', label: 'Update the detection model', about: 'Uses newer versions as soon as Cloudflare releases them.' },
    { id: 'bm_cookie_enabled', label: 'Bot management cookie', about: 'Lets Cloudflare recognize a visitor on later requests.' },
    { id: 'suppress_session_score', label: 'Forget the highest score of a visit', about: 'Judges every request on its own.' },
  ]],
];

function Bots({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/bot_management`;
  const key = ['bots', zone.id];
  const query = useBots(zone);
  // The answer to PUT is the whole configuration, so read it again and send everything back with it.
  const save = useAction(async ({ change }: { change: Row; label: string }) => { const now = await get<Row>(path); return call({ method: 'PUT', path, body: botBody(now, withAgents(now, change)) }); }, { success: (v) => `${v.label} saved`, refresh: [key], needs: 'Bot Management' });
  const set = async (setting: BotSetting, value: unknown) => {
    if (setting.id === 'sbfm_verified_bots' && value === 'block' && !(await ask({ title: 'Block verified bots?', body: 'Search engines can no longer read your pages, so the pages can disappear from their results.', action: 'Block verified bots' }))) return;
    save.mutate({ change: setting.of ? { [setting.of]: { [setting.id]: value } } : { [setting.id]: value }, label: setting.label });
  };
  return (
    <Async query={query} needs="Bot Management">
      {(settings) => {
        const read = (s: BotSetting) => (s.of ? settings[s.of]?.[s.id] : settings[s.id]);
        const groups = BOTS.map(([title, list]) => [title, list.filter((s) => read(s) !== undefined && read(s) !== null && !replaced(settings, s.id))] as const).filter(([, list]) => list.length);
        if (!groups.length) return <Card title="Bots"><Empty title="No bot settings">Cloudflare returned no settings that can be changed on this plan.</Empty></Card>;
        return (
          <div className="stack">
            {groups.map(([title, list]) => (
              <Card key={title} title={title}>
                {list.map((s) => {
                  const value = read(s), [on, off] = s.states ?? [true, false];
                  return (
                    <div className={`setting ${s.of ? 'bot-agent' : ''}`} key={s.id}>
                      <div><h3>{s.label}</h3>{s.about && <p>{s.about}</p>}</div>
                      {s.options ? (
                        <select aria-label={s.label} value={String(value)} disabled={save.isPending} onChange={(e) => set(s, e.target.value)}>
                          {!s.options.some(([id]) => id === value) && <option>{String(value)}</option>}
                          {s.options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
                        </select>
                      ) : <Switch label={s.label} checked={value === on} disabled={save.isPending} onChange={(next) => set(s, next ? on : off)} />}
                    </div>
                  );
                })}
              </Card>
            ))}
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Scripts ---------- */

function Scripts({ zone, def }: { zone: Zone; def: Resource }) {
  const path = `/zones/${zone.id}/page_shield`;
  const key = ['page-shield', zone.id];
  const query = useScriptMonitoring(zone);
  const save = useAction(async (enabled: boolean) => {
    // PUT takes the whole configuration, so read it again and send back the rest as it is now.
    const { use_cloudflare_reporting_endpoint, use_connection_url_path } = await get<Row>(path);
    return call({ method: 'PUT', path, body: { enabled, use_cloudflare_reporting_endpoint, use_connection_url_path } });
  }, { success: (on) => (on ? 'Script monitoring is on. The first scripts can take a while to appear.' : 'Script monitoring is off'), refresh: [key, ['resource', `/zones/${zone.id}/${def.path}`]], needs: def.needs });
  const on = save.isPending ? save.variables : query.data?.enabled === true;
  const list = useMemo(() => ({ ...def, about: on ? 'Cloudflare has not seen a script yet. This can take a while after monitoring was turned on.' : 'Cloudflare lists the scripts that your visitors load, once monitoring is on.' }), [def, on]);
  return (
    <div className="stack">
      <Card title={query.error ? 'Script monitoring' : undefined}>
        <Async query={query} rows={1} needs={def.needs}>
          {() => (
            <div className="setting">
              <div className="grow"><h3>Script monitoring</h3><p>Notes which scripts your visitors load, so that you see when one appears that you do not know.</p></div>
              <Switch label="Script monitoring" checked={on} disabled={save.isPending} onChange={(next) => save.mutate(next)} />
            </div>
          )}
        </Async>
      </Card>
      <PageResources scripts={list} zone={zone} />
    </div>
  );
}
