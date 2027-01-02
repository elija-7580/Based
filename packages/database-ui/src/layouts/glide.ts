// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useContext, useEffect, useState } from "react";
import { motion } from "@based/design-tokens";
import { RowNoun } from "../context.js";

const ms = (name: string): number => Number.parseFloat(motion.find((t) => t.name === name)?.value ?? "0");

/** So lange bleibt `data-glide` stehen: die Bewegung (`--duration`) und ein Rest (`--duration-fast`) für den ersten Frame. */
export const GLIDE_HOLD_MS = ms("duration") + ms("duration-fast");

interface Seen<T> { order: T; gliding: boolean }

/**
 * `data-glide` für die Liste um virtuelle Aufgabenzeilen (#850): steht nur kurz da, nachdem sich die Reihenfolge
 * geändert hat. Das CSS lässt Zeilen, Gruppenköpfe und Karten dann an ihren neuen Platz gleiten. Beim Öffnen, Rollen und
 * Nachmessen steht es nicht da, dort springen die Zeilen wie überall sofort an ihren Platz.
 *
 * Das Attribut muss im selben Commit stehen wie die neuen Plätze: Der Virtualisierer misst neue Zeilen schon beim
 * Einhängen, ein Effekt käme zu spät. Deshalb wird der Zustand beim Rendern gesetzt. Nur Aufgabenlisten brauchen das,
 * andere Datenbanken rendern dafür nicht zusätzlich.
 */
export function useGlide<T>(order: T, same: (a: T, b: T) => boolean = Object.is): "" | undefined {
  const task = useContext(RowNoun)?.[0] === "task";
  // Als Wert in einem Objekt: `order` ist oft eine Funktion, die `useState` sonst aufriefe.
  const [seen, setSeen] = useState<Seen<T>>({ order, gliding: false });
  const moved = task && !same(seen.order, order);
  if (moved) setSeen({ order, gliding: true });
  useEffect(() => {
    if (!seen.gliding) return;
    const timer = setTimeout(() => setSeen((now) => (now === seen ? { ...now, gliding: false } : now)), GLIDE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [seen]);
  return moved || seen.gliding ? "" : undefined;
}

/** Dieselben Zeilen an denselben Stellen? Jede Abfrage liefert eine neue Liste, auch wenn sich nur ein Wert geändert hat. */
export function sameOrder(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  return a === b || a.length === b.length && a.every((row, i) => row.id === b[i]?.id);
}
