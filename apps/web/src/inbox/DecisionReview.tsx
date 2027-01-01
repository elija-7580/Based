// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AgentSnapshot } from "@based/brain";
import { approvalText, taskCard } from "@based/brain/home";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { ChangePreview } from "../components/ChangePreview.js";
import { MAIL_TOOLS } from "../home/useMailEnvelope.js";
import { AgentQuestion } from "../components/AgentText.js";
import { QuestionChoices, type AnswerContext } from "../components/QuestionChoices.js";
import { ApprovalRequest } from "../home/ApprovalRequest.js";
import { askedPage } from "../home/ApprovalDetails.js";
import { settleApproval } from "../home/settleApproval.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { pendingReviews } from "./approval.js";
import { decisionDeck, decisionPosition, type Decision } from "./decisionDeck.js";
import { targetLabel, targetRoute } from "./model.js";

interface Props {
  cards: Decision[];
  initial: string;
  client: StoreClient;
  snap: AgentSnapshot;
  writable: boolean;
  onClose: () => void;
  onNavigate: (route: Route) => void;
}

function cursorFor(cards: Decision[], index: number) {
  return { key: cards[index]?.row.key ?? "", version: cards[index]?.version, successors: [...cards.slice(index + 1), ...cards.slice(0, index)].map(c => c.row.key) };
}

const stillOpen = (snap: AgentSnapshot, card: Decision) =>
  decisionDeck(snap, card.scope).cards.some(c => c.version === card.version);

export function DecisionReview({ cards, initial, client, snap, writable, onClose, onNavigate }: Props) {
  const [cursor, setCursor] = useState(() => cursorFor(cards, decisionPosition(cards, { key: initial })));
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const open = cards.filter(c => !answered.has(c.version));
  const index = decisionPosition(open, cursor);
  const card = open[index];
  const press = useRef<{ version: string | undefined; button: Element | null } | undefined>(undefined);
  const move = (by: number) => setCursor(cursorFor(open, (index + by + open.length) % open.length));
  const skip = () => {
    if (!card || open.length < 2) return;
    const deferred = new Set(skipped).add(card.version);
    const next = [...open.slice(index + 1), ...open.slice(0, index)].find(c => !deferred.has(c.version));
    // Once every remaining card has been deferred, start a fresh pass. Never clear a notification.
    setSkipped(next ? deferred : new Set());
    setCursor(cursorFor(open, next ? open.indexOf(next) : (index + 1) % open.length));
  };
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const locked = useRef(false);
  const changed = card && card.row.key === cursor.key && card.version !== cursor.version;
  // Anchor the new selection after a parallel reply. A changed question must be read again.
  useEffect(() => {
    if (card && card.row.key !== cursor.key) setCursor(cursorFor(open, index));
  }, [card?.row.key, cursor.key]);

  const submit = async (send: () => Promise<void>) => {
    if (!card || locked.current || changed || uncertain) throw new Error("Review this decision again.");
    locked.current = true;
    setBusy(true);
    try {
      const live = client.getState();
      if (!writable || !live.ready || live.status.state === "readonly" || !live.agents || !stillOpen(live.agents, card)) throw new Error("Decision changed");
      await send();
      setAnswered(previous => new Set(previous).add(card.version));
    } catch (e) {
      // A lost response is not a rejection. Never repeat the write to find out.
      setUncertain(true);
      throw e;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const refresh = async () => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      if (await client.syncNow()) {
        await client.agentSnapshot();
        setUncertain(false);
      }
    } catch { /* Remain locked for answers until a successful status check. */ }
    finally { locked.current = false; setBusy(false); }
  };
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
        (e.target as Element).closest("input, textarea, select, [contenteditable=true], [role=menu]")) return;
    if (e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); return; }
    const by = e.key === "ArrowRight" || e.key === "j" ? 1 : e.key === "ArrowLeft" || e.key === "k" ? -1 : 0;
    if (!by || !card) return;
    e.preventDefault();
    if (!e.repeat && !busy && open.length > 1) move(by);
  };
  const route = targetRoute(card?.row.head.target);
  return <section onKeyDownCapture={keys} aria-label="Decision review"
    onPointerDownCapture={e => {
      press.current = { version: card?.version, button: (e.target as Element).closest("button") };
    }}
    onPointerCancelCapture={() => { press.current = { version: undefined, button: null }; }}
    onClickCapture={e => {
      // A touch can outlast the timer, even across a round trip back to the same question.
      // Keyboard and assistive activation have no pointer press.
      if (!e.detail) return;
      const start = press.current;
      press.current = undefined;
      if (start && (start.version !== card?.version || start.button !== (e.target as Element).closest("button"))) {
        e.preventDefault();
        e.stopPropagation();
      }
    }}>
    <BasedDialog open title="Needs you" width={560} testID="decision-review" busy={busy} onClose={onClose}
      actions={<>
        <BasedButton label="Back to list" variant="ghost" disabled={busy} onClick={onClose} />
        {open.length > 1 ? <>
          <BasedButton label="Previous" keys="←" disabled={busy} onClick={() => move(-1)} />
          <BasedButton label="Next" keys="→" disabled={busy} onClick={() => move(1)} />
          <BasedButton label="Skip" variant="ghost" disabled={busy} onClick={skip} />
        </> : null}
      </>}>
      {uncertain ? <section className="inbox-detail-actions">
        <p role="alert">Could not confirm the last answer. Check the latest status before deciding again.</p>
        <BasedButton label="Check status" disabled={busy} onClick={() => void refresh()} />
      </section> : null}
      {!card ? <p role="status">No more decisions in this list.</p> : <>
        <p role="status" className="t-meta">{index + 1} of {open.length} · {card.name}</p>
        {changed ? <section className="inbox-detail-actions">
          <p role="alert">This decision changed. Your previous choice was cleared.</p>
          <BasedButton label="Review update" disabled={busy} onClick={() => setCursor(cursorFor(open, index))} />
        </section> : null}
        <DecisionBody key={card.version} card={card} client={client} snap={snap} submit={submit}
          writable={writable && !changed && !uncertain} busy={busy} />
        {route ? <BasedButton label={targetLabel(card.row.head.target)} disabled={busy} variant="ghost" onClick={() => { onClose(); onNavigate(route); }} /> : null}
      </>}
    </BasedDialog>
  </section>;
}

