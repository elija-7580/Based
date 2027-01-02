// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { motion } from "@based/design-tokens";
import { RowNoun } from "../context.js";

const token = (name: string): string => motion.find((t) => t.name === name)?.value ?? "";
const EASE = token("ease-out");
/** Eine Zeile gleitet an ihren neuen Platz. */
export const GLIDE: KeyframeAnimationOptions = { duration: Number.parseFloat(token("duration")), easing: EASE };
/** Eine Zeile, die vorher nicht da war, blendet an ihrem Platz ein. */
export const FADE: KeyframeAnimationOptions = { duration: Number.parseFloat(token("duration-fast")), easing: EASE };

/** Platz einer Zeile: wohin sie gehört und, solange sie gleitet, von wo. */
interface Place { top: number; from: number; glide?: Animation }
interface Seen<T> { order: T; places: ReadonlyMap<Element, Place> }

const still = (): boolean =>
  typeof Element.prototype.animate !== "function" || !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

/** Wo der Virtualisierer die Zeile hinstellt. Ohne solchen Platz (Tabellenkopf) gleitet das Element nicht. */
function topOf(el: HTMLElement): number | undefined {
  const top = /^translateY\((-?[\d.]+)px\)$/.exec(el.style.transform)?.[1];
  return top === undefined ? undefined : Number(top);
}

/** Wo die Zeile gerade zu sehen ist. Gerechnet, nicht gemessen: Im Element steht hier schon der neue Platz. */
function seenAt({ top, from, glide }: Place): number {
  const progress = glide?.effect?.getComputedTiming().progress;
  return progress == null ? top : from + (top - from) * progress;
}

/** Beide Bewegungen enden ohne zweites Bild am Platz im Element: Misst der Virtualisierer nach, gilt der neue Wert. */
function move(el: HTMLElement, top: number, was: Place | undefined): Place {
  if (!was) {
    el.animate([{ opacity: 0, offset: 0 }], FADE);
    return { top, from: top };
  }
  const from = seenAt(was);
  was.glide?.cancel();
  if (from === top) return { top, from };
  return { top, from, glide: el.animate([{ transform: `translateY(${from}px)`, offset: 0 }], GLIDE) };
}

/**
 * Aufgabenlisten (Issue 850): Ändert sich die Reihenfolge, gleiten Zeilen, Gruppenköpfe und Karten an ihren neuen Platz. Eine
 * zweite Änderung beginnt dort, wo sie gerade stehen. Beim Öffnen, Rollen und Nachmessen springen sie wie überall sofort
 * an ihren Platz, mit „Bewegung reduzieren“ immer.
 *
 * Kein CSS-Übergang: React hängt beim Umsortieren einen Teil der Zeilen neu ein. Für den Browser haben sie danach keinen
 * alten Platz mehr, der Übergang beginnt gar nicht erst. Eine Bewegung aus dem Skript bleibt am Element.
 *
 * `list` ist das Element, dessen direkte Kinder der Virtualisierer mit `translateY` hinstellt.
 */
export function useGlide<T>(list: RefObject<HTMLElement | null>, order: T, same: (a: T, b: T) => boolean = Object.is): void {
  const task = useContext(RowNoun)?.[0] === "task";
  const seen = useRef<Seen<T> | null>(null);
  useLayoutEffect(() => {
    if (!task) return;
    const old = seen.current;
    const moved = !!old && !same(old.order, order) && !still();
    const places = new Map<Element, Place>();
    for (const el of list.current?.children ?? []) {
      if (!(el instanceof HTMLElement)) continue;
      const top = topOf(el);
      if (top === undefined) continue;
      const was = old?.places.get(el);
      places.set(el, moved ? move(el, top, was) : { from: top, ...was, top });
    }
    seen.current = { order, places };
  });
}

/** Dieselben Zeilen an denselben Stellen? Jede Abfrage liefert eine neue Liste, auch wenn sich nur ein Wert geändert hat. */
export function sameOrder(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  return a === b || a.length === b.length && a.every((row, i) => row.id === b[i]?.id);
}
