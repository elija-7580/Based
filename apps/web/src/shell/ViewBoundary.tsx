// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Component, useEffect, type ComponentType, type ReactNode } from "react";
import { BasedButton } from "@based/ui/astryx";
import { diagnosticsLog } from "./diagnostics.js";
import { onViewAction, viewAction } from "./lateView.js";

interface Props {
  area: string;
  children: ReactNode;
  close?: (() => void) | undefined;
  reset?: unknown;
  /** Niemand hat diesen Teil geöffnet: Scheitert er, steht nichts da, und die nächste Handlung versucht es neu. */
  quiet?: boolean | undefined;
}

/**
 * Ein geschlossener Dialog: Beim nächsten Öffnen darf er neu laden. Als Effekt, weil React `componentWillUnmount` auch ruft,
 * wenn eine Ansicht nur lädt und dabei ausgeblendet ist. Steht außerhalb der Fehlergrenze: Scheitert ihr Inhalt, hängt React
 * alles darin neu ein, und das zählte sonst als Handlung.
 */
function OnClose() {
  useEffect(() => viewAction, []);
  return null;
}

class Boundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  private stop: (() => void) | undefined;
  override componentDidMount() {
    this.stop = onViewAction(() => { if (this.props.quiet && this.state.failed) this.setState({ failed: false }); });
  }
  override componentWillUnmount() { this.stop?.(); }

  override componentDidCatch() {
    // The crash report reads this log. Neither the exception nor props are safe to record.
    diagnosticsLog.add("error", "View failed: " + this.props.area);
  }

  override componentDidUpdate(previous: Props) {
    if (previous.reset === this.props.reset) return;
    viewAction();
    if (this.state.failed) this.setState({ failed: false });
  }

  private readonly reload = () => { viewAction(); this.setState({ failed: false }); };

  override render() {
    return this.state.failed ? this.failure() : this.props.children;
  }

  private failure() {
    if (this.props.quiet) return null;
    return (
      <section className="view-error" role="alert" data-testid="view-error">
        <h2 className="t-section">Something went wrong</h2>
        <p className="t-desc">Only this view stopped. The rest of Based keeps working.</p>
        <div className="view-error-actions">
          <BasedButton label="Reload this view" onClick={this.reload} />
          <BasedButton label="Report" variant="ghost" onClick={() => void import("./reportUI.js").then(m => m.startReport())} />
          {this.props.close && <BasedButton label="Close" variant="ghost" onClick={this.props.close} />}
        </div>
      </section>
    );
  }
}

export function ViewBoundary(props: Props) {
  return <><Boundary {...props} /><OnClose /></>;
}

export function guarded<P extends object>(area: string, Content: ComponentType<P>) {
  return function Guarded(props: P) {
    const { onClose, pageID, id, open } = props as { onClose?: () => void; pageID?: string; id?: string; open?: boolean };
    return <ViewBoundary area={area} close={onClose} reset={pageID ?? id ?? open}><Content {...props} /></ViewBoundary>;
  };
}
