// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen eines Agenten unter seiner Antwort (26.12.2026): Ein Agent am Server darf manches nicht allein und legt
// dafür eine Rückfrage ab (tools/requests.ts). Beantwortet wird sie hier, wo man gerade liest, nicht nur im Eingang.
// Was gefragt ist, kommt immer aus dem Record, nie aus dem Text des Agenten; antworten kann nur der Mensch, und seine
// Antwort gilt genau der Fassung, die er gesehen hat (`revision`).
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { approvalSentence } from "@based/brain/home";
import { StatusCircle, type CircleState } from "@based/ui";
import { BasedButton, BasedCheck, BasedIconButton, BasedShowMore } from "@based/ui/astryx";
import { ApprovalRequest } from "../home/ApprovalRequest.js";
import { askedPage, askedPages, pageTitles } from "../home/ApprovalDetails.js";
import { Icon } from "../icons.js";
import type { RequestState, Review } from "../inbox/approval.js";
import type { StoreClient } from "../worker/client.js";
import { requestGroups, summaryOf, trashedPage } from "./requests.js";

const OUTCOME: Record<string, { state: CircleState; label: string }> = {
  done: { state: "done", label: "Allowed" }, queued: { state: "running", label: "Allowed, waiting for your Based server" },
  running: { state: "running", label: "Allowed, waiting for your Based server" }, cancelled: { state: "stopped", label: "Denied" },
  failed: { state: "failed", label: "Allowed, but it didn’t work" },
};

export function ChatRequests({ client, ids, live, onShown }: { client: StoreClient; /** Die Rückfragen stehen da (sie werden erst geladen). */ onShown?: (() => void) | undefined; ids: readonly string[]; /** Der Agent arbeitet noch: es können weitere dazukommen. */ live: boolean }) {
  const agents = useSyncExternalStore(client.subscribe, () => client.getState().agents);
  const readOnly = useSyncExternalStore(client.subscribe, () => client.getState().status.state === "readonly");
  const [found, setFound] = useState<readonly RequestState[]>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const wanted = ids.join(" ");
  useEffect(() => {
    // Während einer Sammelantwort ändert sich mit jeder einzelnen der Stand; gelesen wird danach einmal.
    if (busy) return;
    let current = true;
    void client.agents<RequestState[]>({ op: "requests", ids: wanted.split(" ") }).then((rows) => { if (current) setFound(rows); }, () => undefined);
    return () => { current = false; };
  }, [client, wanted, agents, busy, refresh]);
  // Nur beim Erscheinen, nicht beim Aufklappen: sonst spränge die Liste unter der Maus weg.
  const shown = !!found?.length;
  useLayoutEffect(() => { if (shown) onShown?.(); }, [shown, live]);
  if (!found?.length) return null;

  const { pages, single, answered } = requestGroups(found);
  if (live) {
    const n = pages.length + single.length;
    return n ? <p className="t-desc chat-requests-wait">{n === 1 ? "1 request needs" : `${n} requests need`} your OK. You can decide as soon as Based has finished.</p> : null;
  }
  const answer = (r: Review, ok: boolean) => client.agents({ op: "reviewRequest", id: r.id, revision: r.revision, ok });
  return <section className="chat-requests" aria-label="Requests from Based" data-testid="chat-requests">
    {summaryOf(answered).map((s) => {
      const outcome = OUTCOME[s.status] ?? { state: "stopped" as const, label: "Answered" };
      return <div key={s.status} role="status" data-testid="chat-request-outcome" data-status={s.status}>
        <div className="chat-step-row">
          <StatusCircle state={outcome.state} size={16} />
          <span className="chat-step-label">{outcome.label}</span>
          <span className="chat-step-target" title={s.text}>{s.text}</span>
        </div>
        {s.status === "failed" && s.reason ? <p className="t-desc chat-step-error">{s.reason}</p> : null}
      </div>;
    })}
    {readOnly && pages.length + single.length ? <p className="t-desc">{pages.length + single.length === 1 ? "1 request is" : `${pages.length + single.length} requests are`} waiting for someone who can edit this workspace.</p> : <>
      {pages.length ? <TrashRequests client={client} rows={pages} answer={answer} busy={busy} setBusy={setBusy} /> : null}
      <BasedShowMore items={single} limit={3} noun="requests">{(shown) => shown.map((r) =>
        <ApprovalRequest key={r.id} testID="chat-request" tool={r.tool} input={r.input} always={false}
          text={askedPage(r.input) ? approvalSentence("Based", r.tool, r.input, askedPage(r.input)) : r.question}
          onAnswer={(c) => answer(r, c !== "deny").finally(() => setRefresh((n) => n + 1))} />)}</BasedShowMore>
    </>}
  </section>;
}

