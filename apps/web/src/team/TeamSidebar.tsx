// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Bereichs Agents: die Reiter mit Zahlen. Steht im Bereich selbst und auf der Seite eines Laufs
// (12.12.2026), damit man vom Lauf aus mit einem Klick auf einen Reiter zurückkommt.
import type { AgentSnapshot } from "@based/brain";
import { BasedNavRow, BasedTabs } from "@based/ui/astryx";
import { useMemo } from "react";
import { AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { agentRows, squadRows } from "./model.js";
import { TABS, type Tab } from "./tabs.js";

/** Offene Läufe (wie im Board): braucht dich, läuft, eingereiht; ohne Chat-Läufe und Aufträge aus Home. */
export function openRunCount(snap: AgentSnapshot): number {
  return snap.runs.filter((r) => r.data.kind !== "chat" && r.data.kind !== "request" && r.data.loopGuard !== true
    && (r.data.status === "needsYou" || r.data.status === "running" || r.data.status === "queued")).length;
}

export function TeamSidebar({ snap, now, current, onTab }: { snap: AgentSnapshot | undefined; now: number; current: Tab | undefined; onTab: (t: Tab) => void }) {
  const counts = useMemo<Partial<Record<Tab, number>>>(() => (snap ? {
    agents: agentRows(snap, now).length,
    squads: squadRows(snap).length,
    routines: snap.schedules.length,
    plans: snap.plans?.length ?? 0,
    runs: openRunCount(snap),
  } : {}), [snap, now]);
  // Ohne Spalte des Bereichs (schmales Fenster, Leiste eingeklappt) stehen die Reiter über dem Inhalt (elements.md, Punkt 12).
  const sideShown = useAreaSidebarShown();
  return (
    <>
      <AreaSidebar label="Agents" sub={TABS.map((t) => (
        <BasedNavRow key={t.id} label={t.label} current={current === t.id} onClick={() => onTab(t.id)} testID={`team-tab-${t.id}`}
          {...(counts[t.id] !== undefined ? { count: counts[t.id]! } : {})} />
      ))} />
      {sideShown ? null : (
        <span className="area-strip" data-testid="team-tabs">
          <BasedTabs label="Agents" tabs={TABS.map((t) => ({ id: t.id, label: t.label }))} value={current ?? ""} onChange={(id) => onTab(id as Tab)} />
        </span>
      )}
    </>
  );
}
