// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was in der iPhone-App über einer Seite steht, die man nur lesen kann: Papierkorb, Sperre, Import, geteilt, eben
// wiederhergestellt. Der Browser sagt dasselbe in Leisten und Zeilen (screens/PageView.tsx).
import type { NativeButton, NativeNote } from "./nativeScreens.js";

export interface PageStanding {
  trashed: boolean; /** Darf für immer gelöscht werden? */ forever: boolean;
  locked: boolean; mayUnlock: boolean;
  /** Der Inhalt kommt noch aus Notion. */ importing: boolean;
  /** Geteilte Seite: von wem, und was man darf. */ shared?: { from: string; may?: string } | undefined;
  /** Eben aus dem Verlauf geholt; so viele Blöcke kamen als Kopie. */ restored?: { copied: number } | undefined;
}
export type NoteDeed = "restore" | "forever" | "unlock" | "undo" | "dismiss";

export const IMPORTING = "Content is still importing from Notion — this page unlocks when it arrives";
export const restoredText = (copied: number) =>
  `Version restored. The previous state is kept in Version history.${copied ? ` ${copied} ${copied === 1 ? "block lives" : "blocks live"} on another page now and came back as a copy.` : ""}`;

const button = (id: NoteDeed, label: string, more: Pick<NativeButton, "primary" | "quiet"> = {}): NativeButton => ({ id, label, ...more });

export function pageNotes(s: PageStanding): NativeNote[] {
  return [
    ...(s.shared ? [{ id: "shared", lines: [s.shared.may ? `${s.shared.from} · ${s.shared.may}` : s.shared.from], symbol: "person.2", buttons: [] }] : []),
    ...(s.trashed ? [{ id: "trash", lines: ["This page is in the Trash."], symbol: "trash", buttons: [button("restore", "Restore", { primary: true }), ...(s.forever ? [button("forever", "Delete forever", { quiet: true })] : [])] }] : []),
    ...(s.importing ? [{ id: "importing", lines: [IMPORTING], symbol: "clock.arrow.circlepath", buttons: [] }] : []),
    ...(s.locked ? [{ id: "locked", lines: ["Locked"], symbol: "lock", buttons: s.mayUnlock && !s.trashed ? [button("unlock", "Unlock")] : [] }] : []),
    ...(s.restored ? [{ id: "restored", lines: [restoredText(s.restored.copied)], symbol: "clock.arrow.circlepath", buttons: [button("undo", "Undo"), button("dismiss", "Dismiss", { quiet: true })] }] : []),
  ];
}

/** Ein Tipp kommt später an, als der Knopf gezeichnet wurde. Er gilt nur, wenn derselbe Knopf nach dem Stand von jetzt noch dasteht. */
export const noteDeed = (now: PageStanding, note: string, pressed: string): NoteDeed | undefined =>
  pageNotes(now).find((n) => n.id === note)?.buttons.find((b) => b.id === pressed)?.id as NoteDeed | undefined;
