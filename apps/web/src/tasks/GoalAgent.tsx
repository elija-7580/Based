// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Steckplatz unter der ersten Aufgabe aus dem Einstieg (#1048): ein Agent kann sie mit den Beispielen der Seite
// erledigen, wenn jemand das ausdrücklich will. Bleibt klein, weil er unter jeder Aufgabe steht: was Agenten braucht,
// lädt erst mit eingeschalteter AI (GoalAgentBody.tsx; BSD-595: die Beta lädt keinen Agenten-Code).
// Wer AI ausgeschaltet hat, bekommt kein Angebot; wer nie gewählt hat, erfährt, was dafür fehlt.
import { BasedButton } from "@based/ui/astryx";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import { AI_OPTION, aiSetting, readStored } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import { sidePart } from "../shell/part.js";
import { routeToHash } from "../shell/router.js";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";
import { GOAL_AGENT_TITLE, type GoalOrder } from "../worker/firstGoalList.js";
import "./goalAgent.css";

const SETUP_TITLE = "Set up a model";
const SETUP_TEXT = "Optional. With a model set up, an agent can do this task too, using only the made up examples. The task works without it.";

const Body = sidePart("Agent", () => import("./GoalAgentBody.js").then((m) => m.GoalAgentBody), null);

let client: StoreClient | undefined;
/** In pageParts.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectGoalAgent(c: StoreClient): void { client = c; }

/** So lange nach einem Fehler, bis still noch einmal gefragt wird. */
const AGAIN_MS = 800;

/**
 * Was ein Agent zu dieser Aufgabe bekäme, `undefined` bei jeder anderen Aufgabe. Scheitert auch die zweite Frage, steht
 * nichts da: Die meisten Aufgaben haben diesen Schritt nicht, ein Fehler dazu wäre dort falsch.
 */
function useGoalOrder(c: StoreClient | undefined, rowID: string, wanted: boolean): GoalOrder | undefined {
  const [known, setKnown] = useState<{ rowID: string; order: GoalOrder | undefined }>();
  useEffect(() => {
    if (!c || !wanted) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (last: boolean): void => {
      c.command<GoalOrder | undefined>({ op: "goalOrder", id: rowID }).then(
        (order) => { if (alive) setKnown({ rowID, order }); },
        () => { if (alive && !last) timer = setTimeout(() => ask(true), AGAIN_MS); });
    };
    ask(false);
    return () => { alive = false; clearTimeout(timer); };
  }, [c, rowID, wanted]);
  return wanted && known?.rowID === rowID ? known.order : undefined;
}

export function GoalAgent({ rowID, readOnly, drawn }: RowActivityProps) {
  const c = client;
  const on = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const order = useGoalOrder(c, rowID, AI_OPTION && !isGuest() && !readOnly && (on || readStored() !== false));
  const readOrder = useCallback(async () => c?.command<GoalOrder | undefined>({ op: "goalOrder", id: rowID }), [c, rowID]);
  if (!c || !order) return null;
  return on
    ? <Body key={rowID} client={c} rowID={rowID} order={order} readOrder={readOrder} drawn={drawn} />
    : <SetupHint rowID={rowID} drawn={drawn} />;
}

/** AI ist hier noch nie eingeschaltet worden: sagen, was fehlt. Eingeschaltet wird nur in den Einstellungen. */
function SetupHint({ rowID, drawn }: Pick<RowActivityProps, "rowID" | "drawn">) {
  const setUp = (): void => { location.hash = routeToHash({ name: "settings", page: "agents" }); };
  const rows = nativeRows();
  useNativePart("run", drawn ? { page: rowID, row: rows.row({ id: "goal-agent", title: GOAL_AGENT_TITLE, detail: SETUP_TITLE, lead: symbolLead("agent") }, setUp) } : undefined, rows.on);
  if (drawn) return null;
  return (
    <section className="goal-agent" aria-label={GOAL_AGENT_TITLE} data-testid="goal-agent">
      <h2 className="t-section">{GOAL_AGENT_TITLE}</h2>
      <p className="t-desc">{SETUP_TEXT}</p>
      <span className="goal-agent-actions"><BasedButton label={SETUP_TITLE} variant="secondary" onClick={setUp} /></span>
    </section>
  );
}
