// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Component, type ComponentType, type ReactNode } from "react";
import { BasedButton } from "@based/ui/astryx";
import { diagnosticsLog } from "./diagnostics.js";

interface Props {
  area: string;
  children: ReactNode;
  close?: (() => void) | undefined;
  reset?: unknown;
}

export class ViewBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  override componentDidCatch() {
    // The crash report reads this log. Neither the exception nor props are safe to record.
    diagnosticsLog.add("error", "View failed: " + this.props.area);
  }

  override componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.reset !== this.props.reset) this.setState({ failed: false });
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="view-error" role="alert" data-testid="view-error">
        <h2 className="t-section">Something went wrong</h2>
        <p className="t-desc">Only this view stopped. The rest of Based keeps working.</p>
        <div className="view-error-actions">
          <BasedButton label="Reload this view" onClick={() => this.setState({ failed: false })} />
          <BasedButton label="Report" variant="ghost" onClick={() => void import("./reportUI.js").then(m => m.startReport())} />
          {this.props.close && <BasedButton label="Close" variant="ghost" onClick={this.props.close} />}
        </div>
      </section>
    );
  }
}

export function guarded<P extends object>(area: string, Content: ComponentType<P>) {
  return function Guarded(props: P) {
    const { onClose, pageID, id, open } = props as { onClose?: () => void; pageID?: string; id?: string; open?: boolean };
    return <ViewBoundary area={area} close={onClose} reset={pageID ?? id ?? open}><Content {...props} /></ViewBoundary>;
  };
}
