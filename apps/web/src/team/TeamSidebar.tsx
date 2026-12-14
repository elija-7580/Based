// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Bereichs Agents: die Reiter mit Zahlen. Steht im Bereich selbst und auf der Seite eines Laufs
// (12.12.2026), damit man vom Lauf aus mit einem Klick auf einen Reiter zurückkommt.
import type { AgentSnapshot } from "@based/brain";
import { BasedNavRow } from "@based/ui/astryx";
import { useCreateIntent } from "../shell/createIntent.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { useContext, useMemo } from "react";
import { Icon } from "../icons.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { agentRows, squadRows } from "./model.js";
import { TABS, type Tab } from "./tabs.js";

const TAB_ICON = { agents: "agent", squads: "teamspace", routines: "history", analytics: "database", plans: "graph", runtimes: "settings", runs: "board", memory: "bulb" } as const;

/** Offene Läufe (wie im Board): braucht dich, läuft, eingereiht; ohne Chat-Läufe und Aufträge aus Home. */
export function openRunCount(snap: AgentSnapshot): number {
  return snap.runs.filter((r) => r.data.kind !== "chat" && r.data.kind !== "request" && r.data.loopGuard !== true
    && (r.data.status === "needsYou" || r.data.status === "running" || r.data.status === "queued")).length;
}

export function TeamSidebar({ snap, now, current, onTab }: { snap: AgentSnapshot | undefined; now: number; current: Tab | undefined; onTab: (t: Tab) => void }) {
  // Same header control as N in team/keys.ts. Wait for the active tab and snapshot.
  const active = useContext(ActivePane) && !!snap;
  const create = () => {
    const panel = document.querySelector("main .panel[data-active], main .panel:not([data-pane])");
    panel?.querySelector<HTMLButtonElement>('[data-testid="team-screen"] > .column > header button:not(:disabled)')?.click();
  };
  useCreateIntent("agent", create, active && current === "agents");
  useCreateIntent("squad", create, active && current === "squads");
  useCreateIntent("routine", create, active && current === "routines");
  useCreateIntent("plan", create, active && current === "plans");
  const counts = useMemo<Partial<Record<Tab, number>>>(() => (snap ? {
    agents: agentRows(snap, now).length,
    squads: squadRows(snap).length,
    routines: snap.schedules.length,
    plans: snap.plans?.length ?? 0,
    runs: openRunCount(snap),
  } : {}), [snap, now]);
  return (
    <AreaSidebar label="Agents">
      <AreaSection label="Agents">
        {TABS.map((t) => (
          <BasedNavRow key={t.id} label={t.label} icon={<Icon name={TAB_ICON[t.id]} size={16} />} current={current === t.id} onClick={() => onTab(t.id)} testID={`team-tab-${t.id}`}
            {...(counts[t.id] !== undefined ? { count: counts[t.id]! } : {})} />
        ))}
      </AreaSection>
    </AreaSidebar>
  );
}
