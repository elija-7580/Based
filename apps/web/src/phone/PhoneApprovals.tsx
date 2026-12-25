// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Freigaben am Telefon (Elijá, 24.12.2026: „sachen approven“): eine liegt offen da, die übrigen stehen darunter als
// Zeilen; ein Tipp öffnet sie an derselben Stelle. Lesen und entscheiden an einer Stelle, ohne Umweg über den Eingang. Zwei Arten von Freigaben:
//   Lauf eines Agenten   – `rt.agents.approve(runID, callID, ok)`
//   Anfrage einer AI-App – `reviewRequest` mit der gelesenen Fassung (`revision`); hat sie sich geändert, scheitert es.
import { useEffect, useMemo, useState } from "react";
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { approvalText, type HomeItem } from "@based/brain/home";
import { mailEnvelope, type MailEnvelope } from "@based/brain/mail";
import { BasedPhoneRow, BasedReviewCard } from "@based/ui/astryx";
import { StatusCircle } from "@based/ui";
import { ApprovalDetails } from "../home/ApprovalDetails.js";
import type { Review } from "../inbox/approval.js";
import { mailApi } from "../mail/store.js";
import { tasksRuntime, type TasksUiState } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { approvalSummary } from "./approvalSummary.js";

/** Offene Anfragen von AI-Apps mit der Fassung, über die entschieden wird. */
function useReviews(client: StoreClient, snap: AgentSnapshot, wanted: boolean) {
  const [reviews, setReviews] = useState<readonly Review[]>();
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void client.agents<Review[]>({ op: "pendingReviews" }).then((rows) => { if (live) { setReviews(rows); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, snap, wanted, round]);
  return { reviews, failed, reload: () => setRound((n) => n + 1) };
}

const MAIL_TOOLS = new Set(["mail_send", "mail_draft"]);

/**
 * Konto und Empfänger, mit denen die Mail wirklich hinausgeht: aus demselben Code, der sie sendet (`mailEnvelope`).
 * Nur aus den Angaben des Agenten gelesen fehlten die Cc einer Antwort an alle und das absendende Konto.
 */
function useEnvelope(tool: string | undefined, input: unknown): { needed: boolean; envelope?: MailEnvelope | undefined; failed: boolean } {
  const needed = !!tool && MAIL_TOOLS.has(tool);
  const asked = needed && input && typeof input === "object" ? JSON.stringify(input) : "";
  const [found, setFound] = useState<{ asked: string; envelope: MailEnvelope }>();
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!asked) return;
    let live = true, again: ReturnType<typeof setTimeout> | undefined;
    // Ohne Netz oder während die Mail noch lädt: von selbst wieder versuchen, Allow wartet so lange.
    const check = () => void mailApi().then((mail) => mail && mailEnvelope(mail, JSON.parse(asked))).catch(() => undefined).then((envelope) => {
      if (!live) return;
      if (envelope) { setFound({ asked, envelope }); return; }
      setFailed(asked);
      again = setTimeout(check, 5000);
    });
    check();
    return () => { live = false; clearTimeout(again); };
  }, [asked]);
  const envelope = asked && found?.asked === asked ? found.envelope : undefined;
  return { needed, envelope, failed: !!asked && !envelope && failed === asked };
}

const ROWS = 3;

/** Wer etwas will und was, für die Zeile einer wartenden Freigabe. */
function asks(it: HomeItem, runs: ReadonlyMap<string, AgentSnapshot["runs"][number]>, snap: AgentSnapshot): string {
  const run = runs.get(it.runID ?? "");
  const who = agentName(run, snap) ?? (run?.data.kind === "request" ? "An AI app" : "Based");
  if (it.needs?.kind !== "approval") return `${who} ${it.kind === "question" ? "has a question" : "stopped and needs you"}`;
  return `${who} ${approvalText(it.needs.tool, it.needs.args).replace(/^W/, "w")}`;
}

const agentName = (run: AgentSnapshot["runs"][number] | undefined, snap: AgentSnapshot) =>
  run?.data.agentID === MAIN_AGENT_ID ? "Main agent" : snap.agents?.find((a) => a.id === run?.data.agentID)?.name;

export function PhoneApprovals({ client, snap, items, approvals, writable, onOpen, onAll }: {
  client: StoreClient; snap: AgentSnapshot; items: readonly HomeItem[]; approvals: TasksUiState["approvals"]; writable: boolean; onOpen: (item: HomeItem) => void; onAll: () => void;
}) {
  const runs = useMemo(() => new Map(snap.runs.map((r) => [r.id, r])), [snap.runs]);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [receipt, setReceipt] = useState("");
  const open = items.filter((it) => !answered.has(it.key));
  const [chosen, setChosen] = useState<string>();
  const item = open.find((it) => it.key === chosen) ?? open[0];
  const others = open.filter((it) => it !== item);
  // Bleibt nur eine über „mehr“, steht sie selbst da.
  const shown = others.length > ROWS + 1 ? others.slice(0, ROWS) : others;
  const { reviews, failed, reload } = useReviews(client, snap, items.some((it) => it.kind === "approval" && runs.get(it.runID ?? "")?.data.kind === "request"));
  const review = item && reviews?.find((r) => r.id === item.runID);
  return <>
    <p className="sr-only" role="status">{receipt}</p>
    {item ? <Approval key={item.key + (review?.revision ?? "")} client={client} snap={snap} item={item} run={runs.get(item.runID ?? "")} approvals={approvals}
      review={review} failed={failed} reload={reload} writable={writable} onOpen={() => onOpen(item)}
      onAnswered={(allow) => { setReceipt(`${allow ? "Allowed" : "Denied"}: ${item.title}`); setAnswered((s) => new Set(s).add(item.key)); }} /> : null}
    {others.length ? <div className="phone-group phone-waiting" role="group" aria-label={`${others.length} more waiting`}>
      {shown.map((it) => <BasedPhoneRow key={it.key} testID="phone-approval-row" lead={<StatusCircle state="needs" size={24} />} title={it.title} detail={asks(it, runs, snap)} onClick={() => setChosen(it.key)} />)}
      {shown.length < others.length ? <BasedPhoneRow title={`${others.length - shown.length} more in Inbox`} onClick={onAll} /> : null}</div> : null}
  </>;
}

