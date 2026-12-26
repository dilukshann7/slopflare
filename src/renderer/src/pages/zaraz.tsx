import { ArrowUpRight, FlaskConical, Send, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { countOf, hasSecrets, type Change, type Doc } from '../lib/zaraz';
import type { Zone } from '../lib/types';
import { ask, Async, Button, CopyButton, Dialog, Field, FormError, Segmented } from '../ui/kit';
import { GoogleTag } from './zaraz-google';
import { Versions } from './zaraz-history';
import { Monitoring } from './zaraz-monitoring';
import { ConsentPart, SettingsPart } from './zaraz-options';
import { Tools } from './zaraz-tools';
import { Triggers, Variables } from './zaraz-triggers';
import { dashboard, READS, useBusy, useDiscard, useDraft, usePublish, useSetup, useWorkflow, type Setup } from './zaraz-use';
import './zaraz.css';
import './zone.css';

const PARTS: [string, string][] = [['tools', 'Tools'], ['monitoring', 'Monitoring'], ['triggers', 'Triggers'], ['variables', 'Variables'], ['consent', 'Consent'], ['settings', 'Settings'], ['history', 'History'], ['google-tag', 'Google tag gateway']];

export interface PartProps {
  zone: Zone;
  setup: Setup;
}

export function Zaraz({ zone, part, onPart }: { zone: Zone; part?: string; onPart: (part: string) => void }) {
  const query = useSetup(zone);
  const current = PARTS.some(([id]) => id === part) ? part! : 'tools';
  return (
    <>
      <Segmented label="Show" value={current} onChange={onPart} options={PARTS} />
      {current === 'google-tag' ? <GoogleTag zone={zone} /> : <Async query={query} bare needs={READS}>
        {(setup) => {
          const props = { zone, setup };
          return (
            <div className="stack">
              <Mode {...props} />
              {current === 'triggers' ? <Triggers {...props} />
                : current === 'variables' ? <Variables {...props} />
                : current === 'consent' ? <ConsentPart {...props} />
                : current === 'settings' ? <SettingsPart {...props} />
                : current === 'history' ? <Versions {...props} />
                : current === 'monitoring' ? <Monitoring {...props} />
                : <Tools {...props} />}
              <p className="muted small zaraz-foot">
                Zaraz runs on Cloudflare, so tools slow your pages down less. Every account gets 1,000,000 events a month for free, and one page view is one event. After that, all tools stop until the next month, unless you have the paid plan. <button type="button" className="link go" onClick={() => dashboard(zone, 'monitoring')}>See your usage</button>
              </p>
            </div>
          );
        }}
      </Async>}
    </>
  );
}

/* ---------- When changes go live ---------- */

function Mode({ zone, setup }: PartProps) {
  const { live } = setup;
  const { published, changes } = useDraft(zone, setup);
  const [open, setOpen] = useState<{ kind: 'publish' | 'test' | 'live'; seen: Setup } | null>(null);
  const workflow = useWorkflow(zone), discard = useDiscard(zone);
  const busy = useBusy(zone);
  const n = changes?.length ?? 0;
  // Cloudflare never returns the private values of a draft, so a new one looks like no change at all.
  const unsure = !live && hasSecrets(setup.doc.config), unpublished = n > 0 || !changes || unsure;

  const change = async (next: boolean) => {
    if (next === live) return;
    if (!next) {
      if (await ask({ title: 'Work with a draft?', body: 'From now on, visitors do not notice your changes until you publish them. Cloudflare also keeps a history of what you published. What runs now goes on.', action: 'Work with a draft', safe: true })) workflow.mutate({ seen: setup, live: false });
    } else if (n) {
      if (await ask({ title: 'Publish or discard your draft first', body: `The draft has ${countOf(n, 'change')} that visitors do not have yet. Cloudflare does not say what happens to them, so decide about them first.`, action: 'See the changes', safe: true })) setOpen({ kind: 'publish', seen: setup });
    } else if (unsure) setOpen({ kind: 'live', seen: setup });
    else if (await ask({ title: 'Let changes go live at once?', body: `${changes ? '' : 'Slopflare could not compare your draft with what is published. If it has changes, they may go live now. '}From then on, visitors get every change as soon as you save it.`, action: 'Go live at once' })) workflow.mutate({ seen: setup, live: true });
  };
  const askDiscard = async () => {
    if (await ask({ title: 'Discard the draft?', body: `${n ? `${countOf(n, 'change')} will be lost${unsure ? ', and so will every new value of a private variable' : ''}.` : unsure ? 'Every new value of a private variable will be lost, and so will any other change that is not published.' : 'Every change that is not published will be lost.'} The draft becomes the same as what your visitors have now.`, action: 'Discard draft' })) discard.mutate(setup);
  };

  return (
    <section className="card zaraz-mode" aria-label="When changes go live">
      <div className="grow">
        <h2>{live ? 'Changes go live at once' : changes ? (n ? `${countOf(n, 'change')} not published` : unsure ? 'No difference found' : 'Your draft is published') : 'You work with a draft'}</h2>
        <p className="muted small">
          {live ? 'Your visitors get everything that you save here right away.' : 'Your visitors keep what was published last.'}
          {unsure && changes && !n && ' Slopflare cannot see a new value of a private variable. If you entered one, publish it.'}
          {!live && published.error && ` Slopflare could not compare it with your draft: ${published.error.message}`}
        </p>
      </div>
      <div className="row wrap">
        {!live && (
          <>
            <Button onClick={() => setOpen({ kind: 'test', seen: setup })}><FlaskConical size={14} /> Try the draft</Button>
            {unpublished && published.error?.status !== 404 && <Button disabled={busy || published.isLoading} busy={discard.isPending} onClick={askDiscard}><Undo2 size={14} /> Discard</Button>}
            {unpublished && <Button kind="primary" disabled={busy || published.isLoading} onClick={() => setOpen({ kind: 'publish', seen: setup })}><Send size={14} /> Publish</Button>}
          </>
        )}
        <fieldset disabled={busy || published.isLoading}><Segmented label="When changes go live" value={live ? 'live' : 'draft'} onChange={(v) => change(v === 'live')} options={[['live', 'Live at once'], ['draft', 'Draft first']]} /></fieldset>
      </div>
      {open?.kind === 'publish' && <PublishDialog zone={zone} setup={open.seen} list={changes} onClose={() => setOpen(null)} />}
      {open?.kind === 'live' && <LiveDialog compared={!!changes} onClose={() => setOpen(null)} onPublish={() => setOpen({ kind: 'publish', seen: open.seen })} onLive={() => { setOpen(null); workflow.mutate({ seen: open.seen, live: true }); }} />}
      {open?.kind === 'test' && <TestDialog zone={zone} doc={open.seen.doc} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Asks before changes go live at once, if the draft may have a private value that nobody can see. */
export function LiveDialog({ compared, onClose, onPublish, onLive }: { /** Slopflare found no other difference. */ compared: boolean; onClose: () => void; onPublish: () => void; onLive: () => void }) {
  return (
    <Dialog title="Let changes go live at once?" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button onClick={onPublish}>Publish the draft first</Button><Button kind="danger" className="solid" onClick={onLive}>Go live at once</Button></>}>
      <p>{compared ? 'Slopflare found no difference between your draft and what is published, but it cannot see a new value of a private variable.' : 'Slopflare could not compare your draft with what is published, and it can never see a new value of a private variable.'} If your draft has one, it may be lost or replaced by the published one. Publish the draft first if you are not sure.</p>
      <p className="muted">Once changes go live at once, visitors get every change as soon as you save it.</p>
    </Dialog>
  );
}

function PublishDialog({ zone, setup, list, onClose }: PartProps & { list?: Change[]; onClose: () => void }) {
  // The list belongs to the draft that is published, also if a newer one is loaded meanwhile.
  const [shown] = useState(list);
  const [note, setNote] = useState('');
  const publish = usePublish(zone, onClose);
  return (
    <Dialog wide title={`Publish to all visitors of ${zone.name}`} stay={publish.isPending} onClose={() => { if (!publish.isPending) onClose(); }} onSubmit={() => publish.mutate({ seen: setup, note })} footer={<><Button disabled={publish.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={publish.isPending}>Publish</Button></>}>
      {shown ? <Changes list={shown} empty="Slopflare sees no difference to what is published." /> : <p>Slopflare could not compare the draft with what is published.</p>}
      <Field label="Note (optional)" hint="Everybody with access to this account sees it in the history."><input value={note} placeholder="What did you change?" onChange={(e) => setNote(e.target.value)} /></Field>
      <FormError error={publish.error} attempt={publish.submittedAt} />
    </Dialog>
  );
}

/** What is different between two setups, in words. */
export function Changes({ list, empty }: { list: Change[]; empty: string }) {
  return (
    <div className="stack tight">
      {!list.length ? <p>{empty}</p> : (
        <ul className="zaraz-changes">
          {list.map((c, i) => (
            <li key={i}>
              <span className="tag plain">{c.what}</span>
              <div className="grow break">
                <span className="muted">{c.area}</span> {c.name !== c.area && <b>{c.name}</b>}
                {c.details.map((d, n) => <div key={n} className="small muted">{d}</div>)}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="small muted">The values of private variables cannot be compared, so a change of one is not listed.</p>
    </div>
  );
}

function TestDialog({ zone, doc, onClose }: { zone: Zone; doc: Doc; onClose: () => void }) {
  const command = `zaraz.preview(${JSON.stringify(doc.config.debugKey ?? '')})`;
  return (
    <Dialog title="Try the draft on your site" onClose={onClose} footer={<><Button className="left" onClick={() => dashboard(zone, 'settings')}><ArrowUpRight size={14} /> Settings in the dashboard</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <p className="muted">You see the draft in your browser. Everybody else keeps what is published.</p>
      {doc.config.debugKey ? (
        <>
          <ol className="zaraz-steps">
            <li>Open your site in a browser.</li>
            <li>Open the developer tools of the browser (F12) and choose Console.</li>
            <li>Paste this line and press Enter. The page loads again with your draft, and a window shows what every tool does.</li>
          </ol>
          <div className="row inset"><span className="mono break grow" style={{ userSelect: 'text' }}>{command}</span><CopyButton secret text={command} label="Copy the line" /></div>
          <p className="small muted">Whoever has this key can see your draft. You can change it in the dashboard.</p>
        </>
      ) : <p>This domain has no debug key yet. Set one in the settings of Zaraz in the dashboard.</p>}
    </Dialog>
  );
}
