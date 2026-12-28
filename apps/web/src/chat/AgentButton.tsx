// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Hauptagent unten rechts, auf jeder Seite (Elijá, 28.12.2026: „da rechts unten kann man immer überall auf Agents
// zugreifen und der hat einfach den kompletten Kontext von dem, wo du grad hinschaust“). Ein Reiter am unteren Rand, der in
// Worten sagt, worum es geht: „Ask about this project“, „Main agent is working“, „Main agent needs you“. Kein rundes Zeichen
// mit Gesicht (Elijá: „nicht so kopiert von Notion“). Er öffnet das Gespräch neben dem, was offen ist (viewContext.ts).
import { useLayoutEffect, useSyncExternalStore } from "react";
import { isConversationTurn, isRunFinished, TALK_KEY, type AgentSnapshot } from "@based/brain";
import { StatusCircle } from "@based/ui";
import { BasedButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { askAbout } from "./askAbout.js";
import { subscribeViewContext, viewContextState } from "./viewContext.js";

/** Ungelesenes, das der Hauptagent von selbst ins Gespräch geschrieben hat. */
export const unreadTalk = (agents: AgentSnapshot | undefined): string[] =>
  (agents?.notifications ?? []).filter((n) => n.data.key === TALK_KEY && n.data.state === "unseen").map((n) => n.id);

export function AgentButton({ client, onOpen }: { client: StoreClient; onOpen: () => void }) {
  const { agents } = useSyncExternalStore(client.subscribe, client.getState);
  const { context } = useSyncExternalStore(subscribeViewContext, viewContextState);
  const turns = agents?.runs.filter((r) => isConversationTurn(r.data) && !isRunFinished(r.data.status)) ?? [];
  const state = turns.some((r) => r.data.status === "needsYou") ? "needs" : turns.length ? "running" : unreadTalk(agents).length ? "new" : undefined;
  // Listen lassen am Ende Platz für ihn (chat.css): Die letzte Zeile lässt sich darüber hinaus rollen.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.agentButton = "";
    return () => { delete root.dataset.agentButton; };
  }, []);
  return (
    <div className="agent-tab" data-state={state}>
      <BasedButton label={state === "needs" ? "Main agent needs you" : state === "new" ? "Main agent wrote to you" : state ? "Main agent is working" : askAbout(context?.key).ask} variant="ghost" testID="agent-button"
        icon={state === "new" ? <span className="agent-tab-new" /> : state ? <StatusCircle state={state} size={16} /> : <Icon name="up" size={16} />} onClick={onOpen} />
    </div>
  );
}
