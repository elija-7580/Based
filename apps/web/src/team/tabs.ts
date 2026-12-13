// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Reiter des Bereichs Agents in fester Reihenfolge; die Ziffer 1–8 wählt sie (keys.ts). Eigene Datei, damit die
// Ansichten der Reiter (PlansView, RunsBoard) die Tastenleiste kennen, ohne TeamScreen zu importieren.
export type Tab = "agents" | "squads" | "routines" | "analytics" | "plans" | "runtimes" | "runs" | "memory";
export const TABS: readonly { id: Tab; label: string }[] = [
  { id: "agents", label: "Agents" }, { id: "squads", label: "Squads" }, { id: "routines", label: "Routines" },
  { id: "analytics", label: "Analytics" }, { id: "plans", label: "Plans" }, { id: "runtimes", label: "Runtimes" }, { id: "runs", label: "Runs" },
  // Etappe 7: Gedächtnis je Agent
  { id: "memory", label: "Memory" },
];
/** Tastenleiste: Reiter per Ziffer („1–7“). */
export const TAB_KEYS = `1–${TABS.length}`;
