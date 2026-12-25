// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Werkzeuge am Ende einer Zeile (Tabelle, Liste). Sie sind unsichtbar, bis die Zeile unter dem Zeiger liegt oder den
// Fokus hat. Zwei Astryx-Knöpfe mit Tooltip sind aber je Zeile rund 20 Elemente samt Popover und Ankern, und beim Rollen
// kommen je Bild viele Zeilen neu (25.12.2026: gut ein Drittel der Elemente einer Zeile). Deshalb stehen in einer
// ruhenden Zeile einfache Knöpfe mit denselben Namen und derselben Wirkung (Vorlesen, Tabulator, Klick); die
// eigentlichen kommen mit dem Zeiger, dem Fokus oder der aktiven Zelle und bleiben dann.
import { useEffect, useRef, useState, type FocusEvent } from "react";
import { flushSync } from "react-dom";
import { BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../ui.js";

export interface RowToolButton { label: string; tooltip: string; icon: string; run: () => void }

const WAKE = "dbui:tools";
/** Werkzeuge dieser Zeile fertig machen (Tabelle: die Zeile unter dem Zeiger bestimmt sie selbst, auch beim Rollen). */
export const wakeRowTools = (row: HTMLElement) => { row.dispatchEvent(new Event(WAKE)); };

export function RowTools({ tools, active = false }: { tools: readonly RowToolButton[]; active?: boolean }) {
  const [woken, setWoken] = useState(active);
  const ref = useRef<HTMLSpanElement>(null);
  const live = woken || active;
  useEffect(() => { if (active) setWoken(true); }, [active]);
  useEffect(() => {
    const row = live ? null : ref.current?.closest<HTMLElement>("[data-row-id]");
    if (!row) return;
    const wake = () => setWoken(true);
    row.addEventListener("pointerenter", wake);
    row.addEventListener(WAKE, wake);
    return () => { row.removeEventListener("pointerenter", wake); row.removeEventListener(WAKE, wake); };
  }, [live]);
  if (live) return <span ref={ref} className="dbui-contents">{tools.map((t) => <BasedIconButton key={t.icon} size="sm" label={t.label} tooltip={t.tooltip} icon={<Icon name={t.icon} size={14} />} onClick={t.run} />)}</span>;
  // Der Fokus (Tabulator) geht auf denselben Knopf der eigentlichen Werkzeuge über.
  const onFocus = (e: FocusEvent<HTMLSpanElement>) => {
    const at = [...e.currentTarget.children].indexOf(e.target);
    flushSync(() => setWoken(true));
    ref.current?.querySelectorAll<HTMLElement>("button")[at]?.focus({ preventScroll: true });
  };
  return (
    <span ref={ref} className="dbui-contents" onFocus={onFocus}>
      {tools.map((t) => <button key={t.icon} type="button" className="dbui-tool-rest" aria-label={t.label} aria-description={t.tooltip} onClick={t.run}><Icon name={t.icon} size={14} /></button>)}
    </span>
  );
}
