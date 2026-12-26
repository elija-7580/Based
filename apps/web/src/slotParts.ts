// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Steckplätze für Editor, Datenbank und Zeilenverlauf, deren Code erst nach dem Start kommt (pageParts.tsx).
import { meetingHost } from "./editorSlot.js";
import { part, type Part } from "./shell/part.js";
import type { DatabaseViewProps, PageEditorProps, RowActivityProps, RunBodyProps } from "./slots.js";
import type { StoreClient } from "./worker/client.js";
import { loadReplicas } from "./worker/client.js";

type PageParts = typeof import("./pageParts.js");
let client: StoreClient | undefined;
let parts: Promise<PageParts> | undefined;

/** Vor dem ersten Zeichnen (main.tsx): mit diesem Client verbinden sich die Teile, sobald sie da sind. */
export function connectSlotParts(c: StoreClient) { client = c; }

function loadPageParts(): Promise<PageParts> {
  // Die Replik der Seite gleich mit: sie kommt vor der ersten Anfrage an den Store-Worker.
  void loadReplicas().catch(() => undefined);
  // Eine Seite kann Meeting-Blöcke tragen: Rekorder und Wiedergabe kommen mit.
  void meetingHost()?.preload();
  return (parts ??= import("./pageParts.js").then((m) => {
    if (client) m.connectPageParts(client);
    return m;
  }, (e: unknown) => { parts = undefined; throw e; }));
}

export const PageEditorPart: Part<PageEditorProps> = part(() => loadPageParts().then((m) => m.ShellPageEditor));
export const DatabaseViewPart: Part<DatabaseViewProps> = part(() => loadPageParts().then((m) => m.ShellDatabaseView));
export const RowActivityPart: Part<RowActivityProps> = part(() => loadPageParts().then((m) => m.TaskRowExtras));
export const RunBodyPart: Part<RunBodyProps> = part(() => loadPageParts().then((m) => m.RunBody));

/** Alle drei bereit machen: danach zeichnet jeder sofort. */
export const slotParts = { preload: () => Promise.all([PageEditorPart, DatabaseViewPart, RowActivityPart].map((p) => p.preload())).then(() => undefined) };
