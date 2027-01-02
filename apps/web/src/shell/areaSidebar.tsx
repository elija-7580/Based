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
// Ein Bereich hat zwei Plätze: `sub` sind seine Unterseiten (Tasks → Task list, Requests), die Kinder sind Sammlungen,
// durch die man blättert (Mail-Ordner, Kalender, Drive-Ordner).
// Elija 24.12.2026 („es verändert sich die ganze Sidebar … springt voll hin und her, das mag ich gar nicht“): Beides
// steht nicht mehr in der Hauptleiste, sondern in einer eigenen Spalte des Bereichs daneben (`AreaColumn`). Die
// Hauptleiste zeigt überall dieselben Bereiche und darunter den Seitenbaum. In der geteilten Ansicht gilt die Spalte
// der aktiven Hälfte.
import { createContext, useContext, useEffect, useInsertionEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Ist diese Fläche die aktive Hälfte (oder die einzige)? Setzt App.tsx um jede Fläche. */
export const ActivePane = createContext(true);
/** Der Tab, dessen Ansicht diese Fläche zeigt. Setzt App.tsx um jede Fläche. */
export const PaneTab = createContext<string | undefined>(undefined);

/**
 * Ab dieser Fensterbreite (1120 px bei üblicher Schrift) steht die Spalte des Bereichs neben der Leiste; darunter bliebe dem Inhalt zu wenig Platz,
 * und der Umschalter im Kopf übernimmt. Dieselbe Grenze steht in styles.css (`.area-column`).
 */
const AREA_COLUMN_QUERY = "(min-width: 70rem)";
/** Ohne `matchMedia` (Server, Unit-Tests) gilt das Fenster als breit genug. */
const columnQuery = (): MediaQueryList | null => (typeof window === "undefined" || typeof window.matchMedia !== "function" ? null : window.matchMedia(AREA_COLUMN_QUERY));
const roomForColumn = () => columnQuery()?.matches ?? true;

/** Hat das Fenster Platz für die Spalte des Bereichs? Sonst zeigt die Leiste „More“ (components/Sidebar.tsx). */
export function useAreaColumnRoom(): boolean {
  const [room, setRoom] = useState(roomForColumn);
  useEffect(() => {
    const mq = columnQuery();
    if (!mq) return;
    const read = () => setRoom(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);
  return room;
}

let slot: HTMLElement | null = null;
let familySlot: HTMLElement | null = null;
let family = 0;
let subSlot: HTMLElement | null = null;
let filled = 0;
let subs = 0;
let areaName = "";
let areaPlace = "";
let column: HTMLElement | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

const columnShown = () => filled > 0 || subs > 0 || family > 0;
/**
 * Zählt mit, solange `on` gilt, und zeigt oder versteckt die Spalte noch im selben Zug (vor den Layout-Effekten).
 * Käme das erst einen Zug später, stünde der neue Bereich zuerst in der falschen Breite, und der Browser rechnete ihn
 * mit allen Container-Abfragen ein zweites Mal (bis 80 ms in WebKit).
 */
function useColumnCount(on: boolean, count: (by: 1 | -1) => void) {
  useInsertionEffect(() => {
    if (!on) return;
    const add = (by: 1 | -1) => { count(by); if (column) column.hidden = !columnShown(); };
    add(1);
    return () => add(-1);
    // `count` ist je Aufrufer dieselbe Funktion auf Modulebene.
  }, [on, count]);
  useLayoutEffect(() => {
    if (!on) return;
    emit();
    return emit;
  }, [on]);
}
const countFilled = (by: 1 | -1) => { filled += by; };
const countSubs = (by: 1 | -1) => { subs += by; };
const countFamily = (by: 1 | -1) => { family += by; };

/** Für die Hülle: Ziel der Leisten und ob gerade ein Bereich eine eigene zeigt. */
export const areaSlot = {
  set(el: HTMLElement | null) { if (slot !== el) { slot = el; emit(); } },
  /** Platz der Unterseiten: unter dem offenen Bereich in der Leiste. */
  setSub(el: HTMLElement | null) { if (subSlot !== el) { subSlot = el; emit(); } },
  /** Platz der Familie des Bereichs (Tasks und Projects, Agents und Chat …), zwischen Unterseiten und Sammlungen. */
  setFamily(el: HTMLElement | null) { if (familySlot !== el) { familySlot = el; emit(); } },
  familyElement: () => familySlot,
  /** Name des offenen Bereichs: steht als Kopf über seiner Spalte. */
  setName(name: string) { if (areaName !== name) { areaName = name; emit(); } },
  name: () => areaName,
  /** Was im offenen Bereich gerade offen ist („Inbox“, „Requests“, „4 – 10 Jan 2027“): steht im Kopf der Fläche. */
  setPlace(place: string) { if (areaPlace !== place) { areaPlace = place; emit(); } },
  place: () => areaPlace,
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
  const filledNow = useAreaSidebarFilled();
  const collection = children !== undefined && children !== null && children !== false;
  useColumnCount(active && collection, countFilled);
  useColumnCount(active && !!sub, countSubs);
  if (!active) return null;
  return (
    <>
      {sub && subEl ? createPortal(<div className="area-sidebar area-sub" role="group" aria-label={label} data-testid={filledNow ? "area-sub" : "area-sidebar"}>{sub}</div>, subEl) : null}
      {collection && el ? createPortal(<div className="area-sidebar" role="navigation" aria-label={label} data-testid="area-sidebar">{children}</div>, el) : null}
    </>
  );
}

/**
 * Was zum offenen Bereich gehört (Elija 24.12.2026, „Sieben Bereiche“): Zeilen in der Spalte des Bereichs, von der
 * Leiste gefüllt (components/Sidebar.tsx kennt Namen, Zeichen und was es auf diesem Kanal gibt).
 */
export function AreaFamily({ label, children }: { label: string; children: ReactNode }) {
  const el = useSyncExternalStore(subscribe, areaSlot.familyElement, () => null);
  useColumnCount(true, countFamily);
  return el ? createPortal(<div className="area-sidebar area-family" role="group" aria-label={label} data-testid="area-family">{children}</div>, el) : null;
}

/** Die Leiste kennt den offenen Bereich und nennt ihn der Spalte (components/Sidebar.tsx). */
export function AreaName({ name }: { name: string }) {
  // Vor dem Zeichnen, damit kein Bild den vorigen Namen zeigt; geht der Bereich, geht sein Name mit
  useLayoutEffect(() => {
    areaSlot.setName(name);
    return () => { if (areaSlot.name() === name) areaSlot.setName(""); };
  }, [name]);
  return null;
}

/**
 * Der Ort, der im Bereich gerade offen ist. Nennt die Spalte schon den Bereich, steht dieser Ort im Kopf der Fläche
 * statt desselben Namens ein zweites Mal (Elija 01.01.2027). Ihn setzt, wer die gewählte Zeile kennt.
 */
export function AreaPlace({ name }: { name: string }) {
  const active = useContext(ActivePane);
  useLayoutEffect(() => {
    if (!active) return;
    areaSlot.setPlace(name);
    return () => { if (areaSlot.place() === name) areaSlot.setPlace(""); };
  }, [active, name]);
  return null;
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
  const [folded, setFolded] = useState(() => typeof document !== "undefined" && (!!document.documentElement.dataset.sidebar || !roomForColumn()));
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setFolded(!!root.dataset.sidebar || !roomForColumn());
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ["data-sidebar"] });
    const mq = columnQuery();
    mq?.addEventListener("change", read);
    return () => { mo.disconnect(); mq?.removeEventListener("change", read); };
  }, []);
  return active && !!slot && !folded;
}

