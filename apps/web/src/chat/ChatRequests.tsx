// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen eines Agenten unter seiner Antwort (26.12.2026): Ein Agent am Server darf manches nicht allein und legt
// dafür eine Rückfrage ab (tools/requests.ts). Beantwortet wird sie hier, wo man gerade liest, nicht nur im Eingang.
// Was gefragt ist, kommt immer aus dem Record, nie aus dem Text des Agenten; antworten kann nur der Mensch, und seine
// Antwort gilt genau der Fassung, die er gesehen hat (`revision`).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { approvalSentence } from "@based/brain/home";
import { StatusCircle, type CircleState } from "@based/ui";
import { BasedButton, BasedCheck, BasedIconButton, BasedInlineStatus, BasedShowMore } from "@based/ui/astryx";
import { ApprovalRequest } from "../home/ApprovalRequest.js";
import { ChangePreview } from "../components/ChangePreview.js";
import { askedPage, askedPages } from "../home/ApprovalDetails.js";
import { Icon } from "../icons.js";
import type { RequestState } from "../inbox/approval.js";
import type { StoreClient } from "../worker/client.js";
import { NO_TICKS, nextTicks, placeOf, requestGroups, summaryOf, trashedPage, type Asked } from "./requests.js";

const OUTCOME: Record<string, { state: CircleState; label: string }> = {
  done: { state: "done", label: "Allowed" }, queued: { state: "running", label: "Allowed, waiting for your Based server" },
  running: { state: "running", label: "Allowed, waiting for your Based server" }, cancelled: { state: "stopped", label: "Denied" },
  failed: { state: "failed", label: "Didn’t work" },
};

/** So lange nimmt nichts eine Antwort an, nachdem sich die offenen Rückfragen geändert haben: Der zweite Klick eines Doppelklicks trifft sonst, was eben nachgerückt ist. */
const SETTLE = 1000;
function useSettled(what: string): boolean {
  const [settled, setSettled] = useState<string>();
  // Jeder Wechsel zählt neu, auch der zurück auf einen Stand, der schon einmal ruhig war.
  useEffect(() => { const t = setTimeout(() => setSettled(what), SETTLE); return () => { clearTimeout(t); setSettled(undefined); }; }, [what]);
  return settled === what;
}

export function ChatRequests({ client, ids, live, onShown }: { client: StoreClient; /** Die Rückfragen stehen da (sie werden erst geladen). */ onShown?: (() => void) | undefined; ids: readonly string[]; /** Der Agent arbeitet noch: es können weitere dazukommen. */ live: boolean }) {
  const agents = useSyncExternalStore(client.subscribe, () => client.getState().agents);
  const readOnly = useSyncExternalStore(client.subscribe, () => client.getState().status.state === "readonly");
  const [loaded, setLoaded] = useState<{ ids: string; rows: readonly RequestState[] }>();
  /** Der Stand ließ sich nicht holen: Was dasteht, kann überholt sein und nimmt keine Antwort an. */
  const [unread, setUnread] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refused, setRefused] = useState(false);
  const wanted = ids.join(" ");
  const read = async () => ({ ids: wanted, rows: await client.agents<RequestState[]>({ op: "requests", ids: wanted.split(" ") }) });
  const found = useMemo(() => loaded?.rows.filter((r) => ids.includes(r.id)), [loaded, wanted]);
  useEffect(() => {
    // Während einer Sammelantwort ändert sich mit jeder einzelnen der Stand; gelesen wird danach einmal.
    if (busy) return;
    let current = true;
    void read().then((next) => { if (current) { setLoaded(next); setUnread(false); } }, () => { if (current) setUnread(true); });
    return () => { current = false; };
  }, [client, wanted, agents, busy, refresh]);
  /** Nach einer Sammelantwort bleibt alles gesperrt, bis der neue Stand da ist. */
  const reload = () => read().then((next) => { setLoaded(next); setUnread(false); }, () => setUnread(true)).then(() => setBusy(false));
  const settled = useSettled((found ?? []).flatMap((r) => (r.review ? r.id + r.review.revision : [])).join("\n"));
  // Nur beim Erscheinen, nicht beim Aufklappen: sonst spränge die Liste unter der Maus weg.
  const shown = !!found?.length;
  useLayoutEffect(() => { if (shown) onShown?.(); }, [shown, live]);
  const problem = unread && !live ? <BasedInlineStatus message="Couldn’t load the requests from this answer." action={<BasedButton variant="ghost" label="Try again" onClick={() => setRefresh((n) => n + 1)} />} /> : null;
  if (!found?.length) return problem;

  const { pages, single, answered } = requestGroups(found);
  if (live) {
    const n = pages.length + single.length;
    return n ? <p className="t-desc chat-requests-wait">{n === 1 ? "1 request needs" : `${n} requests need`} your OK. You can decide as soon as Based has finished.</p> : null;
  }
  const hold = !settled || unread || loaded?.ids !== wanted;
  const answer = (r: Asked, ok: boolean) => client.agents({ op: "reviewRequest", id: r.id, revision: r.revision, ok });
  return <section className="chat-requests" aria-label="Requests from agents" data-testid="chat-requests">
    {problem}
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
      {pages.length ? <TrashRequests client={client} rows={pages} answer={answer} busy={busy} hold={hold} onStart={() => setBusy(true)} onDone={reload} /> : null}
      <BasedShowMore items={single} limit={3} noun="requests">{(shown) => shown.map((r) =>
        <ApprovalRequest key={r.id} testID="chat-request" tool={r.tool} input={r.input} always={false} hold={hold || busy}
          text={r.tool === "trash_page" && askedPage(r.input) ? approvalSentence(r.app, r.tool, r.input, askedPage(r.input)) : `${r.app} asks: ${r.question}`}
          note={r.tool === "trash_page" ? r.page && (r.page.state !== "open" || r.page.rows !== undefined || askedPages(trashedPage(r.input) ?? "", [])[0]!.path === undefined) ? <p className="t-desc">{placeOf(r.page)}</p> : null
            : <><p className="t-desc">{r.effect}</p>{r.preview ? <ChangePreview text={r.preview} /> : null}</>}
          onAnswer={(c) => { setRefused(false); return answer(r, c !== "deny").catch((e: unknown) => { setRefused(true); throw e; }).finally(() => setRefresh((n) => n + 1)); }} />)}</BasedShowMore>
      {refused ? <p className="t-desc" role="alert">That request changed or could not be answered. Check it again before you decide.</p> : null}
    </>}
  </section>;
}

