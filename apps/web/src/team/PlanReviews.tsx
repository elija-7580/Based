// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unabhängige Prüfung eines Plans (ADR 0020): vor „Los“ Kriterien, Autoren und Prüfer, danach Urteil, Grund und Beleg je
// Kriterium. Nacharbeit und eine neue Prüfung beginnen nur auf ausdrücklichen Klick und nur für den gezeigten Stand.
import { REQUEST_REWORK, REVIEW_AGAIN, reviewVerdictLabel } from "@based/brain";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedDialog, BasedLinkRow } from "@based/ui/astryx";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { dateAndTime } from "../shell/format.js";
import { isGuest } from "../shell/guest.js";
import type { StoreClient } from "../worker/client.js";
import "./acceptanceChecks.css";
import { planReviews, type CriterionVerdict, type PlanReviewView, type ReviewedCriterion, type ReviewProgress } from "./planReviewModel.js";

const STATES: Record<ReviewProgress["state"], string> = {
  waiting: "Waiting", checking: "Checking", released: "All criteria met", rework: "Needs rework", unclear: "Unclear", stale: "Outdated", manual: "Check it yourself",
};
const names = new Intl.ListFormat("en-US");
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Prüfungen dieses Plans, solange das Gerät ihn lesen und ändern darf. */
export function usePlanReviews(client: StoreClient, planID: string, runID?: string): PlanReviewView[] {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  return useMemo(() => state.ready && !isGuest() && state.status.state !== "readonly" && state.agents
    ? planReviews(state.agents, planID, runID) : [], [state, planID, runID]);
}

/** Urteil eines Agenten mit Herkunft, Stand und Belegen. Keine eigene Abnahme. */
export function AgentVerdict({ verdict: { reviewer, criterion, progress } }: { verdict: CriterionVerdict }) {
  const { verdict, reason, proofs } = criterion;
  if (!verdict) return null;
  const outdated = progress.state === "stale";
  return <section aria-label="Independent review" data-testid="agent-verdict">
    <strong>{outdated && "Previous version · "}{reviewVerdictLabel(verdict)}</strong>
    <p className="t-desc" title={`Run ${progress.runID} · Version ${progress.version ?? ""}`}>
      {reviewer}{progress.checkedAt !== undefined && ` · ${dateAndTime(progress.checkedAt)}`}
    </p>
    {reason && <p>{reason}</p>}
    {outdated ? <p className="t-desc">The checked output has changed since.</p> : proofs.map((proof) => <div key={proof.runID}>
      <p className="t-desc">Evidence · {proof.step}</p>
      <p>{proof.result || "This step has no result anymore."}</p>
    </div>)}
  </section>;
}

function CriterionDialog({ view, criterion, onClose }: { view: PlanReviewView; criterion: ReviewedCriterion; onClose: () => void }) {
  const { reviewer, progress } = view;
  return <BasedDialog open title={criterion.title} subtitle={criterion.step} onClose={onClose}
    actions={<BasedButton label="Close" variant="ghost" onClick={onClose} />}>
    <div className="manual-check-detail">
      {progress && criterion.verdict ? <>
        <p className="t-desc">An agent’s verdict on this version. It grants no approval.</p>
        <AgentVerdict verdict={{ reviewer, criterion, progress }} />
      </> : <p className="t-desc">{progress ? progress.reason : `${reviewer} checks this after the step is done.`}</p>}
    </div>
  </BasedDialog>;
}

interface ReviewNoticeProps {
  client: StoreClient;
  progress: ReviewProgress;
  onReopened: () => void;
}

/** Warum die Folgeschritte warten, und der eine Schritt dagegen. */
function ReviewNotice({ client, progress, onReopened }: ReviewNoticeProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { state, reason, next, runID, stamp } = progress;
  if (state === "waiting" || state === "checking" || state === "released") return null;
  const reopen = () => {
    setBusy(true);
    setError("");
    client.agents({ op: "reopenReview", id: runID, stamp }).then(() => { setBusy(false); onReopened(); }, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  const again = next && !next.block ? `This runs ${names.format(next.runs.map((r) => `“${r.data.title || r.name}”`))} again.` : next?.block;
  return <>
    <div className="plan-notice" role="status" data-testid="plan-review-notice">
      <StatusCircle state="needs" />
      <span className="plan-notice-text"><strong>{STATES[state]}</strong> – {reason}{again && ` ${again}`}</span>
      {next && !next.block && <BasedButton label={next.kind === "rework" ? REQUEST_REWORK : REVIEW_AGAIN} onClick={reopen} disabled={busy} />}
    </div>
    {error && <p className="t-desc plan-review-text" role="alert">{error}</p>}
  </>;
}

function PlanReview({ client, view }: { client: StoreClient; view: PlanReviewView }) {
  const { title, reviewer, authors, criteria, problem, progress } = view;
  const [open, setOpen] = useState(!progress);
  const [shownID, setShown] = useState<string>();
  const section = useRef<HTMLElement>(null);
  // Mit dem Hinweis verschwindet sein Knopf: Die Tastatur bleibt an dieser Prüfung, außer man ist schon woanders.
  const keepFocus = () => {
    const at = document.activeElement;
    if (!at || at === document.body || section.current?.contains(at)) section.current?.querySelector("button")?.focus();
  };
  const shown = criteria.find((c) => c.id === shownID);
  const count = `${criteria.length} ${criteria.length === 1 ? "criterion" : "criteria"}`;
  return <section ref={section} className="manual-checks" aria-label={`Independent review: ${title}`} data-testid="plan-review">
    <BasedLinkRow label="Independent review" snippet={title} meta={progress ? STATES[progress.state] : count} expanded={open} onClick={() => setOpen(!open)} />
    {progress && <ReviewNotice key={progress.stamp} client={client} progress={progress} onReopened={keepFocus} />}
    {problem && <p className="t-desc plan-review-text" role="alert">{problem}</p>}
    {open && <>
      {authors.length > 0 && <p className="t-desc plan-review-text">{reviewer} checks the work of {names.format(authors)}.</p>}
      {criteria.map((c) => <BasedLinkRow key={c.id} label={c.title} snippet={c.step}
        meta={c.verdict ? `${progress?.state === "stale" ? "Outdated · " : ""}${reviewVerdictLabel(c.verdict)}` : "Unchecked"} onClick={() => setShown(c.id)} />)}
    </>}
    {shown && <CriterionDialog view={view} criterion={shown} onClose={() => setShown(undefined)} />}
  </section>;
}

interface PlanReviewsProps {
  client: StoreClient;
  planID: string;
  /** Nur die Prüfung, die in diesem Lauf stattfindet. */
  runID?: string;
}

export function PlanReviews({ client, planID, runID }: PlanReviewsProps) {
  const views = usePlanReviews(client, planID, runID);
  return <>{views.map((view) => <PlanReview key={view.nodeID} client={client} view={view} />)}</>;
}
