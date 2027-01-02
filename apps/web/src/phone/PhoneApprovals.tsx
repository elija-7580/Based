// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Freigaben am Telefon (Elijá, 24.12.2026: „sachen approven“): eine liegt offen da, die übrigen stehen darunter als
// Zeilen; ein Tipp öffnet sie an derselben Stelle. Lesen und entscheiden an einer Stelle, ohne Umweg über den Eingang. Zwei Arten von Freigaben:
//   Lauf eines Agenten   – `rt.agents.approve(runID, callID, ok)`
//   Anfrage einer AI-App – `reviewRequest` mit der gelesenen Fassung (`revision`); hat sie sich geändert, scheitert es.
import { useEffect, useMemo, useState } from "react";
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { approvalText, deletesForever, type HomeItem } from "@based/brain/home";
import { BasedApproval, BasedApprovalText, BasedPhoneRow, BasedReviewCard } from "@based/ui/astryx";
import { feel } from "@based/ui/native";
import { StatusCircle } from "@based/ui";
import { ShowBrowser } from "../chat/AgentBrowserPanel.js";
import { ApprovalDetails, askedPage, useApprovalDetails } from "../home/ApprovalDetails.js";
import { settleApproval } from "../home/settleApproval.js";
import { canAlwaysAllow } from "../home/projectPolicy.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import type { Review } from "../inbox/approval.js";
import { tasksRuntime, type TasksUiState } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { nativeRows, nativeScreens, useNativePart } from "../mobile/nativeScreens.js";
import { approvalSummary } from "./approvalSummary.js";

/** Offene Anfragen von AI-Apps mit der Fassung, über die entschieden wird. `wanted`: die, um die es gerade geht. */
function useReviews(client: StoreClient, snap: AgentSnapshot, wanted: string | undefined) {
  const [reviews, setReviews] = useState<readonly Review[]>();
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (wanted === undefined) return;
    let live = true, again: ReturnType<typeof setTimeout> | undefined;
    // Scheitert es, versucht es sich selbst wieder. So lange gilt auch die Fassung davor nicht als gelesen.
    void client.agents<Review[]>({ op: "pendingReviews" }).then((rows) => { 
      if (!live) return;
      setReviews(rows);
      setFailed(false);
      // Sie fehlt, obwohl sie noch wartet: Ohne neuen Versuch lüde die Karte, bis sich irgendwo etwas anderes ändert.
      if (!rows.some((r) => r.id === wanted)) again = setTimeout(() => setRound((n) => n + 1), 3000);
    }, () => {
      if (!live) return;
      setFailed(true);
      again = setTimeout(() => setRound((n) => n + 1), 5000);
    });
    return () => { live = false; clearTimeout(again); };
  }, [client, snap, wanted, round]);
  return { reviews, failed, reload: () => setRound((n) => n + 1) };
}

/** Entscheidungen, deren Antwort noch aussteht, je Karte und Fassung. Wer zwischendurch eine andere ansieht, entscheidet nicht zweimal. */
function useSettling() {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  return { has: (key: string) => keys.has(key), set: (key: string, on: boolean) => setKeys((now) => { const next = new Set(now); if (on) next.add(key); else next.delete(key); return next; }) };
}

const ROWS = 3;

/** Wer etwas will und was, für die Zeile einer wartenden Freigabe. */
function asks(it: HomeItem, runs: ReadonlyMap<string, AgentSnapshot["runs"][number]>, snap: AgentSnapshot): string {
  const run = runs.get(it.runID ?? "");
  const who = agentName(run, snap) ?? (run?.data.kind === "request" ? "An AI app" : "Based");
  return `${who} ${it.needs?.kind === "approval" ? wants(it.needs.tool, it.needs.args) : halted(it, run)}`;
}

const wants = (tool: string, args: unknown, page?: string) => approvalText(tool, args, page).replace(/^W/, "w");

/** Was ein Lauf will, der sich hier nicht entscheiden lässt: seine Frage, die liegen gebliebene Freigabe, sonst nur, dass er steht. */
const halted = (it: HomeItem, run: AgentSnapshot["runs"][number] | undefined) =>
  it.kind === "question" ? "has a question" : run?.data.approval ? wants(run.data.approval.name, run.data.approval.arguments) : "stopped and needs you";

