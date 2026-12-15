// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abzeichen „Agent arbeitet“ auf Karten (Board) und Zeilen (Liste) des Aufgaben-Trackers. Die Ansichten kommen aus
// @based/database-ui und wissen nichts von Agenten; das Abzeichen hängt sich deshalb von außen an jedes Element mit
// `data-row-id` und wird per Portal gezeichnet. Klick öffnet den Lauf.
import type { AgentSnapshot } from "@based/brain";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { taskBadges, type TaskBadge } from "./taskBadges.js";

// Tabelle (15.12.2026): dort hängt das Abzeichen in der Namenszelle – vorher sah man in „All tasks“ nicht, dass ein
// Lauf gescheitert ist oder wartet. Die Zeile selbst ist ein Raster aus Zellen und nimmt kein weiteres Kind auf.
const HOSTS = ".dbui-card[data-row-id], .dbui-list-row[data-row-id], [data-row-id] > .dbui-cell.title";
const DOT: Record<TaskBadge["presence"], string> = { working: "dot agent", needsYou: "dot error-dot", queued: "dot team-dot-queued", idle: "dot", failed: "dot error-dot" };

/** Sammelt die Karten und Zeilen unter `root` und hält für jede einen Platz für das Abzeichen bereit. */
function useHosts(root: RefObject<HTMLElement | null>, rows: ReadonlySet<string>): Map<string, HTMLElement> {
  const [hosts, setHosts] = useState(new Map<string, HTMLElement>());
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let frame = 0;
    const scan = () => {
      frame = 0;
      const next = new Map<string, HTMLElement>();
      for (const item of el.querySelectorAll<HTMLElement>(HOSTS)) {
        const id = item.dataset.rowId ?? item.parentElement?.dataset.rowId ?? "";
        let slot = item.querySelector<HTMLElement>(":scope > .task-agent-slot");
        if (!rows.has(id)) { slot?.remove(); continue; }
        if (!slot) { slot = document.createElement("span"); slot.className = "task-agent-slot"; item.appendChild(slot); }
        next.set(id, slot);
      }
      setHosts((prev) => (prev.size === next.size && [...next].every(([k, v]) => prev.get(k) === v) ? prev : next));
    };
    scan();
    const mo = new MutationObserver((list) => {
      if (list.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n instanceof HTMLElement && n.classList.contains("task-agent-slot")))) return;
      if (!frame) frame = requestAnimationFrame(scan);
    });
    mo.observe(el, { childList: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(frame); };
  }, [root, rows]);
  return hosts;
}

export function AgentBadges({ root, snap, nowMs, onOpenRun }: { root: RefObject<HTMLElement | null>; snap: AgentSnapshot | undefined; nowMs: number; onOpenRun: (runID: string) => void }) {
  const badges = useMemo(() => taskBadges(snap, nowMs), [snap, nowMs]);
  const rows = useMemo(() => new Set(badges.keys()), [badges]);
  const hosts = useHosts(root, rows);
  return <>{[...hosts].map(([id, slot]) => {
    const b = badges.get(id);
    if (!b) return null;
    return createPortal(
      <a className="task-agent" data-presence={b.presence} data-testid="task-agent-badge" href={`#agent-${b.runID}`}
        aria-label={`${b.who}: ${b.text}. Open run`}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenRun(b.runID); }}
        onKeyDown={(e) => e.stopPropagation()}>
        <span className={DOT[b.presence]} aria-hidden="true" />
        <span className="task-agent-who">{b.who}</span>
        <span className="task-agent-text">{b.text}</span>
      </a>, slot, id);
  })}</>;
}