/** Dieselbe Karte für eine Anfrage im Eingang: dort hieß es bisher nur „Review in Inbox“. */
export function PhoneRequest({ client, snap, runID, writable, onOpen }: { client: StoreClient; snap: AgentSnapshot; runID: string; writable: boolean; onOpen: () => void }) {
  const run = snap.runs.find((r) => r.id === runID), ask = run?.data.approval;
  const { reviews, failed, reload } = useReviews(client, snap, true);
  if (!run || !ask || run.data.status !== "needsYou") return null;
  const review = reviews?.find((r) => r.id === runID);
  const item: HomeItem = { key: "request:" + runID, kind: "approval", group: "needs", title: run.data.title ?? run.name, atMs: 0, canDone: false, runID,
    needs: { kind: "approval", id: `approval:${runID}:${ask.callID}`, runID, callID: ask.callID, title: run.data.title ?? run.name, tool: ask.name, args: ask.arguments } };
  return <Approval key={review?.revision ?? ""} client={client} snap={snap} item={item} run={run} approvals={[]} review={review} failed={failed} reload={reload} writable={writable}
    onOpen={onOpen} onAnswered={() => undefined} />;
}

function parsed(json: string): unknown {
  try { return JSON.parse(json); } catch { return json; }
}

function Approval({ client, snap, item, run, approvals, review, failed, reload, writable, onOpen, onAnswered }: {
  client: StoreClient; snap: AgentSnapshot; item: HomeItem; run: AgentSnapshot["runs"][number] | undefined; approvals: TasksUiState["approvals"];
  review: Review | undefined; failed: boolean; reload: () => void; writable: boolean; onOpen: () => void; onAnswered: (allow: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const needs = item.needs?.kind === "approval" ? item.needs : undefined;
  const request = run?.data.kind === "request";
  // Bei einer Anfrage gilt, was in der gelesenen Fassung steht: genau darüber wird mit `revision` entschieden.
  const input = request ? review && parsed(review.details) : needs ? run?.data.approval?.callID === needs.callID && run.data.approval.name === needs.tool ? run.data.approval.arguments
    : approvals.find((a) => a.runID === needs.runID && a.callID === needs.callID && a.name === needs.tool)?.input ?? needs.args : undefined;
  const { needed, envelope, failed: unchecked } = useEnvelope(needs?.tool, input);
  const agent = agentName(run, snap);
  const who = agent ?? (review && review.app !== "An AI app" ? review.app : request ? "An AI app" : "Based");
  if (!needs) return <BasedReviewCard testID="phone-approval" who={who} action={item.kind === "question" ? "has a question" : "stopped and needs you"} title={item.title}
    open={{ label: item.kind === "question" ? "Answer" : "Review", onClick: onOpen }} />;
  const { fields, body } = approvalSummary(input, envelope);
  const answer = async (allow: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      if (request) {
        if (!review) throw new Error("This request changed. Read it again.");
        await client.agents<string>({ op: "reviewRequest", id: review.id, revision: review.revision, ok: allow });
      } else await tasksRuntime(client).agents.approve(needs.runID, needs.callID, allow);
      onAnswered(allow);
    } catch {
      setError("Could not confirm this. Read it again before you decide.");
      reload();
      setBusy(false);
    }
  };
  return <BasedReviewCard testID="phone-approval" who={who} action={approvalText(needs.tool, input).replace(/^W/, "w")} title={item.title}
    fields={fields} body={envelope ? body : review?.preview || body}
    details={input === undefined && !review ? undefined : <>
      {review ? <p>{review.effect}</p> : null}
      <ApprovalDetails input={envelope ? { from: envelope.from, to: envelope.to, ...(envelope.cc ? { cc: envelope.cc } : {}), subject: envelope.subject, text: envelope.text } : input} />
      {review?.preview && !envelope ? <p>{review.preview}</p> : null}
    </>}
    busy={busy || (request && !review)} checked={!needed || !!envelope}
    error={error ?? (request && failed ? "Could not load this request. Check your connection." : unchecked ? "Could not check who gets this mail. You can allow it once Based reaches your mail." : undefined)}
    onAnswer={writable ? (allow) => void answer(allow) : undefined} open={{ label: "Open", onClick: onOpen }} />;
}