const agentName = (run: AgentSnapshot["runs"][number] | undefined, snap: AgentSnapshot) =>
  run?.data.agentID === MAIN_AGENT_ID ? "Main agent" : snap.agents?.find((a) => a.id === run?.data.agentID)?.name;

export function PhoneApprovals({ client, snap, items, approvals, writable, onOpen, onAll }: {
  client: StoreClient; snap: AgentSnapshot; items: readonly HomeItem[]; approvals: TasksUiState["approvals"]; writable: boolean; onOpen: (item: HomeItem) => void; onAll: () => void;
}) {
  const runs = useMemo(() => new Map(snap.runs.map((r) => [r.id, r])), [snap.runs]);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [receipt, setReceipt] = useState("");
  const settling = useSettling();
  const open = items.filter((it) => !answered.has(it.key));
  const [chosen, setChosen] = useState<string>();
  const item = open.find((it) => it.key === chosen) ?? open[0];
  const others = open.filter((it) => it !== item);
  // Bleibt nur eine über „mehr“, steht sie selbst da.
  const shown = others.length > ROWS + 1 ? others.slice(0, ROWS) : others;
  const { reviews, failed, reload } = useReviews(client, snap, item?.kind === "approval" && runs.get(item.runID ?? "")?.data.kind === "request" ? item.runID : undefined);
  const review = item && reviews?.find((r) => r.id === item.runID);
  const native = nativeScreens(), rows = nativeRows();
  useNativePart("waiting", !native || !others.length ? undefined : { rows: [
    ...shown.map((it) => rows.row({ id: it.key, title: it.title, detail: asks(it, runs, snap), lead: { state: "needs" } }, () => setChosen(it.key))),
    ...(shown.length < others.length ? [rows.row({ id: "all", title: `${others.length - shown.length} more in Inbox` }, onAll)] : []),
  ] }, rows.on);
  return <>
    <p className="sr-only" role="status">{receipt}</p>
    {item ? <Approval part="approval" key={JSON.stringify([item.key, review?.revision, runs.get(item.runID ?? "")?.data.approval])} client={client} snap={snap} item={item} run={runs.get(item.runID ?? "")} approvals={approvals}
      review={review} failed={failed} reload={reload} writable={writable} settling={settling} onOpen={() => onOpen(item)}
      onAnswered={(allow) => { setReceipt(`${allow ? "Allowed" : "Denied"}: ${item.title}`); setAnswered((s) => new Set(s).add(item.key)); }} /> : null}
    {others.length && !native ? <div className="phone-group phone-waiting" role="group" aria-label={`${others.length} more waiting`}>
      {shown.map((it) => <BasedPhoneRow key={it.key} testID="phone-approval-row" lead={<StatusCircle state="needs" size={24} />} title={it.title} detail={asks(it, runs, snap)} onClick={() => setChosen(it.key)} />)}
      {shown.length < others.length ? <BasedPhoneRow title={`${others.length - shown.length} more in Inbox`} onClick={onAll} /> : null}</div> : null}
  </>;
}

/** Dieselbe Karte für eine Anfrage im Eingang: dort hieß es bisher nur „Review in Inbox“. */
export function PhoneRequest({ client, snap, runID, writable, onOpen, onClose, approvals = [], desk = false }: {
  client: StoreClient; snap: AgentSnapshot; runID: string; writable: boolean; onOpen: () => void;
  /** Nur in SwiftUI: das Blatt schließt. */ onClose?: () => void; approvals?: TasksUiState["approvals"];
  /** Am Rechner: eine Zeile wie die übrigen, mit den Angaben darunter und den Knöpfen am Zeilenende. */ desk?: boolean;
}) {
  const run = snap.runs.find((r) => r.id === runID), waits = approvals.find((a) => a.runID === runID);
  const ask = run?.data.approval ?? (waits && { callID: waits.callID, name: waits.name, arguments: waits.input });
  const settling = useSettling();
  const { reviews, failed, reload } = useReviews(client, snap, run?.data.kind === "request" ? runID : undefined);
  if (!run || !ask || run.data.status !== "needsYou") return null;
  const review = reviews?.find((r) => r.id === runID);
  const item: HomeItem = { key: "request:" + runID, kind: "approval", group: "needs", title: run.data.title ?? run.name, atMs: 0, canDone: false, runID,
    needs: { kind: "approval", id: `approval:${runID}:${ask.callID}`, runID, callID: ask.callID, title: run.data.title ?? run.name, tool: ask.name, args: ask.arguments } };
  return <Approval part="request" key={JSON.stringify([ask, review?.revision])} client={client} snap={snap} item={item} run={run} approvals={approvals} review={review} failed={failed} reload={reload} writable={writable}
    settling={settling} onOpen={onOpen} onAnswered={() => onClose?.()} onClose={onClose} desk={desk} />;
}

