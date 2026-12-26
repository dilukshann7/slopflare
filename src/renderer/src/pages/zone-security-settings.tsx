import type { ReactNode } from 'react';
import { span } from '../data/phases';
import { get, useApi } from '../lib/api';
import { MANAGED_PHASE } from '../lib/managed-rules';
import type { Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Badge, Button, Card } from '../ui/kit';
import { useRules } from '../ui/rule-editor';
import { useLeakedPasswords, useSecurityTxt } from './domain-settings';
import { AttackMode } from './zone-attack';
import type { PartProps } from './zone-parts';
import { SettingRow, SettingsGate, type SettingDef } from './zone-settings';

const PASSAGE = [300, 900, 1800, 2700, 3600, 7200, 10_800, 14_400, 28_800, 57_600, 86_400, 604_800, 2_592_000, 31_536_000];
const VISITORS: SettingDef[] = [
  { id: 'challenge_ttl', label: 'Challenge passage', help: 'How long a visitor who passed a challenge is not challenged again.', options: PASSAGE.map((s) => [s, span(s)]) },
  { id: 'browser_check', label: 'Browser integrity check', help: 'Refuses requests with headers that spam programs typically send.' },
];
const PAGES: SettingDef[] = [
  { id: 'email_obfuscation', label: 'Email address obfuscation', help: 'Hides email addresses on your pages from bots. Visitors still see them.' },
  { id: 'hotlink_protection', label: 'Hotlink protection', help: 'Stops other sites from showing your images. Search engines and social networks cannot show them either.' },
  { id: 'server_side_exclude', label: 'Server-side excludes', help: 'Hides text between <!--sse--> marks from suspicious visitors.' },
  { id: 'replace_insecure_js', label: 'Replace insecure JavaScript libraries', help: 'Loads the library polyfill from Cloudflare instead of polyfill.io, which was used for attacks. A page with a content security policy stays as it is.' },
];

export const useBots = (zone: Zone) => useApi(['bots', zone.id], () => get<Row>(`/zones/${zone.id}/bot_management`));
export const useScriptMonitoring = (zone: Zone) => useApi(['page-shield', zone.id], () => get<Row>(`/zones/${zone.id}/page_shield`));

/** Everything that protects a domain besides rules, in one place. What has a page of its own is only named here, with its state. */
export function SecuritySettings({ zone, onPart }: PartProps) {
  const managed = useRules(zone, MANAGED_PHASE).data, bots = useBots(zone).data, leaked = useLeakedPasswords(zone).data, scripts = useScriptMonitoring(zone).data, file = useSecurityTxt(zone).data;
  const running = managed === undefined ? undefined : (managed?.rules ?? []).filter((r) => r.action === 'execute' && r.enabled !== false).length;
  const Part = ({ to, title, on, words, children }: { to: string; title: string; /** Undefined while it is not known. */ on?: boolean; words?: [on: string, off: string]; children: ReactNode }) => (
    <div className="setting">
      <div className="grow"><h3>{title}{on !== undefined && <Badge status={on ? 'on' : 'off'} label={words?.[on ? 0 : 1]} />}</h3><p>{children}</p></div>
      <Button aria-label={`Open ${title}`} onClick={() => onPart(to)}>Open</Button>
    </div>
  );
  const fights = bots && (bots.fight_mode === true || ['sbfm_definitely_automated', 'sbfm_likely_automated'].some((k) => bots[k] && bots[k] !== 'allow'));
  return (
    <SettingsGate zone={zone} probe="browser_check">
      <div className="zone-columns">
        <div className="stack">
          <Card title="Visitors"><AttackMode zone={zone} />{VISITORS.map((def) => <SettingRow key={def.id} zone={zone} def={def} />)}</Card>
          <Card title="Your pages">{PAGES.map((def) => <SettingRow key={def.id} zone={zone} def={def} />)}</Card>
        </div>
        <Card title="With a page of its own">
          <Part to="managed" title="Managed rules" on={running === undefined || /^Free/.test(zone.plan.name) ? undefined : running > 0} words={[`${running} ${running === 1 ? 'ruleset' : 'rulesets'} on`, 'Off']}>Stop known attacks on websites, with rules that Cloudflare writes.</Part>
          <Part to="bots" title="Bots" on={fights} words={['Stopped or checked', 'Let through']}>What happens to programs that visit your site, and to AI crawlers and agents.</Part>
          <Part to="leaked-passwords" title="Leaked passwords" on={leaked === undefined ? undefined : leaked?.enabled === true}>Notes when somebody signs in with a password that is known from a leak.</Part>
          <Part to="scripts" title="Scripts" on={scripts && scripts.enabled === true} words={['Watched', 'Not watched']}>Shows which scripts your visitors load, so that you see a strange one.</Part>
          <Part to="security-txt" title="security.txt" on={file === undefined ? undefined : file?.enabled === true} words={['Public', 'Not public']}>Says how to report a security problem of your site to you.</Part>
        </Card>
      </div>
    </SettingsGate>
  );
}
