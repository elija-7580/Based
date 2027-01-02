// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einen Agenten im Gespräch an einer Seite fragen (#790). Nur eine ausdrückliche Auswahl macht aus der nächsten
// Nachricht einen Auftrag, und nur aus dieser einen: Danach schreibt man wieder ganz normal. Der Server vergibt, prüft
// und beantwortet den Auftrag; hier stehen Auswahl, Stand und Abbruch.
import { mentionPlain } from "@based/core";
import { ShareAPIError, type NewPageOrder, type PageComment, type PageOrder, type PageOrders, type ShareAPI } from "@based/sync";
import { BasedButton, BasedMenu } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type AgentChoice = PageOrders["agents"][number];

/** Dieselbe Nachricht an denselben Agenten behält ihre Kennung: Ein zweiter Versuch nach einem Abbruch ergibt keinen zweiten Auftrag. */
export function orderFor(last: NewPageOrder | undefined, next: Omit<NewPageOrder, "id">): NewPageOrder {
  const same = last && last.agentID === next.agentID && last.body === next.body && last.threadID === next.threadID;
  return same ? last : { id: crypto.randomUUID(), ...next };
}

export interface PageAsk {
  feed: PageOrders | undefined;
  /** Wartet oder arbeitet hier gerade ein Agent? */
  working: boolean;
  agent: AgentChoice | undefined;
  choose: (agent: AgentChoice | undefined) => void;
  reload: () => Promise<void>;
  send: (agent: AgentChoice, body: string, threadID: string | undefined) => Promise<void>;
  cancel: (id: string) => Promise<void>;
}

export function usePageAsk(api: ShareAPI | undefined, pageID: string): PageAsk {
  const [feed, setFeed] = useState<PageOrders>();
  const [agent, choose] = useState<AgentChoice>();
  const asked = useRef(0);
  const last = useRef<NewPageOrder | undefined>(undefined);
  useEffect(() => () => { asked.current++; }, []);
  const reload = useCallback(async () => {
    if (!api) return;
    const id = ++asked.current;
    try {
      const next = await api.pageOrders(pageID);
      if (id === asked.current) setFeed(next);
    } catch (e) {
      // Älterer Server oder kein Zugang mehr: hier gibt es keine Aufträge. Ohne Netz bleibt der letzte Stand stehen;
      // die Kommentare daneben arbeiten auch offline weiter und melden ihren Fehler selbst.
      if (id === asked.current && e instanceof ShareAPIError && [401, 403, 404].includes(e.status)) setFeed(undefined);
    }
  }, [api, pageID]);
  const send = useCallback(async (to: AgentChoice, body: string, threadID: string | undefined) => {
    if (!api) throw new Error("Reconnect to the server to ask an agent.");
    const order = orderFor(last.current, { agentID: to.id, body, ...(threadID && { threadID }) });
    last.current = order;
    try {
      await api.addPageOrder(pageID, order);
      last.current = undefined;
      choose(undefined);
    } catch (e) {
      if (e instanceof ShareAPIError && e.status === 409) last.current = undefined;
      throw e;
    }
  }, [api, pageID]);
  const cancel = useCallback(async (id: string) => { await api?.cancelPageOrder(pageID, id); }, [api, pageID]);
  const working = feed?.orders.some((o) => o.status === "queued" || o.status === "running") ?? false;
  return useMemo(() => ({ feed, working, agent, choose, reload, send, cancel }), [feed, working, agent, reload, send, cancel]);
}

const STATE: Record<"queued" | "running" | "done", string> = { queued: "Waiting", running: "Working", done: "Answered" };

/** Was aus dem Auftrag wurde, in einer Zeile. Wer ihn erteilt hat, steht als Name über der Nachricht. */
export function orderLine(order: PageOrder): string {
  const state = order.status === "failed" || order.status === "cancelled" ? order.reason ?? "No answer" : STATE[order.status] ?? "Waiting";
  return `Asked ${order.agent} · ${state}`;
}

interface OrderStatusProps { order: PageOrder; busy: boolean; onStop: (id: string) => void }

/** Steht unter der Nachricht, die den Auftrag erteilt hat. */
export function OrderStatus({ order, busy, onStop }: OrderStatusProps) {
  return <div className="discussion-order" data-testid="page-order" data-status={order.status}>
    <span role="status" className="t-meta">{orderLine(order)}</span>
    {order.canCancel && <BasedButton variant="ghost" size="sm" label="Stop" ariaLabel={`Stop ${order.agent}`} disabled={busy} onClick={() => onStop(order.id)} />}
  </div>;
}

/** Über der Antwort eines Agenten: zu welcher Nachricht sie gehört, auch wenn mehrere gleichzeitig arbeiten. */
export function answerLine(answer: PageComment, comments: readonly PageComment[]): string {
  const message = comments.find((c) => c.id === answer.order?.messageID);
  if (!message) return "Agent · Answer to a deleted message";
  const words = mentionPlain(message.body).replace(/\s+/g, " ").trim();
  return `Agent · Answer to ${message.name}: “${words.length > 60 ? words.slice(0, 59).trimEnd() + "…" : words}”`;
}

interface AgentPickerProps { ask: PageAsk; busy: boolean; onChosen: () => void }

/** Auswahl unter dem Eingabefeld. Wer keinen Agenten beauftragen darf, sieht sie nicht. */
export function AgentPicker({ ask, busy, onChosen }: AgentPickerProps) {
  const { feed, agent, choose } = ask;
  const pick = (next: AgentChoice | undefined) => { choose(next); onChosen(); };
  if (agent) return <div className="discussion-order" data-testid="page-ask">
    <span className="t-label">Asking {agent.name}</span>
    <BasedButton variant="ghost" size="sm" label="Don’t ask" ariaLabel={`Don’t ask ${agent.name}`} disabled={busy} onClick={() => pick(undefined)} />
  </div>;
  if (!feed?.canOrder || !feed.agents.length) return null;
  return <BasedMenu label="Ask an agent" variant="ghost" items={feed.agents.map((a) => ({ label: a.name, ...(a.role && { description: a.role }), onSelect: () => pick(a) }))} />;
}
