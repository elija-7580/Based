// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Agenten mit der Maus ziehen (Elija 25.12.2026: „grafisch herumschieben“): im Editor eines Squads und auf der
// Squads-Seite. Ziele tragen `data-seat-drop` (lead | member | out), die Reihe eines Squads `data-seat` je Karte. Mit dem
// Finger bleibt Rollen Rollen; dort und per Tastatur tut das Menü jeder Karte dasselbe.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons.js";
import type { SeatTarget } from "./squadSeats.js";

export interface SeatDrop { squad: string | undefined; to: SeatTarget }
interface Held { id: string; name: string; from: string | undefined }

/** So weit muss sich der Zeiger bewegen, bis aus einem Klick ein Zug wird. */
const START = 5;
/** So nah am Rand rollt die Seite mit. */
const EDGE = 40;

const same = (a: SeatDrop | undefined, b: SeatDrop | undefined) => a?.squad === b?.squad && a?.to.at === b?.to.at
  && (a?.to.at === "member" ? a.to.index : -1) === (b?.to.at === "member" ? b.to.index : -1);

function dropAt(x: number, y: number): SeatDrop | undefined {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-seat-drop]");
  if (!el) return undefined;
  const squad = el.closest<HTMLElement>("[data-seat-squad]")?.dataset.seatSquad;
  const at = el.dataset.seatDrop as SeatTarget["at"];
  if (at !== "member") return { squad, to: { at } };
  const cards = [...el.querySelectorAll<HTMLElement>("[data-seat]")];
  const after = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return y < r.top || (y <= r.bottom && x < r.left + r.width / 2); });
  return { squad, to: { at, index: after < 0 ? cards.length : after } };
}

function scroller(el: Element | null): Element | undefined {
  for (let p = el; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return undefined;
}

export interface SeatDrag {
  held: Held | undefined;
  /** An die Karte: `from` ist ihr Squad (fehlt in der Liste der Agenten). */
  grab: (id: string, name: string, from?: string) => { onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void; "data-held"?: string; "data-grab"?: string };
  /** `data-drop` an der Karte oder Fläche, die gerade Ziel ist. */
  mark: (squad: string | undefined, at: SeatTarget["at"], index?: number, count?: number) => "inside" | "before" | "after" | undefined;
  ghost: ReactNode;
}

export function useSeatDrag(onDrop: (id: string, from: string | undefined, drop: SeatDrop) => void, disabled = false): SeatDrag {
  const [held, setHeld] = useState<Held>();
  const [over, setOver] = useState<SeatDrop>();
  const ghost = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | undefined>(undefined);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  useEffect(() => () => stop.current?.(), []);

  const begin = (e: ReactPointerEvent<HTMLElement>, item: Held) => {
    if (e.button !== 0 || e.pointerType === "touch" || stop.current) return;
    if ((e.target as Element).closest("button, a, input, textarea, pre, [data-squad-approval]")) return;
    const start = { x: e.clientX, y: e.clientY }, box = scroller(e.currentTarget);
    let at = start, active = false, last: SeatDrop | undefined, frame = 0;
    const place = () => { if (ghost.current) ghost.current.style.transform = `translate(${at.x}px, ${at.y}px)`; };
    const look = () => { const next = dropAt(at.x, at.y); if (!same(next, last)) { last = next; setOver(next); } };
    const roll = () => {
      const r = box?.getBoundingClientRect();
      if (r) {
        const by = at.y < r.top + EDGE ? -1 : at.y > r.bottom - EDGE ? 1 : 0;
        if (by) { box!.scrollTop += by * 8; look(); }
      }
      place();
      frame = requestAnimationFrame(roll);
    };
    const end = (commit: boolean) => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      document.documentElement.removeAttribute("data-seat-dragging");
      stop.current = undefined;
      setHeld(undefined);
      setOver(undefined);
      if (!active) return;
      // Der Klick, der zum Loslassen gehört, öffnet nicht noch die Karte darunter.
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (commit && last) drop.current(item.id, item.from, last);
    };
    const move = (m: PointerEvent) => {
      at = { x: m.clientX, y: m.clientY };
      if (!active) {
        if (Math.hypot(at.x - start.x, at.y - start.y) < START) return;
        active = true;
        getSelection()?.removeAllRanges();
        document.documentElement.setAttribute("data-seat-dragging", "");
        setHeld(item);
        frame = requestAnimationFrame(roll);
      }
      look();
    };
    const up = () => end(true);
    const cancel = () => end(false);
    // Esc bricht den Zug ab, nicht das Formular dahinter.
    const key = (k: KeyboardEvent) => { if (k.key === "Escape" && active) { k.preventDefault(); k.stopPropagation(); end(false); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = cancel;
  };

  return {
    held,
    grab: (id, name, from) => disabled ? {} : {
      onPointerDown: (e) => begin(e, { id, name, from }), "data-grab": "",
      ...(held?.id === id && held.from === from ? { "data-held": "" } : {}),
    },
    mark: (squad, at, index, count) => {
      if (!over || over.to.at !== at || over.squad !== squad) return undefined;
      if (over.to.at !== "member") return "inside";
      if (index === undefined) return count === 0 ? "inside" : undefined;
      return over.to.index === index ? "before" : over.to.index === count && index === count! - 1 ? "after" : undefined;
    },
    ghost: held ? createPortal(<div ref={ghost} className="seat-ghost" aria-hidden="true"><Icon name="agent" size={16} /><strong>{held.name}</strong></div>, document.body) : null,
  };
}
