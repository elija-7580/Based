// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dieselben Tasten in jeder Liste der App (Home, Notifications, Mail, Tasks, Routinen …; Elija 11.12.2026:
// „tastaturbasiert“): j/k und ↓/↑ bewegen die Auswahl, Home/End springen, Enter öffnet, ⌥Enter öffnet daneben
// (geteilte Ansicht), e erledigt, x wählt aus (Mehrfachauswahl), Esc hebt auf. Die Tasten stehen im Register
// (keymap.ts, Stelle „list“). Der Bereich setzt den Hook an seine Liste und gibt `props` an deren Element:
//
//   const keys = useListKeys({ count: rows.length, onOpen: (i, beside) => …, onDone: (i) => … });
//   <div {...keys.props}> … rows.map((r, i) => <Row selected={i === keys.index} />) … </div>
//
// Die Liste trägt data-list-keys (Kurzanzeige beim Halten von ⌘) und data-arrow-nav="off" (die Pfeile gehören ihr).
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { asSplit } from "./newTabIntent.js";
import { ownsPlainKeys } from "./goKeys.js";

export type ListAction =
  | { kind: "move"; index: number }
  | { kind: "open"; beside: boolean }
  | { kind: "done" }
  | { kind: "toggle" }
  | { kind: "clear" };

export interface ListKey { key: string; altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; repeat?: boolean }

/** Rein: welche Aktion gehört zur Taste? `index` -1 = nichts gewählt. */
export function listKeyAction(e: ListKey, index: number, count: number): ListAction | undefined {
  if (e.metaKey || e.ctrlKey) return undefined;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  // Gehalten öffnete ⌥Enter eine Ansicht nach der anderen daneben (Astra, E15-027).
  if (k === "Enter") return index >= 0 && !e.repeat ? { kind: "open", beside: !!e.altKey } : undefined;
  if (e.altKey) return undefined;
  if (k === "Escape") return index >= 0 ? { kind: "clear" } : undefined;
  if (!count) return undefined;
  const to = (i: number): ListAction => ({ kind: "move", index: Math.max(0, Math.min(count - 1, i)) });
  if (k === "j" || k === "ArrowDown") return to(index + 1);
  if (k === "k" || k === "ArrowUp") return to(index < 0 ? 0 : index - 1);
  if (k === "Home") return to(0);
  if (k === "End") return to(count - 1);
  // Gehalten oder mit Shift ist es nicht „E“: ein langes E räumte sonst eine Zeile nach der anderen ab.
  if (index < 0 || e.repeat) return undefined;
  if (k === "e" && !e.shiftKey) return { kind: "done" };
  if (k === "x") return { kind: "toggle" };
  return undefined;
}

export interface ListKeysOptions {
  count: number;
  /** Enter; `beside`: mit ⌥ – was `onOpen` dann öffnet, landet in der geteilten Ansicht. */
  onOpen?: (index: number, beside: boolean) => void;
  /** e – erledigt, archiviert, abgehakt. */
  onDone?: (index: number) => void;
  /** x – Mehrfachauswahl umschalten. */
  onToggle?: (index: number) => void;
  /** Esc, wenn etwas gewählt war. */
  onClear?: () => void;
  /** Anfangs gewählte Zeile (Standard: keine). */
  initial?: number;
}

/** Was die Liste kann, für die Kurzanzeige beim Halten von ⌘ (keymap.ts, `listSupport`); „none“: nur blättern. */
export const listActions = (o: Pick<ListKeysOptions, "onOpen" | "onDone" | "onToggle">): string =>
  [o.onOpen && "open beside", o.onDone && "done", o.onToggle && "select"].filter(Boolean).join(" ") || "none";

export function useListKeys(opts: ListKeysOptions) {
  const [index, setIndex] = useState(opts.initial ?? -1);
  const ref = useRef(opts);
  ref.current = opts;
  // Die Liste ist kürzer geworden (erledigt, gefiltert): die Auswahl bleibt an derselben Stelle bzw. auf der letzten Zeile.
  useEffect(() => { setIndex((i) => (i >= opts.count ? opts.count - 1 : i)); }, [opts.count]);
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || (e.target !== e.currentTarget && ownsPlainKeys(e.target))) return;
    // Enter auf einem Knopf oder Link in der Liste gehört ihm, nicht der gewählten Zeile (Astra, E15-007).
    if (e.key === "Enter" && e.target !== e.currentTarget && (e.target as Element).closest("button, a[href], summary, [role=button], [role=link], [role=checkbox], input")) return;
    const o = ref.current;
    const a = listKeyAction(e, index, o.count);
    if (!a) return;
    if (a.kind === "open" && !o.onOpen) return;
    if (a.kind === "done" && !o.onDone) return;
    if (a.kind === "toggle" && !o.onToggle) return;
    e.preventDefault();
    e.stopPropagation();
    if (a.kind === "move") setIndex(a.index);
    else if (a.kind === "open") { if (a.beside) asSplit(() => o.onOpen!(index, true)); else o.onOpen!(index, false); }
    else if (a.kind === "done") o.onDone!(index);
    else if (a.kind === "toggle") o.onToggle!(index);
    else { setIndex(-1); o.onClear?.(); }
  }, [index]);
  return {
    index,
    setIndex,
    /** An das Element der Liste; es braucht den Fokus (tabIndex 0), damit die Tasten ankommen. */
    props: { tabIndex: 0, onKeyDown, "data-list-keys": listActions(opts), "data-arrow-nav": "off" } as const,
  };
}
