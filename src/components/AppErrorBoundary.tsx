import { Component, type ErrorInfo, type ReactNode } from "react";
import { BrandWordmark } from "./Brand";
import { reportRenderCrash } from "../lib/crashTelemetry";

type Props = { children: ReactNode };
type State = { error: Error | null };

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Human Penned render failed", error, info.componentStack);
    reportRenderCrash(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="recovery-state" role="alert">
        <BrandWordmark />
        <h1>This tab couldn’t be restored.</h1>
        <p>Your saved document is safe. Reload Human Penned to reconnect this tab to the current version.</p>
        <button className="button button--ink" onClick={() => window.location.reload()}>
          Reload Human Penned
        </button>
      </main>
    );
  }
}