/** Name des Bereichs, solange er als Kopf über der Spalte dieser Fläche steht. Dann nennt der Kopf der Fläche den Ort. */
export function useAreaHead(): string | undefined {
  const shown = useAreaSidebarShown();
  const name = useSyncExternalStore(subscribe, areaSlot.name, () => "");
  return shown && name ? name : undefined;
}

const setColumn = (el: HTMLElement | null) => { column = el; };

/**
 * Spalte des offenen Bereichs zwischen Hauptleiste und Fläche: oben seine Unterseiten, darunter seine Sammlungen.
 * Ohne beides ist sie nicht da. Ist die Hauptleiste eingeklappt (⌘\, schmales Fenster), blendet das Stylesheet sie
 * aus, und der Umschalter im Kopf des Bereichs übernimmt (`useAreaSidebarShown`).
 */
export function AreaColumn() {
  const shown = useSyncExternalStore(subscribe, columnShown, () => false);
  const name = useSyncExternalStore(subscribe, areaSlot.name, () => "");
  return (
    <aside ref={setColumn} className="area-column" aria-label={name || undefined} hidden={!shown} data-testid="area-column">
      {/* Auf einer Höhe mit den Fensterknöpfen und dem Kopf der Fläche; am Mac zieht man hier das Fenster (Elijá 26.12.2026). */}
      <div className="area-column-head" data-tauri-drag-region="" data-testid="area-column-head"><span className="area-column-name" title={name || undefined}>{name}</span></div>
      <div className="area-sub-slot" ref={areaSlot.setSub} />
      <div className="area-family-slot" ref={areaSlot.setFamily} />
      <div className="area-slot" ref={areaSlot.set} />
    </aside>
  );
}

/** Abschnitt mit Überschrift; `action` steht rechts in der Überschrift (z. B. ein Plus als BasedIconButton). */
export function AreaSection({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="area-section" aria-label={label}>
      <div className="area-section-head"><span className="area-section-label" title={label}>{label}</span>{action}</div>
      {children}
    </section>
  );
}
