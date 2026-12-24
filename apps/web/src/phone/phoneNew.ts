// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „New“ am Telefon (Elijá, 24.12.2026: „lange drücken mit so gesten“): ein kurzes Menü direkt am Plus statt eines
// Blatts mit Suche, Kacheln und „All actions“. Tippen öffnet es; Halten öffnet es unter dem Finger, der zum Eintrag
// zieht und dort loslässt (packages/ui/src/native/rowGestures.ts). Alles Übrige findet die Suche („new database“).
import { closeLayers, showMenu, type MenuEntry } from "@based/ui/native";
import type { PaletteCommand } from "../components/NewPalette.js";
import { QUICK_NOTE } from "./PhoneQuickActions.js";

/** Das Plus in der Leiste und, falls vorhanden, das im Kopf. */
export const PHONE_PLUS = "[data-testid=phone-create], [data-testid=phone-head-create]";
/** „New“ von anderswo öffnen (Kopf, Seitenleiste); `detail` ist der Knopf, an dem das Menü hängt. */
export const PHONE_CREATE = "based:phone-create";
/** Kürzer als sonst (`HOLD_MS`): Das Plus hat keine andere Bedeutung, auf die man warten müsste. */
export const PLUS_HOLD_MS = 220;

const order = ["page", "new-task", "new-event", "new-project"];

export function phoneNewEntries(commands: readonly PaletteCommand[], quickNote: boolean): MenuEntry[] {
  const byId = new Map(commands.map((c) => [c.id, c]));
  return [
    ...order.flatMap((id) => byId.get(id) ?? []).map(({ title, icon, run }) => ({ label: title, icon, run })),
    ...(quickNote ? [{ label: "Quick note", icon: "edit", run: () => window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" })) }] : []),
  ];
}

let shown: { readonly open: boolean } | undefined;

/** Menü am Plus; ein zweiter Tipp schließt es. */
export function openPhoneNew(anchor: Element, entries: readonly MenuEntry[]) {
  if (shown?.open) { closeLayers(); return; }
  closeLayers();
  shown = showMenu(entries, anchor, { label: "New" });
}
