// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { reviewVerdictLabel } from "@based/brain";
import { BasedButton, BasedDialog, BasedField, BasedLinkRow, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useRunWritten } from "../home/RunWritten.js";
import type { PageReplica, StoreClient } from "../worker/client.js";
import "./acceptanceChecks.css";
import { manualChecks, pageRevision, validCheck, type Criterion, type ManualCheck } from "./acceptanceEvidence.js";
import { verdictsOn, type CriterionVerdict } from "./planReviewModel.js";
import { AgentVerdict, PlanReviews, usePlanReviews } from "./PlanReviews.js";

const labels = { unchecked: "Unchecked", stale: "Outdated", confirmed: "Manually confirmed", failed: "Manual check failed" };
const artifacts = [
  { id: "result", label: "Run output" },
  { id: "commit", label: "Git commit" },
  { id: "page", label: "Based page written by this run" },
  { id: "document", label: "Document revision" },
];

function ReviewNote({ proof, outdated }: { proof: NonNullable<Criterion["receipt"]>; outdated: boolean }) {
  return <section aria-label="Review note">
    <strong>{outdated ? "Previous version · " : ""}{labels[proof.verdict]}</strong>
    <p className="t-desc" title={`Run ${proof.runID} · Output ${proof.version}`}>{new Date(proof.checkedAt).toLocaleString()}</p>
    {proof.revision && <p className="t-desc">{proof.artifact === "commit" ? "Commit" : "Document"} · {proof.revision}</p>}
    <p>{proof.note}</p>
  </section>;
}

function ManualReview({ item, verdicts, client, close, record }: {
  client: StoreClient;
  item: Criterion;
  /** Urteile unabhängiger Prüfungen: eigene Herkunft, nie eine eigene Abnahme. */
  verdicts: readonly CriterionVerdict[];
  close: () => void;
  record: (item: Criterion, check: ManualCheck, page?: PageReplica) => boolean;
}) {
  const [history, setHistory] = useState(false);
  const [note, setNote] = useState("");
  const [artifact, setArtifact] = useState<ManualCheck["artifact"]>("result");
  const [revision, setRevision] = useState("");
  const [changed, setChanged] = useState(false);
  const written = useRunWritten(client, artifact === "page" ? item.runID : undefined);
  const [pageID, selectPage] = useState("");
  const [page, setPage] = useState<PageReplica>();
  const selected = artifact === "page" && written?.pages.some(p => p.pageID === pageID) ? pageID : "";
  useEffect(() => {
    if (!selected) return;
    let live = true, opened: PageReplica | undefined;
    void client.openPage(selected).then(p => {
      if (!live) { p.close(); return; }
      opened = p;
      setPage(p);
      setRevision(pageRevision(p));
    }, () => { if (live) setChanged(true); });
    return () => { live = false; opened?.close(); };
  }, [selected, client]);
  const check: ManualCheck = { source: "manual", verdict: "confirmed", artifact, note, revision };
  const submit = (verdict: ManualCheck["verdict"]) => {
    if (record(item, { ...check, verdict }, artifact === "page" ? page : undefined)) close();
    else setChanged(true);
  };
  const proof = item.receipt;
  const disabled = changed || !validCheck(check);
  return <BasedDialog open form title={item.title} subtitle={item.step} onClose={close}
    actions={<>
      <BasedButton label="Back" variant="ghost" onClick={close} />
      {item.version && <>
        <BasedButton label="Mark failed" disabled={disabled} onClick={() => submit("failed")} />
        <BasedButton label="Confirm manually" variant="primary" disabled={disabled} onClick={() => submit("confirmed")} />
      </>}
    </>}>
    <section className="manual-check-detail">
      <p className="t-desc">Your own check, kept in this tab. Reloading clears it. It grants no approval.</p>
      {proof && <ReviewNote proof={proof} outdated={item.status === "stale"} />}
      {verdicts.map(v => <AgentVerdict key={v.progress.runID} verdict={v} />)}
      {item.previous.length > 0 && <>
        <BasedButton label={history ? "Hide earlier checks" : "Show earlier checks"} variant="ghost" onClick={() => setHistory(!history)} />
        {history && [...item.previous].reverse().map((entry, index) =>
          <ReviewNote key={index} proof={entry} outdated={!!entry.outdated || entry.version !== item.version} />)}
      </>}
      {item.version ? <>
        <p title={`Output ${item.version}`}>{item.result}</p>
        <BasedPicker label="Reviewed" value={artifact} options={artifacts}
          onChange={id => { setArtifact(id as ManualCheck["artifact"]); selectPage(""); setPage(undefined); setRevision(""); }} />
        {artifact === "page" && <>
          <BasedPicker label="Written page" value={selected} options={[{ id: "", label: "Choose a page" },
            ...(written?.pages ?? []).map(p => ({ id: p.pageID, label: p.label || p.pageID }))]}
            onChange={id => { selectPage(id); setPage(undefined); setRevision(""); }} />
          {written && !written.pages.length ? <p className="t-desc">No written pages available.</p> : revision ? <p className="t-desc">{revision}</p> : null}
        </>}
        {(artifact === "commit" || artifact === "document") && <BasedField label={artifact === "commit" ? "Full Git commit ID" : "Document and revision ID"}
          value={revision} onChange={setRevision} hint="Entered manually. Based cannot detect external changes." />}
        <BasedTextArea label={proof ? "New observation" : "What did you check?"} value={note} onChange={setNote}
          placeholder="Describe what you observed yourself." maxLength={2000} rows={3} />
      </> : <p className="t-desc">Waiting for the completed run and its output.</p>}
      {changed && <p role="alert">This result or your access changed. Reopen the check.</p>}
    </section>
  </BasedDialog>;
}

