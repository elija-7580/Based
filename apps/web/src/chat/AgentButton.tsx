// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Hauptagent unten rechts, auf jeder Seite (Elijá, 28.12.2026: „da rechts unten kann man immer überall auf Agents
// zugreifen und der hat einfach den kompletten Kontext von dem, wo du grad hinschaust“). Er öffnet das Gespräch neben dem,
// was offen ist; was das ist, steht dort über dem Feld (viewContext.ts) und geht mit der Nachricht mit.
import { useLayoutEffect, useSyncExternalStore } from "react";
import { isConversationTurn, isRunFinished } from "@based/brain";
import { StatusCircle } from "@based/ui";
import { BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";

export function AgentButton({ client, onOpen }: { client: StoreClient; onOpen: () => void }) {
  const { agents } = useSyncExternalStore(client.subscribe, client.getState);
  const turns = agents?.runs.filter((r) => isConversationTurn(r.data) && !isRunFinished(r.data.status)) ?? [];
  const state = turns.some((r) => r.data.status === "needsYou") ? "needs" : turns.length ? "running" : undefined;
  // Listen lassen am Ende Platz für ihn (chat.css): Die letzte Zeile lässt sich darüber hinaus rollen.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.agentButton = "";
    return () => { delete root.dataset.agentButton; };
  }, []);
  return (
    <div className="agent-button" data-state={state}>
      <BasedIconButton label={state === "needs" ? "Main agent, needs your OK" : state ? "Main agent, working" : "Main agent"} tooltip="Ask the main agent" variant="secondary" testID="agent-button"
        icon={<Icon name="mainAgent" size={20} />} onClick={onOpen} />
      {state ? <span className="agent-button-state" aria-hidden="true"><StatusCircle state={state} size={16} /></span> : null}
    </div>
  );
}
