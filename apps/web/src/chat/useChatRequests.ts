// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen unter einer Antwort: laden, wählen, beantworten. Gezeichnet werden sie im Web (ChatRequests.tsx) und in
// der iPhone-App (mobile/NativeChatRequests.tsx); was gilt, steht nur hier.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CircleState } from "@based/ui";
import type { RequestState } from "../inbox/approval.js";
import type { StoreClient } from "../worker/client.js";
import { NO_TICKS, nextTicks, requestGroups, type Asked } from "./requests.js";

export const OUTCOME: Record<string, { state: CircleState; label: string }> = {
  done: { state: "done", label: "Allowed" }, queued: { state: "running", label: "Allowed, waiting for your Based server" },
  running: { state: "running", label: "Allowed, waiting for your Based server" }, cancelled: { state: "stopped", label: "Denied" },
  failed: { state: "failed", label: "Didn’t work" },
};
export const ANSWERED = { state: "stopped" as const, label: "Answered" };
export const REFUSED = "That request changed or could not be answered. Check it again before you decide.";
export const waitingLine = (n: number) => `${n === 1 ? "1 request needs" : `${n} requests need`} your OK. You can decide as soon as Based has finished.`;
export const readOnlyLine = (n: number) => `${n === 1 ? "1 request is" : `${n} requests are`} waiting for someone who can edit this workspace.`;
export const missedLine = (n: number) => `${n === 1 ? "1 request" : `${n} requests`} changed or could not be answered. Check what is still open here.`;
export const pagesHead = (rows: readonly Asked[]) => ({ title: `Move ${rows.length} pages to the Trash?`, text: `Asked by ${[...new Set(rows.map((r) => r.app))].join(", ")}. Nothing has moved yet. You can restore pages from the Trash.` });

/** So lange nimmt nichts eine Antwort an, nachdem sich die offenen Rückfragen geändert haben: Der zweite Klick eines Doppelklicks trifft sonst, was eben nachgerückt ist. */
const SETTLE = 1000;
function useSettled(what: string): boolean {
  const [settled, setSettled] = useState("");
  useEffect(() => { const t = setTimeout(() => setSettled(what), SETTLE); return () => clearTimeout(t); }, [what]);
  return settled === what;
}

export function useChatRequests(client: StoreClient, ids: readonly string[]) {
  const agents = useSyncExternalStore(client.subscribe, () => client.getState().agents);
  const readOnly = useSyncExternalStore(client.subscribe, () => client.getState().status.state === "readonly");
  const [found, setFound] = useState<readonly RequestState[]>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refused, setRefused] = useState(false);
  const wanted = ids.join(" ");
  useEffect(() => {
    // Während einer Sammelantwort ändert sich mit jeder einzelnen der Stand; gelesen wird danach einmal.
    if (busy) return;
    let current = true;
    void client.agents<RequestState[]>({ op: "requests", ids: wanted.split(" ") }).then((rows) => { if (current) setFound(rows); }, () => undefined);
    return () => { current = false; };
  }, [client, wanted, agents, busy, refresh]);
  const settled = useSettled((found ?? []).flatMap((r) => (r.review ? r.id + r.review.revision : [])).join("\n"));
  const answer = (r: Asked, ok: boolean) => client.agents({ op: "reviewRequest", id: r.id, revision: r.revision, ok });
  return {
    found: found ?? [], ...requestGroups(found ?? []), readOnly, busy, settled, refused, answer,
    /** Eine einzelne Rückfrage. Scheitert es, gilt sie weiter als offen und wird neu gelesen. */
    answerOne: (r: Asked, ok: boolean) => { setRefused(false); return answer(r, ok).catch((e: unknown) => { setRefused(true); throw e; }).finally(() => setRefresh((n) => n + 1)); },
    begin: () => setBusy(true),
    /** Nach einer Sammelantwort bleibt alles gesperrt, bis der neue Stand da ist. */
    finish: () => client.agents<RequestState[]>({ op: "requests", ids: wanted.split(" ") }).then(setFound, () => undefined).then(() => setBusy(false)),
  };
}
export type ChatRequestsState = ReturnType<typeof useChatRequests>;

const SHOWN = 6;
/** Mehrere Seiten für den Papierkorb: eine Liste mit Haken statt vieler gleicher Freigaben. Was keinen Haken hat, bleibt offen. */
export function useTrashChoice({ pages: rows, busy, settled, answer, begin, finish }: ChatRequestsState) {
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
  const amount = (word: string) => (all ? `${word} all ${rows.length}` : `${word} ${chosen.length}`);
  return {
    rows, shown: hidden ? rows.slice(0, SHOWN) : rows, hidden, ticked: ticks.on, chosen, missed, busy, allowing: busy && !!progress?.ok, off: busy || !settled || !chosen.length,
    status: progress ? `${progress.ok ? "Allowing" : "Denying"} ${progress.at} of ${progress.of}…` : all ? "" : `${rows.length - chosen.length} left open`,
    allow: amount("Allow"), deny: amount("Deny"), showAll: () => setOpen(true),
    toggle: (id: string, on: boolean) => setTicks((t) => { const next = new Set(t.on); if (on) next.add(id); else next.delete(id); return { ...t, on: next, touched: true }; }),
    decide: async (ok: boolean) => {
      if (locked.current || busy || !settled || hidden || !chosen.length) return;
      locked.current = true;
      begin();
      setTicks({ ...ticks, touched: true });
      let failed = 0;
      // Nacheinander: jede Antwort prüft ihre eigene Fassung, und eine geänderte Rückfrage hält die übrigen nicht auf.
      for (const [i, r] of chosen.entries()) {
        setProgress({ ok, at: i + 1, of: chosen.length });
        await answer(r, ok).catch(() => { failed++; });
      }
      await finish();
      setMissed(failed);
      setProgress(undefined);
      locked.current = false;
    },
  };
}
