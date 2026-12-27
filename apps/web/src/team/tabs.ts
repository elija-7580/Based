// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Reiter des Bereichs Agents in fester Reihenfolge; die Ziffer 1–9 wählt sie (keys.ts). Eigene Datei, damit die
// Ansichten der Reiter (PlansView) die Tastenleiste kennen, ohne TeamScreen zu importieren.
export type Tab = "agents" | "squads" | "routines" | "analytics" | "plans" | "runtimes" | "runs" | "memory" | "skills";
export const TABS: readonly { id: Tab; label: string }[] = [
  { id: "agents", label: "Agents" }, { id: "squads", label: "Squads" }, { id: "routines", label: "Routines" },
  { id: "runs", label: "Runs" },
  // Elijá 26.12.2026: Skills sucht man bei den Agenten, nicht in den Einstellungen
  { id: "skills", label: "Skills" },
  // Etappe 7: Gedächtnis je Agent
  { id: "memory", label: "Memory" },
  { id: "plans", label: "Plans" }, { id: "analytics", label: "Analytics" }, { id: "runtimes", label: "Runtimes" },
];
/** Seltener gebraucht: in der Spalte des Bereichs hinter „More“ (shell/areaPlaces.tsx). */
export const MORE_TABS: readonly Tab[] = ["plans", "analytics", "runtimes"];
/** Tastenleiste: Reiter per Ziffer („1–9“, so viele es gibt). */
export const TAB_KEYS = `1–${TABS.length}`;
