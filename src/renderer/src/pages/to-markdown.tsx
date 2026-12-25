import { CircleAlert, FileText, Info, LoaderCircle, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { ChosenFile } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, CfError, get, useApi } from '../lib/api';
import { explain } from '../lib/errors';
import { bytes, num, visible } from '../lib/format';
import { useKept } from '../lib/kept';
import { endings, isPicture, readConverted, textName, type Converted } from '../lib/to-markdown';
import { ask, Async, Button, Card, Empty, IconButton, Page } from '../ui/kit';
import { LongText } from './compute-parts';
import './tools.css';
import './lookup.css';

const NEEDS = 'Workers AI';

interface Done extends Converted {
  id: string;
  name: string;
  size: number;
  busy?: boolean;
}

export function ToMarkdown() {
  const account = useAccount();
  const supported = useApi(['markdown-formats', account.id], async () => endings(await get(`/accounts/${account.id}/ai/tomarkdown/supported`)));
  const [files, change] = useKept<Done[]>(['to-markdown', account.id], []);
  const [problem, setProblem] = useState<string>();
  const busy = files.some((f) => f.busy);

  const convert = async (file: ChosenFile) => {
    const put = (next: Partial<Done>) => change((old) => old.map((f) => (f.id === file.id ? { ...f, ...next, busy: false } : f)));
    change((old) => [{ id: file.id, name: file.name, size: file.size, busy: true }, ...old]);
    try {
      const res = await bridge.uploadFile(file.id, `/accounts/${account.id}/ai/tomarkdown`);
      if (!res.ok) throw new CfError(res.errors, res.status);
      put(readConverted(res.result));
    } catch (error) {
      put({ error: explain(error, NEEDS) });
    }
  };
  const choose = async () => {
    setProblem(undefined);
    try {
      const file = await bridge.chooseFile(supported.data ?? []);
      if (!file) return;
      if (!file.size) throw new Error(`The file ${file.name} is empty.`);
      if (isPicture(file.name) && !(await ask({ title: 'Describe this picture with AI?', body: <>Two AI models look at <b>{visible(file.name)}</b> and write down what is in it. That counts towards the free daily allowance of Workers AI. What goes beyond it costs money on a paid plan.</>, action: 'Describe picture', safe: true }))) return;
      await convert(file);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const button = <Button kind="primary" busy={busy} disabled={!supported.data?.length} onClick={choose}>{!busy && <Plus size={14} />} Choose file</Button>;
  return (
    <Page title="Files to Markdown" sub="Get the text of documents and pictures in a form that AI models read well." actions={button}>
      <div className="note-box"><Info size={16} /><div>The file is sent to Cloudflare, which answers with its text. That is free for most files. Pictures are described by AI models, which counts as use of Workers AI and can cost money.</div></div>
      {problem && <div className="error-box bare" role="alert"><CircleAlert size={17} /><div className="grow">{problem}</div></div>}
      {!(files.length && supported.data) && <Async query={supported} rows={3} bare needs={`${NEEDS} Read`}>
        {(list) => <Card><Empty title="No file converted yet" action={button}>{list.length ? `Cloudflare reads these files: ${list.join(', ')}.` : 'Cloudflare lists no kind of file that it can read at the moment.'}</Empty></Card>}
      </Async>}
      {files.map((f) => (
        <Card key={f.id} title={<><FileText size={16} /><h2 className="truncate" title={visible(f.name)}>{visible(f.name)}</h2><span className="count">{bytes(f.size)}{f.tokens !== undefined && `, ${num(f.tokens)} tokens`}</span></>} actions={!f.busy && <IconButton label={`Remove ${visible(f.name)}`} onClick={() => change((old) => old.filter((o) => o.id !== f.id))}><X size={16} /></IconButton>} pad>
          {f.busy ? <p className="tools-wait" role="status"><LoaderCircle size={15} className="spin" /> Cloudflare is reading the file.</p>
            : f.error ? <p className="form-error" role="alert">{f.error}</p>
            : f.text?.trim() ? <LongText text={f.text} label={`Text of ${visible(f.name)}`} file={textName(f.name)} ending=".md" />
            : <p className="muted">No text was found in this file.</p>}
        </Card>
      ))}
      {files.length > 1 && !busy && <div><Button onClick={() => change(() => [])}>Remove all</Button></div>}
    </Page>
  );
}
