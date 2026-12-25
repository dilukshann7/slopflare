import { ArrowUpRight, Save } from 'lucide-react';
import { type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, useApi } from '../lib/api';
import { num } from '../lib/format';
import { Button, CopyButton, IconButton } from '../ui/kit';
import { toast } from '../ui/toast';
import './compute.css';

/** Opens a page of this account in the dashboard, for what the app leaves out. */
export function OpenInCloudflare({ path, children = 'Open in Cloudflare' }: { path: string; children?: ReactNode }) {
  const account = useAccount();
  return <Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/${path}`)}><ArrowUpRight size={14} /> {children}</Button>;
}

/** Loads something again while `active`, and not the rest of the time. */
export function usePolling(name: string, active: boolean, every: number, refetch: () => Promise<unknown>) {
  useApi(['compute-poll', name], async () => { await refetch(); return true; }, { enabled: active, poll: every });
}

/** More than this makes the window slow, and nobody reads it here. */
const SHOWN = 100_000;

/** Text of any length, with buttons to copy it and to save it. */
export function LongText({ text, label, file, ending }: { text: string; label: string; /** Suggested name without its ending. */ file: string; ending?: '.md' | '.html' }) {
  const save = async () => {
    const res = await bridge.saveText(text, `${file.replace(/[^\w.-]+/g, '-').slice(0, 80)}${ending ?? (/^\s*[[{]/.test(text) ? '.json' : '.txt')}`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };
  return (
    <div className="inset cx-text">
      <pre tabIndex={0} aria-label={label}>{text.slice(0, SHOWN)}</pre>
      <span className="cx-text-tools"><CopyButton text={text} label={`Copy: ${label}`} /><IconButton label={`Save to a file: ${label}`} onClick={save}><Save size={14} /></IconButton></span>
      {text.length > SHOWN && <p className="small muted">These are the first {num(SHOWN)} of {num(text.length)} characters. Copy or save the text to get all of it.</p>}
    </div>
  );
}
