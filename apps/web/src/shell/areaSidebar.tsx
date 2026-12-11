// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Leiste je Bereich (Elija 11.12.2026: Aufbau wie Macro – jede Ansicht hat neben der Icon-Leiste ihre eigene
// Leiste). Ein Bereich schreibt seine Leiste dort hin, wo auch sein Zustand lebt, nämlich in seinen Screen:
//
//   <AreaSidebar label="Mail">
//     <AreaSection label="Folders">
//       <BasedNavRow label="Inbox" count={3} current onClick={…} />
//     </AreaSection>
//   </AreaSidebar>
//
// Der Inhalt erscheint in der Seitenleiste der Hülle (components/Sidebar.tsx) anstelle des Seitenbaums. Bereiche ohne
// <AreaSidebar> zeigen weiter den Seitenbaum. In der geteilten Ansicht gilt die Leiste der aktiven Hälfte.
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Ist diese Fläche die aktive Hälfte (oder die einzige)? Setzt App.tsx um jede Fläche. */
export const ActivePane = createContext(true);

let slot: HTMLElement | null = null;
let filled = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Für die Hülle: Ziel der Leisten und ob gerade ein Bereich eine eigene zeigt. */
export const areaSlot = {
  set(el: HTMLElement | null) { if (slot !== el) { slot = el; emit(); } },
  subscribe,
  filled: () => filled > 0,
  element: () => slot,
};

/** Zeigt die Hülle gerade die Leiste eines Bereichs (statt des Seitenbaums)? */
export const useAreaSidebarFilled = () => useSyncExternalStore(subscribe, areaSlot.filled, () => false);

export function AreaSidebar({ label, children }: { label: string; children: ReactNode }) {
  const active = useContext(ActivePane);
  const el = useSyncExternalStore(subscribe, areaSlot.element, () => null);
  useEffect(() => {
    if (!active) return;
    filled += 1;
    emit();
    return () => { filled -= 1; emit(); };
  }, [active]);
  if (!active || !el) return null;
  return createPortal(<div className="area-sidebar" role="navigation" aria-label={label} data-testid="area-sidebar">{children}</div>, el);
}

/** Abschnitt mit Überschrift; `action` steht rechts in der Überschrift (z. B. ein Plus als BasedIconButton). */
export function AreaSection({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="area-section" aria-label={label}>
      <div className="area-section-head"><span className="area-section-label">{label}</span>{action}</div>
      {children}
    </section>
  );
}
