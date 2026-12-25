// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Echte Elemente des Systems (Elijá, 24.12.2026: „Kann man da nicht einfach die nativen Elemente nehmen? Wie bei
// publit“). Liegt um die Oberfläche eine Hülle, die Menüs und Rückfragen selbst zeigen kann (iPhone-App), öffnen
// `showMenu`, `BasedMenu` und `BasedConfirm` deren Element statt des gezeichneten. Ohne Hülle bleibt alles wie es ist.
import { isAction, tidyEntries, type MenuEntry } from "./logic.js";

export interface SystemMenuItem { label?: string; symbol?: string; detail?: string; heading?: string; checked?: boolean; disabled?: boolean; danger?: boolean }
export interface SystemConfirm { title: string; message: string; action: string; danger: boolean }
export interface SystemUI {
  /** Zeigt das Menü am Rechteck (CSS-Pixel im Fenster); liefert den Index des gewählten Eintrags. */
  menu(items: SystemMenuItem[], at: { x: number; y: number; width: number; height: number }): Promise<number | undefined>;
  confirm(ask: SystemConfirm): Promise<boolean>;
  /** Zeichen des Systems für einen Eintrag. */
  symbol(icon: string | undefined, label: string): string | undefined;
}

let current: SystemUI | undefined;
export const systemUI = () => current;
export function setSystemUI(ui: SystemUI | undefined) { current = ui; }

// „⌘E“ steht am Telefon nicht im Menü: Es gibt keine Taste dazu.
const keys = /[⌘⇧⌥⌃↵⌫]|^(Ctrl|Alt|Shift)\b|^F\d+$/;

/** Einträge eines Based-Menüs in der Form, die über die Brücke geht (gleiche Reihenfolge, gleicher Index). */
export function systemItems(entries: readonly MenuEntry[]): SystemMenuItem[] {
  return entries.map((e) => {
    if (!isAction(e)) return "heading" in e ? { heading: e.heading } : {};
    const symbol = current?.symbol(e.icon, e.label);
    return { label: e.label, ...(symbol ? { symbol } : {}), ...(e.hint && !keys.test(e.hint) ? { detail: e.hint } : {}),
      ...(e.checked ? { checked: true } : {}), ...(e.disabled ? { disabled: true } : {}), ...(e.danger ? { danger: true } : {}) };
  });
}

export function pickEntry(entries: readonly MenuEntry[], index: number | undefined) {
  const e = index === undefined ? undefined : entries[index];
  if (e && isAction(e) && !e.disabled) e.run();
}

export async function openSystemMenu(ui: SystemUI, list: readonly MenuEntry[], at: { x: number; y: number; width: number; height: number }) {
  const entries = tidyEntries(list);
  if (entries.length) pickEntry(entries, await ui.menu(systemItems(entries), at).catch(() => undefined));
}

const sources = new WeakMap<Element, () => readonly MenuEntry[]>();
/** Merkt sich das Menü eines Knopfs, damit die Leiste des Systems es selbst öffnen kann. */
export function registerSystemMenu(el: Element, entries: () => readonly MenuEntry[]) {
  sources.set(el, entries);
  return () => { sources.delete(el); };
}
/** Das Menü zu einem Knopf oder dem Element um ihn herum. */
export function systemMenuOf(el: Element): readonly MenuEntry[] | undefined {
  for (let n: Element | null = el, i = 0; n && i < 3; n = n.parentElement, i++) {
    const entries = sources.get(n);
    if (entries) return tidyEntries(entries());
  }
  return undefined;
}