const SHOWN = 6;
/** Mehrere Seiten für den Papierkorb: eine Liste mit Haken statt vieler gleicher Freigaben. Was keinen Haken hat, bleibt offen. */
function TrashRequests({ client, rows, answer, busy, hold, onStart, onDone }: {
  client: StoreClient; rows: readonly Asked[]; answer: (r: Asked, ok: boolean) => Promise<unknown>; busy: boolean; hold: boolean; onStart: () => void; onDone: () => Promise<unknown>;
}) {
  useSyncExternalStore(client.subscribe, () => client.getState().outline);
  const [was, setTicks] = useState(NO_TICKS);
  const ticks = nextTicks(was, rows);
  if (ticks !== was) setTicks(ticks);
  // Beantworten lässt sich nur, was dasteht: Solange Seiten verdeckt sind, gibt es nur „Show all“.
  const [open, setOpen] = useState(false);
  const hidden = !open && rows.length > SHOWN;
  const [progress, setProgress] = useState<{ ok: boolean; at: number; of: number }>();
  const [missed, setMissed] = useState(0);
  const locked = useRef(false);
  const chosen = rows.filter((r) => ticks.on.has(r.id));
  const all = chosen.length === rows.length;

  const decide = async (ok: boolean) => {
    if (locked.current || hold || hidden || !chosen.length) return;
    locked.current = true;
    onStart();
    setTicks({ ...ticks, touched: true });
    let failed = 0;
    // Nacheinander: jede Antwort prüft ihre eigene Fassung, und eine geänderte Rückfrage hält die übrigen nicht auf.
    for (const [i, r] of chosen.entries()) {
      setProgress({ ok, at: i + 1, of: chosen.length });
      await answer(r, ok).catch(() => { failed++; });
    }
    await onDone();
    setMissed(failed);
    setProgress(undefined);
    locked.current = false;
  };
  const toggle = (id: string, on: boolean) => setTicks((t) => { const next = new Set(t.on); if (on) next.add(id); else next.delete(id); return { ...t, on: next, touched: true }; });
  const amount = (word: string) => (all ? `${word} all ${rows.length}` : `${word} ${chosen.length}`);

  return <div className="chat-requests-pages" role="group" aria-label="Approval needed" data-testid="chat-requests-pages">
    <div className="chat-requests-head">
      <StatusCircle state="needs" size={16} />
      <div>
        <h3 className="t-label">Move {rows.length} pages to the Trash?</h3>
        <p className="t-desc">Asked by {[...new Set(rows.map((r) => r.app))].join(", ")}. Nothing has moved yet. You can restore pages from the Trash.</p>
      </div>
    </div>
    <ul className="chat-requests-list">{(hidden ? rows.slice(0, SHOWN) : rows).map((r) => {
      const id = trashedPage(r.input)!;
      const title = r.page?.title || "Untitled";
      return <li key={r.id}>
        <BasedCheck label={title} checked={ticks.on.has(r.id)} disabled={busy} onChange={(on) => toggle(r.id, on)}
          description={placeOf(r.page, askedPages(id, [title])[0]!.inside)} />
        <BasedIconButton label={`Open ${title}`} icon={<Icon name="forward" size={16} />} onClick={() => { window.location.hash = `page-${id}`; }} />
      </li>;
    })}</ul>
    {missed ? <p className="t-desc" role="alert">{missed === 1 ? "1 request" : `${missed} requests`} changed or could not be answered. Check what is still open here.</p> : null}
    <div className="chat-requests-actions">
      <span className="t-desc" role="status">{progress ? `${progress.ok ? "Allowing" : "Denying"} ${progress.at} of ${progress.of}…` : all ? "" : `${rows.length - chosen.length} left open`}</span>
      {hidden ? <BasedButton label={`Show all ${rows.length} to decide`} onClick={() => setOpen(true)} /> : <>
      <BasedButton label={amount("Deny")} disabled={busy || hold || !chosen.length} onClick={() => void decide(false)} />
      <BasedButton variant="primary" label={amount("Allow")} busy={busy && !!progress?.ok} disabled={busy || hold || !chosen.length} onClick={() => void decide(true)} />
      </>}
    </div>
  </div>;
}