interface AcceptanceChecksProps {
  client: StoreClient;
  planID: string;
  /** Nur Kriterien und Prüfung dieses Laufs. */
  runID?: string;
}

/** Stand in der Zeile. Ein Urteil eines Agenten steht neben der eigenen Prüfung und ersetzt sie nicht. */
function rowMeta(item: Criterion, verdicts: readonly CriterionVerdict[]): string {
  const shown = verdicts.find(v => v.criterion.verdict !== "met") ?? verdicts[0];
  if (!shown?.criterion.verdict) return labels[item.status];
  const verdict = shown.progress.state === "stale" ? "outdated" : reviewVerdictLabel(shown.criterion.verdict).toLowerCase();
  return `Review: ${verdict} · ${labels[item.status]}`;
}

/** Abnahme eines Plans oder Laufs: unabhängige Prüfung, darunter die eigene. */
export function AcceptanceChecks(props: AcceptanceChecksProps) {
  return <><PlanReviews {...props} /><ManualChecks {...props} /></>;
}

function ManualChecks({ client, planID, runID }: AcceptanceChecksProps) {
  const book = manualChecks(client);
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const revision = useSyncExternalStore(book.subscribe, book.revision);
  const items = useMemo(() => book.read(planID, runID), [book, planID, runID, state, revision]);
  const reviews = usePlanReviews(client, planID);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Criterion>();
  if (!items.length) return null;
  const current = shown && items.find(c => c.id === shown.id);
  const summary = (["confirmed", "failed", "stale", "unchecked"] as const).flatMap(status => {
    const count = items.filter(c => c.status === status).length;
    return count ? [count + " " + ({ confirmed: "confirmed", failed: "failed", stale: "outdated", unchecked: "unchecked" })[status]] : [];
  }).join(" · ");
  return <section className="manual-checks" aria-label="Manual checks" data-testid="manual-checks">
    <BasedLinkRow label="Manual checks" meta={summary} expanded={open} onClick={() => setOpen(!open)} />
    {open && items.map(item => <BasedLinkRow key={item.id} label={item.title} snippet={runID ? undefined : item.step}
      meta={rowMeta(item, verdictsOn(reviews, item.runID, item.title))} onClick={() => setShown(item)} />)}
    {current && shown && (current.version !== shown.version || current.receipt !== shown.receipt ?
      <BasedDialog open title="Review changed" onClose={() => setShown(undefined)}>
        <p>Reopen this criterion to check the latest result.</p>
      </BasedDialog> :
      <ManualReview client={client} item={shown} verdicts={verdictsOn(reviews, shown.runID, shown.title)} close={() => setShown(undefined)} record={book.record} />)}
  </section>;
}