/** Mehrere Seiten für den Papierkorb: eine Liste mit Haken statt vieler gleicher Freigaben. Was keinen Haken hat, bleibt offen. */
function TrashRequests({ client, rows, answer, busy, setBusy }: {
  client: StoreClient; rows: readonly Review[]; answer: (r: Review, ok: boolean) => Promise<unknown>; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const titles = useSyncExternalStore(client.subscribe, () => client.getState().titles);
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<{ ok: boolean; at: number; of: number }>();
  const [missed, setMissed] = useState(0);
  const locked = useRef(false);
  const chosen = rows.filter((r) => !without.has(r.id));
  const all = chosen.length === rows.length;

  const decide = async (ok: boolean) => {
    if (locked.current || !chosen.length) return;
    locked.current = true;
    setBusy(true);
    let failed = 0;
    // Nacheinander: jede Antwort prüft ihre eigene Fassung, und eine geänderte Rückfrage hält die übrigen nicht auf.
    for (const [i, r] of chosen.entries()) {
      setProgress({ ok, at: i + 1, of: chosen.length });
      await answer(r, ok).catch(() => { failed++; });
    }
    locked.current = false;
    setMissed(failed);
    setProgress(undefined);
    setWithout(new Set());
    setBusy(false);
  };
  const toggle = (id: string, on: boolean) => setWithout((was) => { const next = new Set(was); if (on) next.delete(id); else next.add(id); return next; });
  const amount = (word: string) => (all ? `${word} all ${rows.length}` : `${word} ${chosen.length}`);

  return <div className="chat-requests-pages" role="group" aria-label="Approval needed" data-testid="chat-requests-pages">
    <div className="chat-requests-head">
      <StatusCircle state="needs" size={16} />
      <div>
        <h3 className="t-label">Move {rows.length} pages to the Trash?</h3>
        <p className="t-desc">Nothing has moved yet. You can restore pages from the Trash.</p>
      </div>
    </div>
    <BasedShowMore items={rows} limit={6} noun="pages">{(shown) => <ul className="chat-requests-list">{shown.map((r) => {
      const id = trashedPage(r.input)!;
      const page = askedPages(id, pageTitles(id, titles) ?? [r.question.replace(/^Move to Trash: /, "")])[0]!;
      return <li key={r.id}>
        <BasedCheck label={page.title} checked={!without.has(r.id)} disabled={busy} onChange={(on) => toggle(r.id, on)}
          description={[page.path ? `In ${page.path}` : "Top level", page.inside ? `${page.inside} ${page.inside === 1 ? "page" : "pages"} inside` : ""].filter(Boolean).join(" · ")} />
        <BasedIconButton label={`Open ${page.title}`} icon={<Icon name="forward" size={16} />} onClick={() => { window.location.hash = `page-${id}`; }} />
      </li>;
    })}</ul>}</BasedShowMore>
    {missed ? <p className="t-desc" role="alert">{missed === 1 ? "1 request" : `${missed} requests`} changed or could not be answered. Check what is still open here.</p> : null}
    <div className="chat-requests-actions">
      <span className="t-desc" role="status">{progress ? `${progress.ok ? "Allowing" : "Denying"} ${progress.at} of ${progress.of}…` : all ? "" : `${rows.length - chosen.length} left open`}</span>
      <BasedButton label={amount("Deny")} disabled={busy || !chosen.length} onClick={() => void decide(false)} />
      <BasedButton variant="primary" label={amount("Allow")} busy={busy && !!progress?.ok} disabled={busy || !chosen.length} onClick={() => void decide(true)} />
    </div>
  </div>;
}
