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

it("zwei Tabs beginnen je eine neue Mail: beide bleiben, und jede behält ihre eigenen Anhänge (E7-001)", async () => {
  const a = deviceDrafts()!, b = deviceDrafts()!, file = new File(["A"], "A.pdf");
  await a.load("s"); await b.load("s");
  const alpha = { ...draft, uid: "a", text: "Alpha", files: [file] }, beta = { ...draft, uid: "b", text: "Beta" };
  vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValueOnce(2000);
  await a.put("s", "new", { draft: alpha, open: true }, [file]);
  await b.put("s", "new", { draft: beta, open: true });
  const kept = await deviceDrafts()!.load("s");
  expect(Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, [v.draft.text, v.draft.files?.length ?? 0]]))).toEqual({ new: ["Beta", 0], "new\na": ["Alpha", 1] });
  // Verworfen oder gesendet nimmt nur den eigenen weg.
  await a.put("s", "new", undefined);
  expect(Object.values(await deviceDrafts()!.load("s")).map((k) => k.draft.text)).toEqual(["Beta"]);
});

it("ein wartender Entwurf aus dem anderen Tab lässt sich weiterschreiben und verwerfen, ohne den am Platz anzurühren", async () => {
  const file = new File(["A"], "A.pdf"), first = deviceDrafts()!, other = deviceDrafts()!;
  await first.put("s", "new", { draft: { ...draft, uid: "a", text: "Alpha", files: [file] }, open: false }, [file]);
  await new Promise((r) => setTimeout(r, 2));
  await other.put("s", "new", { draft: { ...draft, uid: "b", text: "Beta" }, open: false });
  const again = deviceDrafts()!, kept = await again.load("s"), alpha = kept["new\na"]!;
  // Beide tauschen den Platz: Alpha wird weitergeschrieben, Beta wartet.
  await again.putAll!("s", [{ key: "new", kept: { ...alpha, draft: { ...alpha.draft, text: "Alpha 2" } } }, { key: "new\na", kept: undefined }, { key: "new\nb", kept: kept.new }]);
  const now = await deviceDrafts()!.load("s");
  expect(Object.values(now).map((k) => [k.draft.text, k.draft.files?.length ?? 0]).sort()).toEqual([["Alpha 2", 1], ["Beta", 0]]);
  expect(tables.drafts!.size).toBe(2);
});

it("zieht eine Zeile von früher beim ersten Schreiben samt Anhang um und lässt keine zurück", async () => {
  const id = JSON.stringify(["s", "new"]), file = new File(["A"], "A.pdf"), row = { id, server: "s", key: "new", draft, open: false };
  tables.drafts!.set(id, row as { id: string });
  tables.files!.set(id, { id, files: [file] } as { id: string });
  const keeper = deviceDrafts()!, kept = (await keeper.load("s")).new!;
  expect(kept.draft.files).toHaveLength(1);
  await keeper.put("s", "new", { ...kept, draft: { ...kept.draft, text: "More" } });
  expect([tables.drafts!.size, tables.files!.size]).toEqual([1, 1]);
  expect((await deviceDrafts()!.load("s")).new!.draft).toMatchObject({ text: "More", files: [file] });
  await keeper.put("s", "new", undefined);
  expect([tables.drafts!.size, tables.files!.size]).toEqual([0, 0]);
});
