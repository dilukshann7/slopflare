import { useState } from 'react';
import { call, get, useAction, useApi } from '../lib/api';
import { readEmails, type Alerting } from '../lib/ct';
import { changedSince, type Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Button, Dialog, Field, FormError } from '../ui/kit';
import { Toggle } from './zone-ssl';

/** Emails about every certificate that somebody gets for this domain. */
export function CertificateAlerts({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/ct/alerting`;
  const query = useApi(['ct-alerts', zone.id], () => get<Alerting>(path));
  const [open, setOpen] = useState(false);
  const { enabled, emails = [] } = query.data ?? {};
  return (
    <div className="setting">
      <div className="grow">
        <h3>Certificate alerts</h3>
        <p>Cloudflare sends an email when somebody else issues a certificate for this domain.</p>
        {query.data && <p className="why break">{!enabled ? 'Off.' : emails.length ? `On. Emails go to ${emails.slice(0, 3).join(', ')}${emails.length > 3 ? ` and ${emails.length - 3} more` : ''}.` : 'On, but no address gets the emails.'}</p>}
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this. It needs the permission SSL and Certificates.' : query.error.message}</p>}
      </div>
      <Button disabled={!query.data} onClick={() => setOpen(true)}>{enabled ? 'Change alerts' : 'Set up alerts'}</Button>
      {open && query.data && <AlertDialog path={path} zone={zone} now={query.data} onClose={() => setOpen(false)} />}
    </div>
  );
}

function AlertDialog({ path, zone, now: given, onClose }: { path: string; zone: Zone; now: Alerting; onClose: () => void }) {
  // As it was when the window opened, because it is loaded again meanwhile.
  const [now] = useState(given);
  const [enabled, setEnabled] = useState(true);
  const [text, setText] = useState((now.emails ?? []).join('\n'));
  const save = useAction(async () => {
    // Without addresses, Cloudflare keeps the ones that it has.
    const body: Alerting = enabled ? { enabled, emails: readEmails(text) } : { enabled };
    if (changedSince(now as Row, (await get<Alerting>(path)) as Row, body, {})) throw new Error('The alerts were changed elsewhere after you opened this window. Close it and open it again, so that the other change is not lost.');
    return call({ method: 'PATCH', path, body });
  }, { success: enabled ? 'Alerts saved' : 'Alerts turned off', refresh: [['ct-alerts', zone.id]], onDone: onClose, needs: 'SSL and Certificates', inline: true });
  return (
    <Dialog title="Certificate alerts" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save alerts</Button></>}>
      <Toggle label="Send alerts" hint="Most of them are harmless, such as a certificate that a service of yours asked for." checked={enabled} onChange={setEnabled} />
      {enabled && <Field label="Email addresses, one per line"><textarea rows={4} value={text} placeholder="admin@example.com" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}
