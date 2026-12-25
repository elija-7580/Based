// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tasten eines Bildschirms (22.12.2026, Lücken in Calls und People): `keys` am Knopf IST die Belegung. Steht an
// einem sichtbaren Knopf `keys="M"`, drückt M genau diesen Knopf – die Anzeige und das, was passiert, können nicht
// auseinanderlaufen, und ein gesperrter oder fehlender Knopf hat auch keine Taste. Was keinen eigenen Knopf hat
// (Reiter, Einträge im Menü „More“), kommt über `extra` dazu. Nichts davon greift, solange getippt wird, ein Dialog
// oder Menü offen ist oder die Hülle auf die zweite Taste einer Folge wartet (g …, s …).
import { useContext, useEffect, useRef, type RefObject } from "react";
import { overlayOpen } from "./areaKeys.js";
import { ActivePane } from "./areaSidebar.js";
import { ownsPlainKeys } from "./goKeys.js";

type KeyPress = Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">;

/** Taste in Register-Schreibweise („M“, „Shift+Backspace“, „F2“, „.“); undefined mit ⌘, Strg oder ⌥. Rein, getestet. */
export function plainKey(e: KeyPress): string | undefined {
  if (e.metaKey || e.ctrlKey || e.altKey) return undefined;
  const key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // Bei Zeichen wie „.“ oder „<“ steckt ⇧ schon im Zeichen (je Tastaturbelegung anders); nur Buchstaben und Namen nennen sie.
  const named = key.length > 1 || key.toLowerCase() !== key.toUpperCase();
  return (e.shiftKey && named ? "Shift+" : "") + key;
}

/** Die sichtbaren, bedienbaren Knöpfe in `root`, die diese Taste tragen (`keys`). */
export function buttonsWithKey(root: ParentNode, key: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(".based-button-keys[data-keys]")].flatMap((cap) => {
    if (!cap.dataset.keys!.split(" / ").includes(key)) return [];
    const button = cap.closest<HTMLElement>("button");
    return button && !button.matches(":disabled, [aria-disabled=true]") && !button.closest("[inert]") && button.getClientRects().length ? [button] : [];
  });
}

/** Der erste davon: die Bildschirme tragen jede Taste nur an einem Knopf. */
export const keyedButton = (root: ParentNode, key: string): HTMLElement | undefined => buttonsWithKey(root, key)[0];

export function useScreenKeys(root: RefObject<HTMLElement | null>, extra?: Readonly<Record<string, () => void>>) {
  const active = useContext(ActivePane);
  const latest = useRef(extra);
  latest.current = extra;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el || e.defaultPrevented || e.repeat || e.isComposing || document.documentElement.dataset.chord) return;
      // Speichern und Absenden gilt auch aus dem Feld heraus: ⌘Enter (Strg+Enter) drückt den Knopf mit dieser Kappe.
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !overlayOpen()) {
        const submit = keyedButton(el, "Mod+Enter");
        if (submit && el.contains(e.target as Node)) { e.preventDefault(); submit.click(); }
        return;
      }
      const key = plainKey(e);
      if (!key || overlayOpen() || ownsPlainKeys(e.target)) return;
      // Enter und Leertaste gehören dem Knopf oder Link, auf dem der Fokus steht.
      if ((key === "Enter" || key === "Space") && e.target instanceof Element && e.target.closest("button, a[href], input, [role=button]")) return;
      // Pfeile und Leertaste auf einem Regler oder Haken stellen diesen.
      if (key.length > 1 && e.target instanceof HTMLInputElement) return;
      const run = latest.current?.[key];
      const button = run ? undefined : keyedButton(el, key);
      if (!run && !button) return;
      e.preventDefault();
      if (run) return run();
      // Weit gescrollt steht der Knopf außerhalb des Bildes: sein Menü ginge sonst unsichtbar auf.
      button!.scrollIntoView({ block: "nearest" });
      button!.click();
    };
    // Am Dokument, also vor den Tasten der Hülle am Fenster: die hält ⌫ an, damit der Browser nicht zurückblättert (App.tsx).
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root, active]);
}