/** All interactive state belongs to this exact version. Remounting also restarts the touch guard. */
function DecisionBody({ card, client, snap, writable, busy, submit }: Pick<Props, "client" | "snap" | "writable"> & {
  card: Decision; busy: boolean; submit: (send: () => Promise<void>) => Promise<void>;
}) {
  const { task, row: { head }, run } = card;
  const [answer, setAnswer] = useState<{ text: string; context: AnswerContext }>();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    // A changed request or pending sync can move the buttons when it clears.
    // Only count time during which this decision is actually available.
    if (!writable || busy) { setArmed(false); return; }
    const timer = setTimeout(() => setArmed(true), 500);
    return () => clearTimeout(timer);
  }, [writable, busy]);
  const details = head.kind === "taskQuestion" && task ? taskCard(task, snap.runs) : undefined;
  const question = details?.question;
  const request = run?.data.kind === "request" ? pendingReviews([run])[0] : undefined;
  const call = run?.data.status === "needsYou" && (run.data.kind !== "request" || request) ? run.data.approval : undefined;
  return <article className="inbox-detail inbox-request">
    <h2 className="t-heading">{details?.input || run?.data.title || head.subject || head.title}</h2>
    {question ? <AgentQuestion text={question.text} /> : !call && head.body ? <p className="inbox-detail-body">{head.body}</p> : null}
    {question?.clarification && task ? <>
      <p className="t-desc">The main agent will continue this request with your answer.</p>
      {writable ? answer ? <section className="inbox-detail-actions">
        <p className="inbox-detail-body">{answer.text}</p>
        <BasedButton label="Change answer" disabled={busy} onClick={() => setAnswer(undefined)} />
        <BasedButton label="Confirm answer" variant="primary" disabled={busy || !armed} onClick={() => {
          void submit(async () => {
            await tasksRuntime(client).runner.answer(task.id, answer.text, answer.context);
            // The runner can also return when another device already answered.
            if (stillOpen(await client.agentSnapshot(), card)) throw new Error("Waiting for confirmation");
          }).catch(() => undefined);
        }} />
      </section> : <QuestionChoices question={question} projects={snap.projects} disabled={busy}
        onAnswer={(text, context) => { if (context) setAnswer({ text, context }); }} /> : null}
    </> : call && run ? <>
      {request ? <>
        <p>{request.app} · {request.effect}</p>
        {!MAIL_TOOLS.has(call.name) ? <ChangePreview text={request.preview} /> : null}
      </> : <p className="t-desc">Allow this action once or deny it for this run.</p>}
      <ApprovalRequest tool={call.name} input={call.arguments} text={approvalText(call.name, call.arguments, askedPage(call.arguments))}
        always={false} hold={busy || !armed || !writable} onAnswer={choice => submit(async () => {
          if (choice === "always") throw new Error("Only a one-time approval is available.");
          if (!request) return settleApproval(client, tasksRuntime(client).agents, { runID: run.id, callID: call.callID, tool: call.name, args: call.arguments, expected: call }, choice);
          const ok = choice === "allow";
          const status = await client.agents<string>({ op: "reviewRequest", id: request.id, revision: request.revision, ok });
          if (!(ok ? ["done", "queued", "running"] : ["cancelled"]).includes(status)) throw new Error("Unconfirmed decision");
        })} />
    </> : <p className="t-desc">Open the original request to review the details and respond.</p>}
  </article>;
}
