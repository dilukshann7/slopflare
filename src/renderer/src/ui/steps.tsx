import { Check } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ask, Button, Dialog, FormError, useBackGuard } from './kit';
import '../pages/moving.css';

/** A long form in steps. The caller checks a step before it moves on. */
export function StepDialog({ title, steps, step, onBack, onNext, next, busy, error, attempt, unsaved, onClose, children }: {
  title: string;
  steps: string[];
  step: number;
  onBack: () => void;
  onNext: () => void;
  /** Text of the main button. */
  next: string;
  busy?: boolean;
  error?: string | null;
  attempt?: number;
  /** Something was entered that would be lost. */
  unsaved: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    // The dialog itself takes care of the first step.
    if (first.current) { first.current = false; return; }
    body.current?.closest('.dialog-body')?.scrollTo(0, 0);
    (body.current?.querySelector<HTMLElement>(':is(input, select, textarea):not(:disabled)') ?? body.current)?.focus();
  }, [step]);
  const leave = async (then?: () => void) => {
    if (busy || (unsaved && !(await ask({ title: 'Close without finishing?', body: 'What you entered is lost.', action: 'Close' })))) return;
    onClose();
    then?.();
  };
  const close = () => void leave();
  useBackGuard(() => unsaved && !busy, leave);
  return (
    <Dialog wide loose title={title} onClose={close} onSubmit={() => !busy && onNext()} footer={<>{step > 0 && <Button className="left" disabled={busy} onClick={onBack}>Back</Button>}<Button disabled={busy} onClick={close}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{next}</Button></>}>
      <ol className="mv-steps" aria-label="Steps">
        {steps.map((name, i) => <li key={name} aria-current={i === step ? 'step' : undefined} data-done={i < step || undefined}><i>{i < step ? <Check size={12} /> : i + 1}</i>{name}</li>)}
      </ol>
      <div ref={body} tabIndex={-1} className="stack mv-step">{children}</div>
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

/** One choice of a few, each with a line that explains it. */
export function Choices<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [id: T, name: string, text?: ReactNode][]; onChange: (value: T) => void; disabled?: boolean }) {
  const name = useId();
  return (
    <fieldset className="mv-choices" disabled={disabled}>
      <legend>{label}</legend>
      <div>
        {options.map(([id, title, text]) => (
          <label key={id}>
            <input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} />
            <span><b>{title}</b>{text && <span className="small muted">{text}</span>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A code example with a button to copy it. */
export function Example({ text, label, children }: { text: string; label: string; children?: ReactNode }) {
  return <div className="inset mv-example"><pre aria-label={label}>{text}</pre>{children}</div>;
}