function parsed(json: string): unknown {
  try { return JSON.parse(json); } catch { return json; }
}

interface ApprovalProps {
  client: StoreClient; snap: AgentSnapshot; item: HomeItem; run: AgentSnapshot["runs"][number] | undefined; approvals: TasksUiState["approvals"];
  review: Review | undefined; failed: boolean; reload: () => void; writable: boolean; onOpen: () => void; onAnswered: (allow: boolean) => void; settling: ReturnType<typeof useSettling>;
  /** Wo SwiftUI sie zeichnet: als Karte auf Home oder als Blatt im Eingang. */
  part: "approval" | "request"; onClose?: (() => void) | undefined; desk?: boolean;
}

function Approval({ client, snap, item, run, approvals, review, failed, reload, writable, onOpen, onAnswered, settling, part, onClose, desk }: ApprovalProps) {
  const [error, setError] = useState<string>();
  const needs = item.needs?.kind === "approval" ? item.needs : undefined;
  const request = run?.data.kind === "request";
  const expected = run?.data.approval ?? approvals.find(a => a.runID === needs?.runID && a.callID === needs.callID)?.expected;
  const decision = JSON.stringify([item.key, needs?.callID, review?.revision, expected?.scope?.id, expected?.server]), busy = settling.has(decision), setBusy = (on: boolean) => settling.set(decision, on);
  // Bei einer Anfrage gilt, was in der gelesenen Fassung steht: genau darüber wird mit `revision` entschieden.
  const input = request ? review && parsed(review.details) : needs ? run?.data.approval?.callID === needs.callID && run.data.approval.name === needs.tool ? run.data.approval.arguments
    : approvals.find((a) => a.runID === needs.runID && a.callID === needs.callID && a.name === needs.tool)?.input ?? needs.args : undefined;
  const { needed, envelope, failed: unasked } = useMailEnvelope(needs?.tool, input);
  const shownInput = envelope ? { from: envelope.from, to: envelope.to, ...(envelope.cc ? { cc: envelope.cc } : {}), subject: envelope.subject, text: envelope.text } : input;
  const native = nativeScreens();
  const all = useApprovalDetails(native ? shownInput : undefined);
  const unchecked = unasked && input !== undefined;
  const agent = agentName(run, snap);
  const who = agent ?? (review && review.app !== "An AI app" ? review.app : request ? "An AI app" : "Based");
  const { fields, body } = approvalSummary(input, envelope);
  const rules = snap.main.permissions.rules;
  const canRemember = !request && !!needs && writable && run?.data.approval?.callID === needs.callID && canAlwaysAllow(run, needs.tool, rules);
  /** Die Anfrage ließ sich nicht laden: Es dreht sich nichts, und entschieden wird erst wieder, wenn sie da ist. */
  const unread = request && failed;
  /** `true`: entschieden. Sonst bleibt die Freigabe stehen, und der Grund steht dabei. */
  const answer = async (allow: boolean, always = false): Promise<boolean> => {
    if (!needs || busy || unread) return false;
    setBusy(true);
    setError(undefined);
    try {
      if (request) {
        if (!review) throw new Error("This request changed. Read it again.");
        const status = await client.agents<string>({ op: "reviewRequest", id: review.id, revision: review.revision, ok: allow });
        // Nur, was die Antwort belegt, gilt als entschieden. Erlaubt und dann gescheitert ist kein „Allowed“.
        if (!(allow ? ["done", "queued", "running"] : ["cancelled"]).includes(status)) throw new Error("The request did not take this answer.");
      } else {
        await settleApproval(client, tasksRuntime(client).agents, { ...needs, args: input, expected }, always ? "always" : allow ? "allow" : "deny");
      }
      feel(allow ? "success" : "light");
      onAnswered(allow);
      return true;
    } catch {
      feel("error");
      setError("Could not confirm this. Read it again before you decide.");
      reload();
      setBusy(false);
      return false;
    }
  };
  const openLabel = needs ? "Open" : item.kind === "question" ? "Answer" : "Review";
  const card = {
    // Am Rechner nennt der Satz die Seite wie in den Zeilen darunter; am Telefon steht sie in den Angaben der Karte.
    who, action: needs ? wants(needs.tool, input, desk ? askedPage(input) : undefined) : halted(item, run), title: item.title,
    fields: needs ? fields : [], body: !needs ? undefined : envelope ? body : review?.preview || body,
    busy: busy || (request && !review && !failed), checked: !needed || !!envelope,
    error: error ?? (unread ? "Could not load this request. Check your connection." : unchecked ? MAIL_UNCHECKED : undefined),
  };
  const key = decision;
  useNativePart(part, !native ? undefined : {
    ...card, body: card.body ?? "", key, error: card.error ?? "", decide: !!needs && writable, note: review?.effect ?? "", ...(unread ? { hold: true as const } : {}),
    details: !needs ? [] : [
      ...(all.memories ? [{ label: all.memories.length === 1 ? "Memory" : "Memories", value: all.memories.join("\n") }] : []),
      ...all.rows.map((r) => ({ label: r.label.replace(/^./, (c) => c.toUpperCase()), value: r.values.join("\n") })),
      ...(review?.preview && !envelope ? [{ label: "Preview", value: review.preview }] : []),
    ],
    ...(canRemember ? { always: true as const } : {}), ...(deletesForever(needs?.tool) ? { forever: true as const } : {}), open: openLabel,
  }, {
    // Ob erlaubt werden darf, entscheidet diese Seite, nicht der Knopf in der Hülle. `read`: worüber man dort gelesen
    // hat. Ist hier inzwischen die nächste Freigabe dran, gilt der Tipp nicht ihr.
    answer: (read: string, allow: boolean, always: boolean) => { if (read === key && needs && writable && !card.busy && (!allow || card.checked)) void answer(allow, always && canRemember); },
    open: (read: string) => { if (read === key) onOpen(); }, close: (read?: string) => { if (!read || read === key) onClose?.(); },
  });
  if (native) return null;
  if (desk && needs) return <BasedApproval testID="home-approval-row" always={false} hold={card.busy || unread || !writable} checked={card.checked}
    text={<BasedApprovalText title={`${who} ${card.action}`} detail={item.title ? `For “${item.title}”` : undefined} wrap onOpen={onOpen} />}
    details={<>
      {fields.length ? <dl className="based-review-fields">{fields.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl> : null}
      {card.body ? <p className="based-review-body">{card.body}</p> : null}
      {card.error ? <p className="based-review-error" role="alert">{card.error}</p> : null}
    </>}
    onAnswer={async (choice) => { if (!(await answer(choice !== "deny"))) throw new Error("not answered"); }} />;
  if (!needs) return <BasedReviewCard testID="phone-approval" who={who} action={card.action} title={card.title} open={{ label: openLabel, onClick: onOpen }} />;
  return <BasedReviewCard testID="phone-approval" {...card} busy={card.busy || unread}
    details={input === undefined && !review ? undefined : <>
      {review ? <p>{review.effect}</p> : null}
      <ApprovalDetails input={shownInput} />
      <ShowBrowser tool={review?.tool ?? needs?.tool ?? ""} input={shownInput} name={who} />
      {review?.preview && !envelope ? <p>{review.preview}</p> : null}
    </>}
    onAnswer={writable ? (allow) => void answer(allow) : undefined} open={{ label: openLabel, onClick: onOpen }} />;
}
