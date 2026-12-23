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
// Seit 22.12.2026 (eine beschriftete Leiste) hat ein Bereich zwei Plätze: `sub` sind seine Unterseiten; sie stehen
// eingerückt direkt unter dem Bereich in der Leiste (Tasks → Task list, Requests). Die Kinder sind Sammlungen, durch die
// man blättert (Mail-Ordner, Kalender, Drive-Ordner); sie stehen darunter an der Stelle des Seitenbaums. Bereiche ohne
// Kinder zeigen dort weiter den Seitenbaum mit Favoriten. In der geteilten Ansicht gilt die Leiste der aktiven Hälfte.
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Ist diese Fläche die aktive Hälfte (oder die einzige)? Setzt App.tsx um jede Fläche. */
export const ActivePane = createContext(true);

let slot: HTMLElement | null = null;
let subSlot: HTMLElement | null = null;
let filled = 0;
let subs = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Für die Hülle: Ziel der Leisten und ob gerade ein Bereich eine eigene zeigt. */
export const areaSlot = {
  set(el: HTMLElement | null) { if (slot !== el) { slot = el; emit(); } },
  /** Platz der Unterseiten: unter dem offenen Bereich in der Leiste. */
  setSub(el: HTMLElement | null) { if (subSlot !== el) { subSlot = el; emit(); } },
  subscribe,
  filled: () => filled > 0,
  subFilled: () => subs > 0,
  element: () => slot,
  subElement: () => subSlot,
};

/** Zeigt die Hülle gerade die Leiste eines Bereichs (statt des Seitenbaums)? */
export const useAreaSidebarFilled = () => useSyncExternalStore(subscribe, areaSlot.filled, () => false);

/** Hat der offene Bereich Unterseiten in der Leiste? Dann trägt die gewählte Unterseite die Markierung, nicht er selbst. */
export const useAreaSubFilled = () => useSyncExternalStore(subscribe, areaSlot.subFilled, () => false);

export function AreaSidebar({ label, sub, children }: { label: string; sub?: ReactNode; children?: ReactNode }) {
  const active = useContext(ActivePane);
  const el = useSyncExternalStore(subscribe, areaSlot.element, () => null);
  const subEl = useSyncExternalStore(subscribe, areaSlot.subElement, () => null);
  const collection = children !== undefined && children !== null && children !== false;
  useEffect(() => {
    if (!active || !collection) return;
    filled += 1;
    emit();
    return () => { filled -= 1; emit(); };
  }, [active, collection]);
  const nested = !!sub;
  useEffect(() => {
    if (!active || !nested) return;
    subs += 1;
    emit();
    return () => { subs -= 1; emit(); };
  }, [active, nested]);
  if (!active) return null;
  return (
    <>
      {sub && subEl ? createPortal(<div className="area-sidebar area-sub" role="group" aria-label={label} data-testid={collection ? "area-sub" : "area-sidebar"}>{sub}</div>, subEl) : null}
      {collection && el ? createPortal(<div className="area-sidebar" role="navigation" aria-label={label} data-testid="area-sidebar">{children}</div>, el) : null}
    </>
  );
}

// Regel (13.12.2026, „die UI ist so weird aufgebaut“): Die Leiste des Bereichs zeigt die Orte (Listen, Ordner,
// Reiter). Steht sie da, wiederholt der Inhalt dieselben Ziele nicht noch einmal als Umschalter im Kopf – ist sie
// eingeklappt (⌘\, schmales Fenster), übernimmt der Umschalter im Kopf. Bereiche fragen das mit diesem Haken ab.
/**
 * Ist die Leiste des Bereichs gerade zu sehen? Nein, wenn sie mit ⌘\ ausgeblendet ist, im schmalen Fenster (die Hülle
 * schreibt beides als `data-sidebar` auf <html>, shell/sidebarSize.ts) oder in der nicht aktiven Hälfte.
 */
export function useAreaSidebarShown(): boolean {
  const active = useContext(ActivePane);
  const slot = useSyncExternalStore(areaSlot.subscribe, areaSlot.element, () => null);
  const [folded, setFolded] = useState(() => typeof document !== "undefined" && !!document.documentElement.dataset.sidebar);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setFolded(!!root.dataset.sidebar);
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ["data-sidebar"] });
    return () => mo.disconnect();
  }, []);
  return active && !!slot && !folded;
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
