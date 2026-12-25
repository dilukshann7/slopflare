import { ExternalLink } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { bridge } from '../lib/api';
import { everything, groupsProblem, toExpression, toGroups, type Groups } from '../lib/rules';
import { blank, Choice, Conditions } from './rule-editor';

type View = 'all' | 'build' | 'text';

/**
 * The "When" part of a rule for products that have a list of rules of their own instead of a
 * ruleset. Returns the part to show, the expression, and what is wrong with it.
 */
export function useWhen({ start, phase, all }: { /** Expression of the rule, or nothing for a new one. */ start?: string; phase: string; /** Says what a rule for every request does. */ all: string }): { part: ReactNode; expression: string; problem: () => string | null } {
  const [expression, setExpression] = useState(start ?? '');
  const [groups, setGroups] = useState<Groups | null>(() => (start ? toGroups(start) : [[blank(phase)]]));
  const [view, setView] = useState<View>(everything(expression) ? 'all' : groups ? 'build' : 'text');
  /** The expression to return to from "Every request". */
  const [kept, setKept] = useState('');
  const [note, setNote] = useState('');

  const show = (next: View) => {
    if (next === view) return;
    setNote('');
    if (next === 'all') { setKept(expression); setExpression('true'); return setView('all'); }
    const text = view === 'all' ? kept : expression;
    const found = text.trim() ? toGroups(text) : [[blank(phase)]];
    setExpression(text);
    if (next === 'build' && !found) {
      setNote('This expression has more detail than the conditions can show. It keeps working as text. Clear it to start again with conditions.');
      return setView('text');
    }
    if (next === 'build') setGroups(found);
    setView(next);
  };

  return {
    expression: expression.trim(),
    problem: () => (view === 'build' && groups && groupsProblem(groups)) || (expression.trim() ? null : 'Enter an expression.'),
    part: (
      <section className="rule-part">
        <div className="row between wrap"><h3>When</h3><Choice label="Which requests" value={view} options={[['all', 'Every request'], ['build', 'Conditions'], ['text', 'Expression']]} onChange={show} /></div>
        {view === 'all' && <p className="muted">{all}</p>}
        {view === 'build' && groups && (
          <>
            <Conditions groups={groups} phase={phase} onChange={(next) => { setGroups(next); setExpression(toExpression(next)); }} />
            {!groupsProblem(groups) && <p className="mono muted break">{expression}</p>}
          </>
        )}
        {view === 'text' && (
          <>
            <textarea rows={4} aria-label="Expression" value={expression} placeholder={'http.request.uri.path eq "/admin"'} spellCheck={false} onChange={(e) => setExpression(e.target.value)} />
            {note && <p className="muted small" role="status">{note}</p>}
            <button type="button" className="link go small" onClick={() => bridge.openExternal('https://developers.cloudflare.com/ruleset-engine/rules-language/')}>About Cloudflare’s Rules language <ExternalLink size={12} /></button>
          </>
        )}
      </section>
    ),
  };
}
