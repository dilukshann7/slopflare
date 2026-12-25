import { useState } from 'react';
import { useAccount } from '../lib/account';
import { go } from '../lib/route';
import { Page, Tabs } from '../ui/kit';
import { EventsView } from './observability-events';
import { ExportView } from './observability-export';
import { IssuePage, IssuesView } from './observability-issues';
import { SpanPicker, useForget, useView } from './observability-parts';
import { DaysPicker, RecordingView, type Days } from './observability-recording';
import { TracePage, TracesView } from './observability-traces';

export const TABS = [['events', 'Events'], ['issues', 'Issues'], ['traces', 'Traces'], ['recording', 'Recording'], ['export', 'Export']] as [Tab, string][];
type Tab = 'events' | 'issues' | 'traces' | 'recording' | 'export';

/** What the Workers of an account did, what went wrong, and where the time went. */
export function Observability({ tab, id }: { tab?: string; id?: string }) {
  if (id && tab === 'issues') return <IssuePage id={id} />;
  if (id && tab === 'traces') return <TracePage id={id} />;
  return <Overview tab={TABS.find(([t]) => t === tab)?.[0] ?? 'events'} />;
}

function Overview({ tab }: { tab: Tab }) {
  const account = useAccount();
  const [view, change] = useView(), [days, setDays] = useState<Days>('30');
  useForget('telemetry', account.id, '');
  return (
    <Page title="Observability" part={tab === 'events' ? undefined : TABS.find(([id]) => id === tab)![1]} actions={tab === 'events' || tab === 'traces' ? <SpanPicker view={view} change={change} /> : tab === 'recording' && <DaysPicker value={days} onChange={setDays} />}>
      <Tabs tabs={TABS} value={tab} onChange={(id) => go('observability', ...(id === 'events' ? [] : [id]))} />
      {tab === 'events' && <EventsView view={view} change={change} />}
      {tab === 'issues' && <IssuesView />}
      {tab === 'traces' && <TracesView view={view} change={change} />}
      {tab === 'recording' && <RecordingView count={days} />}
      {tab === 'export' && <ExportView />}
    </Page>
  );
}
