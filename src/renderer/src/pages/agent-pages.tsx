import { Bot, Coins } from 'lucide-react';
import { useState } from 'react';
import { graphql, useApi } from '../lib/api';
import { num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, top } from '../lib/ranges';
import type { Zone } from '../lib/types';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';
import { Button, Card, Dialog } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { SettingRow, useSetting, type SettingDef } from './zone-settings';

const MARKDOWN: SettingDef = {
  id: 'content_converter', label: 'Send pages as Markdown to AI agents', plan: 'Pro', help: 'An AI agent that asks for it gets the text of a page without menus, scripts and styles. It is faster to read and costs the agent less. Browsers and search engines get your pages as always.',
};
const CANONICAL: SettingDef = { id: 'redirects_for_ai_training', label: 'Lead AI training crawlers to the main address', plan: 'Pro', help: 'If a page names another address as its original, known crawlers are sent there. So they learn from the page that you mean, and not from an old copy.' };

interface Group { sum: { fullRequests: number; partialRequests: number; failedRequests: number; estimatedTokensSaved: number }; count: number; dimensions: { time: string; page: string; agent: string; error: string; outcome: string } }
type Answer = Record<'slots' | 'whole' | 'pages' | 'agents' | 'errors', Group[]>;
/** Cloudflare keeps seven days, and answers for no more. */
const useFigures = (zone: Zone, enabled: boolean) => useApi(['agent-markdown', zone.id], async () => {
  const range = rangeOf('7d'), filter = 'filter: { datetime_geq: $since, datetime_leq: $until }', from = 'markdownForAgentsAdaptiveGroups', sums = 'sum { fullRequests partialRequests failedRequests estimatedTokensSaved }';
  const data = await graphql<{ viewer: { zones: Answer[] } }>(`query AgentMarkdown($zone: string!, $since: Time!, $until: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) {
      slots: ${from}(limit: 1000, ${filter}, orderBy: [datetimeHour_ASC]) { ${sums} dimensions { time: datetimeHour } }
      whole: ${from}(limit: 1, ${filter}) { count ${sums} }
      pages: ${from}(limit: 50, ${filter}, orderBy: [count_DESC]) { count dimensions { page: pageUrl } }
      agents: ${from}(limit: 50, ${filter}, orderBy: [count_DESC]) { count dimensions { agent: userAgent } }
      errors: ${from}(limit: 20, filter: { datetime_geq: $since, datetime_leq: $until, errorCode_neq: "none" }, orderBy: [count_DESC]) { count dimensions { error: errorCode } }
    } }
  }`, { zone: zone.id, since: new Date(Date.parse(range.since) + 60_000).toISOString().replace(/\.\d+Z$/, 'Z'), until: range.until });
  return { range, ...data.viewer.zones[0] };
}, { enabled });

/** Serving pages to AI agents, beside who they are. */
export function AgentPages({ zone }: { zone: Zone }) {
  const on = useSetting(zone, MARKDOWN.id).data?.value === 'on', [open, setOpen] = useState(false);
  return (
    <Card title="What AI gets to read" actions={on && <Button onClick={() => setOpen(true)}>Show figures</Button>}>
      <SettingRow zone={zone} def={MARKDOWN} />
      <SettingRow zone={zone} def={CANONICAL} />
      <p className="zf-lead" style={{ paddingTop: 10 }}>Both can also be set for some addresses only, with a configuration rule under Rules.</p>
      {open && <MarkdownFigures zone={zone} onClose={() => setOpen(false)} />}
    </Card>
  );
}

const words = (code: string) => code.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
function MarkdownFigures({ zone, onClose }: { zone: Zone; onClose: () => void }) {
  const query = useFigures(zone, true);
  return (
    <Dialog wide title="Pages sent as Markdown, last 7 days" onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <Figures query={query} what="which pages were sent as Markdown" needs="Analytics Read">
        {({ range, slots = [], whole = [], pages = [], agents = [], errors = [] }) => {
          const all = whole[0];
          if (!all?.count) return <p className="muted">No AI agent asked for Markdown in the last 7 days. Most of them do not do it yet.</p>;
          const time = (g: Group) => g.dimensions.time, { fullRequests: full, partialRequests: partial, failedRequests: failed, estimatedTokensSaved: saved } = all.sum;
          return (
            <div className="stack">
              <Trends>
                <Trend title="Pages converted" icon={Bot} value={num(full + partial)} note={[failed ? `${pct(share(failed, all.count))} failed` : 'None failed', partial && `${num(partial)} were cut short`].filter(Boolean).join(', ')} bars points={pointNames(range)} lines={[{ name: 'Whole pages', values: course(range, slots, time, (g) => g.sum.fullRequests, 'sum') }, { name: 'Cut short', values: course(range, slots, time, (g) => g.sum.partialRequests, 'sum') }, { name: 'Failed', values: course(range, slots, time, (g) => g.sum.failedRequests, 'sum') }]} />
                <Trend title="Tokens saved for agents" icon={Coins} value={num(saved)} note="Estimated, compared with the HTML of these pages" bars points={pointNames(range)} lines={[{ name: 'Tokens', values: course(range, slots, time, (g) => Math.max(0, g.sum.estimatedTokensSaved), 'sum') }]} />
              </Trends>
              <BarList title="Pages that were asked for most" empty="Nothing was counted." items={top(pages, (g) => g.dimensions.page.replace(/^https?:\/\//, ''), (g) => g.count)} />
              <BarList title="Who asked" empty="Nothing was counted." items={top(agents, (g) => g.dimensions.agent || 'No name', (g) => g.count)} />
              {errors.length > 0 && <BarList title="Why some failed" empty="" items={top(errors, (g) => words(g.dimensions.error), (g) => g.count)} />}
              <p className="small muted">{pointNote(range)} The figures are estimates from samples.</p>
            </div>
          );
        }}
      </Figures>
    </Dialog>
  );
}
