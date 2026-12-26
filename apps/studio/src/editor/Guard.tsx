import { Component, type ReactNode } from 'react';

/** Keeps a fault in one panel from taking the whole editor, and the work on screen, with it. */
export class Guard extends Component<{ name: string; children: ReactNode }, { problem: string | null }> {
  override state = { problem: null as string | null };
  static getDerivedStateFromError(e: unknown): { problem: string } { return { problem: e instanceof Error ? e.message : String(e) }; }
  override render(): ReactNode {
    if (this.state.problem === null) return this.props.children;
    return <div className="panel-empty" role="alert"><p>The {this.props.name} stopped because of a fault in CUT ({this.state.problem}). Your edit is safe.</p><p><button type="button" className="btn sm" onClick={() => this.setState({ problem: null })}>Open it again</button></p></div>;
  }
}
