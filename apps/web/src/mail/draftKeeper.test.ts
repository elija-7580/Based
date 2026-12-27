// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Zeile auf dem Gerät: Entwurf, Anhänge und die Kennung eines laufenden Sendeauftrags. Gegen eine kleine Attrappe
// der IndexedDB, die wie die echte kopiert.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deviceDrafts } from "./draftKeeper.js";
import type { MailDraft } from "./store.js";

let tables: Record<string, Map<string, { id: string }>>;
beforeEach(() => {
  tables = { drafts: new Map(), files: new Map() };
  const store = (name: string) => ({
    put: (row: { id: string }) => { tables[name]!.set(row.id, name === "files" ? row : structuredClone(row)); },
    delete: (id: string) => { tables[name]!.delete(id); },
    getAll: () => ({ result: [...tables[name]!.values()] }),
  });
  const db = { close: () => undefined, transaction: () => { const tx = { objectStore: store, oncomplete: () => undefined }; setTimeout(() => tx.oncomplete(), 0); return tx; } };
  vi.stubGlobal("indexedDB", { open: () => { const r = { result: db, onsuccess: () => undefined }; setTimeout(() => r.onsuccess(), 0); return r; } });
});
afterEach(() => { vi.unstubAllGlobals(); });

const draft: MailDraft = { uid: "u", mode: "new", accountId: "a", to: "kim@x.example", cc: "", bcc: "", showCc: false, subject: "Hi", text: "Hello", initial: "" };

it("hält den Sendeauftrag neben dem Entwurf, nicht darin, und lässt ihn wieder weg", async () => {
  const keeper = deviceDrafts()!, order = { id: "o1", content: "c" };
  await keeper.put("s", "new", { draft, open: true, order });
  expect(await keeper.load("s")).toEqual({ new: { draft, open: true, order } });
  await keeper.put("s", "new", { draft, open: true });
  expect(await keeper.load("s")).toEqual({ new: { draft, open: true } });
});

it("liest Zeilen von früher ohne Auftrag", async () => {
  tables.drafts!.set("x", { id: "x", server: "s", key: "new", draft, open: false } as { id: string });
  expect(await deviceDrafts()!.load("s")).toEqual({ new: { draft, open: false } });
});
