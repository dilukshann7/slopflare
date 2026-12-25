import { useState } from 'react';
import { useAccount } from '../lib/account';
import { modelPath } from '../lib/ai';
import { isHosted, ownSamples, samplesOf, type Listed } from '../lib/ai-catalog';
import { bridge, get, useApi } from '../lib/api';
import { go } from '../lib/route';
import { Async, Button, Card, CopyButton, Segmented } from '../ui/kit';
import './ai-more.css';

/** Everything that Cloudflare says about one model. Null if it says nothing. */
export function useListed(id: string) {
  const account = useAccount();
  return useApi(['ai-model', account.id, id], () => get<Listed>(`/accounts/${account.id}/ai/models/${modelPath(id)}`).catch((error) => { if (error.status === 404) return null; throw error; }), { enabled: !id.startsWith('@') || id.startsWith('@cf/') });
}

/** A piece of code with its language and a button to copy it. */
export const CodeBlock = ({ label, code }: { label: string; code: string }) => <div className="ai-code"><header><span>{label}</span><CopyButton text={code} label={`Copy ${label} code`} /></header><pre>{code}</pre></div>;

/** How an app asks this model. `input` is used if Cloudflare has no example of its own. */
export function CodeFor({ id, input }: { id: string; input: unknown }) {
  const account = useAccount(), query = useListed(id);
  // Without an answer about the model, the code that works for every model is still right.
  const settled = query.isFetched || query.fetchStatus === 'idle';
  return (
    <Async query={{ data: settled ? { listed: query.data } : undefined, error: null, refetch: query.refetch }} bare rows={8}>
      {({ listed }) => <Samples id={id} samples={[samplesOf(listed, account.id), ownSamples(id, input, account.id)].find((s) => s.length)!} />}
    </Async>
  );
}

function Samples({ id, samples }: { id: string; samples: ReturnType<typeof samplesOf> }) {
  const [at, setAt] = useState(0), [label, setLabel] = useState('');
  const { snippets, about } = samples[at], shown = snippets.find((s) => s.label === label) ?? snippets[0];
  return (
    <div className="stack">
      <Card title="Use it in an app" pad actions={
        <>
          {samples.length > 1 && <select aria-label="Example" value={at} onChange={(e) => setAt(Number(e.target.value))}>{samples.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select>}
          {snippets.length > 1 && <Segmented label="Language" value={shown.label} onChange={setLabel} options={snippets.map((s) => [s.label, s.label])} />}
        </>
      }>
        <div className="stack">
          {about && <p className="muted">{about}</p>}
          <CodeBlock label={shown.label} code={shown.code} />
        </div>
      </Card>
      <Card title="What it needs" pad>
        <ul className="am-list">
          <li>A Worker needs a binding to AI with the name AI. <button type="button" className="link go" onClick={() => go('workers')}>Choose a Worker</button> and add it under Bindings.</li>
          <li>Everything outside of Workers needs an API token with the permission {isHosted(id) ? 'Workers AI Read' : 'AI Gateway Run'}. Put it into the variable CLOUDFLARE_API_TOKEN, and never into code. <button type="button" className="link go" onClick={() => go('tokens')}>API tokens</button></li>
          <li>{isHosted(id) ? 'Every run counts towards the free neurons of this account.' : 'Every run costs money from the first one: credits of AI Gateway, or your own key at the provider.'}</li>
        </ul>
        <div style={{ marginTop: 12 }}><Button onClick={() => bridge.openExternal(isHosted(id) ? 'https://developers.cloudflare.com/workers-ai/get-started/' : 'https://developers.cloudflare.com/ai-gateway/usage/rest-api/')}>Read the guide</Button></div>
      </Card>
    </div>
  );
}
