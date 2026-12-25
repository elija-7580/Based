// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Werkzeuge am Ende einer Zeile (Tabelle, Liste). Sie sind unsichtbar, bis die Zeile unter dem Zeiger liegt oder den
// Fokus hat. Zwei Astryx-Knöpfe mit Tooltip sind aber je Zeile rund 20 Elemente samt Popover und Ankern, und beim Rollen
// kommen je Bild viele Zeilen neu (25.12.2026: gut ein Drittel der Elemente einer Zeile). Deshalb stehen in der
// Zeile einfache Knöpfe mit denselben Namen, demselben Aussehen und derselben Wirkung (Vorlesen, Tabulator, Klick). Die
// eigentlichen kommen erst, wenn der Zeiger auf den Werkzeugen selbst liegt (Tooltip) oder der Tabulator sie erreicht:
// Schon beim Betreten der Zeile zu tauschen kostete jedes Mal einen weiteren Style-Durchgang der ganzen Seite, auch wenn
// nur neue Zeilen unter dem ruhenden Zeiger erscheinen (Filter, Sortierung, Rollen).
import { useRef, useState, type FocusEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { BasedIconButton, BasedRestingTool } from "@based/ui/astryx";
import { Icon } from "../ui.js";

export interface RowToolButton { label: string; tooltip: string; icon: string; run: () => void }

export function RowTools({ tools }: { tools: readonly RowToolButton[] }) {
  const [live, setLive] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  if (live) return <span ref={ref} className="dbui-contents">{tools.map((t) => <BasedIconButton key={t.icon} size="sm" label={t.label} tooltip={t.tooltip} icon={<Icon name={t.icon} size={14} />} onClick={t.run} />)}</span>;
  // Sofort, damit Drücken und Loslassen denselben Knopf treffen. Beim Tippen mit dem Finger fällt das Betreten mit dem
  // Drücken zusammen, und ein Tooltip gibt es dort nicht: der einfache Knopf bleibt.
  const onPointerEnter = (e: PointerEvent) => { if (e.pointerType !== "touch") flushSync(() => setLive(true)); };
  // Der Fokus der Tastatur geht auf denselben Knopf der eigentlichen Werkzeuge über (der eines Klicks nicht, siehe oben).
  const onFocus = (e: FocusEvent<HTMLSpanElement>) => {
    if (!e.target.matches(":focus-visible")) return;
    const at = [...e.currentTarget.children].indexOf(e.target);
    flushSync(() => setLive(true));
    ref.current?.querySelectorAll<HTMLElement>("button")[at]?.focus({ preventScroll: true });
  };
  return (
    <span ref={ref} className="dbui-contents" onPointerEnter={onPointerEnter} onFocus={onFocus}>
      {tools.map((t) => <BasedRestingTool key={t.icon} className="dbui-tool-rest" label={t.label} tooltip={t.tooltip} icon={<Icon name={t.icon} size={14} />} onClick={t.run} />)}
    </span>
  );
}
