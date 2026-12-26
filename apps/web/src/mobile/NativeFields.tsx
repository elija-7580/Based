// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Datenbankzeile als Seite in der iPhone-App: die Eigenschaften zwischen Titel und Text (Teil `fields`) und was
// unter dem Text steht: Unteraufgaben, Verbundenes, Kommentare und Verlauf. Was ein Feld zeigt und wie es sich ändert,
// beschreibt packages/database-ui (layouts/SystemFields.tsx). Gezeichnet in apps/mobile/ios/App/Screens/RowParts.swift.
import type { SystemDate, SystemFieldsProps } from "@based/database-ui";
import { readMentions } from "../shell/composeMention.js";
import { useNativePart, type NativeProperty } from "./nativeScreens.js";

/** Zeichen von iOS je Art eines Feldes. */
export const FIELD: Record<string, string> = {
  title: "textformat", text: "text.alignleft", number: "number", select: "chevron.down.circle", multiSelect: "tag", status: "circle.lefthalf.filled", date: "calendar", person: "person", files: "paperclip", checkbox: "checkmark.square",
  url: "link", email: "envelope", phone: "phone", place: "mappin.and.ellipse", relation: "arrow.up.right.square", rollup: "magnifyingglass", formula: "function", uniqueID: "number.square",
  createdTime: "clock", lastEditedTime: "clock", createdBy: "person.crop.circle", lastEditedBy: "person.crop.circle",
};

export function NativeFields({ rowID, fields, onText, onCheck, onPick, onAdd, onDate, onFind, onWeb, onOpen }: SystemFieldsProps) {
  useNativePart("fields", { page: rowID, fields: fields.map(({ type, ...f }): NativeProperty => ({ ...f, symbol: FIELD[type] ?? "circle", ...(type === "number" || type === "url" || type === "email" || type === "phone" ? { keys: type } : {}) })) }, {
    text: onText, check: onCheck, pick: onPick, add: onAdd, find: onFind, web: onWeb, open: onOpen,
    date: (id: string, start: string, end: string, time: boolean) => onDate(id, start ? { start, ...(end ? { end } : {}), ...(time ? { time: true as const } : {}) } satisfies SystemDate : undefined),
  });
  return null;
}

/** Solange die Datenbank einer Zeile noch lädt oder nicht zu laden ist. */
export function NativeFieldsWaiting({ rowID, failed, onRetry }: { rowID: string; failed: boolean; onRetry: () => void }) {
  useNativePart("fields", { page: rowID, fields: [], ...(failed ? { failed: "Properties unavailable." } : {}) }, { retry: onRetry });
  return null;
}

/** Was ein Mensch schreibt, ist Klartext mit Erwähnungen; iOS liest Markdown. Nur die Erwähnungen bleiben Links. */
export function mentionMarkdown(text: string): string {
  const plain = (s: string) => s.replace(/[\\`*_~[\]<>&]/g, "\\$&");
  let out = "", last = 0;
  for (const m of readMentions(text)) { out += plain(text.slice(last, m.start)) + text.slice(m.start, m.end); last = m.end; }
  return out + plain(text.slice(last));
}
