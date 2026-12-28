// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten und Squads als Zuständige in Personen-Feldern (Elija 11.12.2026): die Auswahl für Datenbank-Ansichten und die
// Namen zu den gespeicherten Werten (`agent:<id>`, `squad:<id>`, @based/core people.ts). Quelle ist der Stand der
// Agenten im Client; ohne AI gibt es keine Auswahl, vorhandene Werte behalten ihren Namen, sobald der Stand da ist.
import { useSnapshot } from "../shell/useSnapshot.js";
import { agentPerson, sameJSON, setPersonDirectory, squadPerson } from "@based/core";
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import type { Assignable } from "@based/database-ui";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useShell } from "../shell/shellState.js";
import { aiSetting } from "../shell/ai.js";
import type { ShellState, StoreClient } from "../worker/client.js";

/** Alle, denen man eine Aufgabe geben kann: der Hauptagent, eigene Agenten, Squads. */
export function assignables(snap: AgentSnapshot | undefined): Assignable[] {
  if (!snap) return [];
  return [
    { value: agentPerson(MAIN_AGENT_ID), name: "Main agent", kind: "agent" },
    ...(snap.agents ?? []).map((a) => ({ value: agentPerson(a.id), name: a.name || "Agent", kind: "agent" as const })),
    ...(snap.squads ?? []).map((s) => ({ value: squadPerson(s.id), name: s.name || "Squad", kind: "squad" as const })),
  ];
}

let current = "";

/** Namen anmelden; `true`, wenn sich etwas geändert hat (Ansichten zeichnen dann neu). */
export function publishAssignables(list: readonly Assignable[]): boolean {
  const key = JSON.stringify(list.map((a) => [a.value, a.name]));
  if (key === current) return false;
  current = key;
  const names = new Map(list.map((a) => [a.value, a.name]));
  setPersonDirectory(list.length ? (v) => names.get(v) : undefined);
  return true;
}

/**
 * Für eine Datenbank-Ansicht: `assignees` (Auswahl, nur mit AI) und `version` – wechselt, wenn Agenten dazukommen oder
 * anders heißen; als `key` der Ansicht gesetzt, zeigen die Zellen dann die neuen Namen. `enabled`: nur Aufgaben-Tracker
 * laden den Stand der Agenten und bieten sie an.
 */
export function useAssignees(client: StoreClient | undefined, enabled = true): { assignees: (() => readonly Assignable[]) | undefined; version: string } {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const missing = useSyncExternalStore(client ? client.subscribe : noSub, () => !client?.getState().agents);
  const ready = useSyncExternalStore(client ? client.subscribe : noSub, () => client?.getState().ready === true);
  useSnapshot(client, "agents", enabled && ai && ready && missing);
  // Der Ausführer der Läufe (tasks/runtime.ts) muss da sein, sonst wartet eine vergebene Aufgabe bis zum nächsten Besuch von Home.
  useEffect(() => {
    if (client && enabled && ai && ready) void import("./runtime.js").then((m) => { m.tasksRuntime(client); }, () => undefined);
  }, [client, enabled, ai, ready]);
  // Läufe ändern den Stand der Agenten ständig, die Namen fast nie: dieselbe Liste bleibt stehen.
  const list = useShell(client ?? NO_CLIENT, (s) => assignables(s.agents), sameJSON);
  // Beim Zeichnen anmelden (nicht im Effekt): die Zellen darunter lesen die Namen im selben Durchgang.
  publishAssignables(list);
  return useMemo(() => ({ assignees: enabled && ai && list.length ? () => list : undefined, version: JSON.stringify(list.map((a) => [a.value, a.name])) }), [enabled, ai, list]);
}

const noSub = () => () => undefined;
const NO_CLIENT: Pick<StoreClient, "subscribe" | "getState"> = { subscribe: noSub, getState: () => ({}) as ShellState };
