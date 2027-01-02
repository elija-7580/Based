// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Component, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { BasedButton } from "@based/ui/astryx";
import { useBeside } from "./beside.js";
import { backgroundRetry, type BackgroundRetry } from "./backgroundRetry.js";
import { diagnosticsLog } from "./diagnostics.js";
import { PartLoadError } from "./lateView.js";

interface Props {
  area: string;
  children: ReactNode;
  close?: (() => void) | undefined;
  reset?: unknown;
  /** Niemand hat diesen Teil geöffnet: Scheitert er, steht `idle` da (sonst nichts), und er versucht es von selbst wieder. */
  quiet?: boolean | undefined;
  idle?: ReactNode;
  /** Der Berichtsdialog selbst: Aus seiner Meldung heraus gibt es nichts zu melden. */
  noReport?: boolean;
}
interface State { failed: { load?: PartLoadError } | undefined }

/** So oft startet ein stiller Teil neu, der beim Zeichnen abstürzt. Das liegt am Code, nicht am Netz. */
const CRASH_RESTARTS = 3;

export class ViewBoundary extends Component<Props, State> {
  override state: State = { failed: undefined };
  static getDerivedStateFromError(error: unknown): State {
    return { failed: error instanceof PartLoadError ? { load: error } : {} };
  }

  private crashes = 0;
  private readonly crashRetry = backgroundRetry();
  private watched: BackgroundRetry | undefined;
  private stop: (() => void) | undefined;

  override componentDidCatch(error: unknown) {
    // The crash report reads this log. Neither the exception nor props are safe to record.
    diagnosticsLog.add("error", "View failed: " + this.props.area);
    if (error instanceof PartLoadError) error.renew();
    else this.crashes += 1;
    this.retryQuietly();
  }

  override componentDidUpdate(previous: Props) {
    if (previous.reset !== this.props.reset && this.state.failed) this.restart();
    else if (previous.quiet !== this.props.quiet) this.retryQuietly();
  }

  override componentWillUnmount() { this.watch(undefined); }

  private readonly restart = () => this.setState({ failed: undefined });

  private watch(retry: BackgroundRetry | undefined) {
    if (this.watched === retry) return;
    this.stop?.();
    this.watched = retry;
    this.stop = retry?.subscribe(this.restart);
  }

  private retryQuietly() {
    const { failed } = this.state;
    if (!this.props.quiet || !failed || (!failed.load && this.crashes > CRASH_RESTARTS)) { this.watch(undefined); return; }
    const retry = failed.load?.retry ?? this.crashRetry;
    this.watch(retry);
    retry.failed();
  }

  override render() {
    const { failed } = this.state;
    if (!failed) return this.props.children;
    if (this.props.quiet) return this.props.idle ?? null;
    return <ViewFailure loading={!!failed.load} reload={this.restart} close={this.props.close} report={!this.props.noReport} />;
  }
}

function subscribeNetwork(fn: () => void): () => void {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => { window.removeEventListener("online", fn); window.removeEventListener("offline", fn); };
}

function ViewFailure({ loading, reload, close, report }: { loading: boolean; reload: () => void; close: (() => void) | undefined; report: boolean }) {
  const away = useSyncExternalStore(subscribeNetwork, () => navigator.onLine === false, () => false);
  const [missed, setMissed] = useState(false);
  useEffect(() => { if (loading && away) setMissed(true); }, [loading, away]);
  const [title, text] = !loading || !(away || missed) ? ["Something went wrong", "Only this view stopped. The rest of Based keeps working."]
    : away ? ["You’re offline", "Reconnect, then reload this view. The rest of Based keeps working."]
    : ["You’re back online", "Reload this view to open it."];
  const { ref, place } = useBeside();
  return place(
    <section ref={ref} className="view-error" role="alert" data-testid="view-error">
      <h2 className="t-section">{title}</h2>
      <p className="t-desc">{text}</p>
      <div className="view-error-actions">
        <BasedButton label="Reload this view" onClick={reload} />
        {report && <BasedButton label="Report" variant="ghost" onClick={() => void import("./reportUI.js").then(m => m.startReport())} />}
        {close && <BasedButton label="Close" variant="ghost" onClick={close} />}
      </div>
    </section>,
  );
}

export function guarded<P extends object>(area: string, Content: ComponentType<P>) {
  return function Guarded(props: P) {
    const { onClose, pageID, id, open } = props as { onClose?: () => void; pageID?: string; id?: string; open?: boolean };
    return <ViewBoundary area={area} close={onClose} reset={pageID ?? id ?? open}><Content {...props} /></ViewBoundary>;
  };
}
