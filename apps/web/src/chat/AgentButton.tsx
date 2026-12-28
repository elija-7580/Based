// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Hauptagent unten rechts, auf jeder Seite (Elijá, 28.12.2026: „da rechts unten kann man immer überall auf Agents
// zugreifen und der hat einfach den kompletten Kontext von dem, wo du grad hinschaust“). Ein Reiter am unteren Rand, der in
// Worten sagt, worum es geht: „Ask about this project“, „Main agent is working“, „Main agent needs you“. Kein rundes Zeichen
// mit Gesicht (Elijá: „nicht so kopiert von Notion“). Er öffnet das Gespräch neben dem, was offen ist (viewContext.ts).
import { useLayoutEffect, useSyncExternalStore } from "react";
import { isConversationTurn, isRunFinished } from "@based/brain";
import { StatusCircle } from "@based/ui";
import { BasedButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { askAbout } from "./askAbout.js";
import { subscribeViewContext, viewContextState } from "./viewContext.js";

export function AgentButton({ client, onOpen }: { client: StoreClient; onOpen: () => void }) {
  const { agents } = useSyncExternalStore(client.subscribe, client.getState);
  const { context } = useSyncExternalStore(subscribeViewContext, viewContextState);
  const turns = agents?.runs.filter((r) => isConversationTurn(r.data) && !isRunFinished(r.data.status)) ?? [];
  const state = turns.some((r) => r.data.status === "needsYou") ? "needs" : turns.length ? "running" : undefined;
  // Listen lassen am Ende Platz für ihn (chat.css): Die letzte Zeile lässt sich darüber hinaus rollen.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.agentButton = "";
    // Der Platz geht erst, wenn der Chat daneben steht: Änderte sich beides im selben Bild, meldete Safari eine Schleife
    // („ResizeObserver loop“), weil die Tabelle dann zugleich höher und schmaler wird.
    return () => { requestAnimationFrame(() => requestAnimationFrame(() => { if (!document.querySelector(".agent-tab")) delete root.dataset.agentButton; })); };
  }, []);
  return (
    <div className="agent-tab" data-state={state}>
      <BasedButton label={state === "needs" ? "Main agent needs you" : state ? "Main agent is working" : askAbout(context?.key).ask} variant="ghost" testID="agent-button"
        icon={state ? <StatusCircle state={state} size={16} /> : <Icon name="up" size={16} />} onClick={onOpen} />
    </div>
  );
}
