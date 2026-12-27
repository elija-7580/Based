// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Willkommensseite anlegen. Liegt für sich, damit der Store-Worker sie ohne features.ts schreiben kann: Bricht das Netz
// beim allerersten Start ab, bevor der große Teil da ist, öffnet der Workspace trotzdem (26.12.2026).
import { insertPage, keysBetween, type Block, type WorkspaceStore } from "@based/core";
import { WELCOME_TITLE } from "../shell/names.js";

export const WELCOME_LINES: readonly (readonly [type: string, text: string])[] = [
  ["text", "This is your workspace. Everything you write is saved on this device; connect a sync server in Settings to use it on other devices too."],
  ["heading2", "Start here"],
  ["todo", "Create your first page. On a phone the button is at the bottom right, on a computer at the top of the sidebar."],
  ["todo", "Find any page with Search. On a phone it is at the bottom left, with a keyboard press ⌘K or Ctrl+K."],
  ["todo", "Find all your pages in the Library"],
  ["todo", "Pages you delete wait in the Trash"],
];

export function createWelcomePage(store: WorkspaceStore): string {
  return store.transact("Welcome", (tx) => {
    const id = insertPage(store, tx, { title: WELCOME_TITLE });
    const keys = keysBetween(WELCOME_LINES.length, undefined, undefined);
    const now = store.now();
    WELCOME_LINES.forEach(([type, text], i) => {
      const b: Block = { id: crypto.randomUUID().toUpperCase(), type, parent: "b:" + id, sk: keys[i]!, text, createdAt: now, updatedAt: now };
      tx.put({ kind: "block", data: b });
    });
    return id;
  }, { undoable: false });
}
