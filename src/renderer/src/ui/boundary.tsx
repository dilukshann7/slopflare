import { Component, type ReactNode } from 'react';
import { copy } from '../lib/api';
import { Button, Page } from './kit';

interface Props {
  /** Address of the page. Going to another one recovers. */
  route: string;
  onCrash: () => void;
  /** Drops what the failed page had loaded, because an unexpected answer is the likely cause. */
  onReset: () => void;
  children: ReactNode;
}

/** Catches errors while a page is drawn. Without this, React removes the whole window. */
export class Boundary extends Component<Props, { error?: Error; route: string }> {
  override state: { error?: Error; route: string } = { route: this.props.route };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps({ route }: Props, state: { error?: Error; route: string }) {
    return route === state.route ? null : { error: undefined, route };
  }

  override componentDidCatch() {
    this.props.onCrash();
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const again = () => {
      this.props.onReset();
      this.setState({ error: undefined });
    };
    return (
      <Page title="This page could not be shown">
        <div className="card empty" role="alert">
          <h3>Slopflare could not show this page</h3>
          <p>Cloudflare may have sent something that Slopflare does not know yet. Nothing was changed by this. The other pages still work.</p>
          <p className="mono break">{error.message}</p>
          <div className="row">
            <Button onClick={() => copy(`${error.name}: ${error.message}\n${error.stack ?? ''}`, 'Error text copied')}>Copy error text</Button>
            <Button kind="primary" onClick={again}>Try again</Button>
          </div>
        </div>
      </Page>
    );
  }
}
