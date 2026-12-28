// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeDrafts } from "../shell/draftsOnDevice.fake.js";
import { dropFile, keepFile, keptFile, noteDraft } from "./noteDraft.js";

const kv = vi.hoisted(() => ({ held: new Map<string, unknown>(), gate: Promise.resolve() }));
vi.mock("../shell/secrets.js", async (original) => ({
  ...await original<object>(),
  indexedDBKV: () => ({
    get: async (k: string) => { await kv.gate; return kv.held.get(k); }, set: async (k: string, v: unknown) => { await kv.gate; kv.held.set(k, v); }, delete: async (k: string) => { await kv.gate; kv.held.delete(k); },
  }),
}));
afterEach(() => { vi.restoreAllMocks(); kv.held.clear(); });

const device = (node: string) => localStorage.setItem("based.device", JSON.stringify(node));
let app: ReturnType<typeof fakeDrafts>;
beforeEach(async () => { localStorage.clear(); device("one"); app = fakeDrafts(); await app.restart(); });

it("behält den Entwurf in der App über deren Ende, im Browser nur im Tab", async () => {
  noteDraft(true).write("one");
  await app.restart();
  expect(noteDraft(true).read()).toBe("one");
  noteDraft(true).write("");
  noteDraft(false).write("two");
  expect(noteDraft(false).read()).toBe("two");
  await app.restart();
  expect(noteDraft(false).read()).toBe("");
});

it("vergisst nur, was wirklich gespeichert wurde", async () => {
  const draft = noteDraft(true);
  draft.write("newer");
  draft.acknowledge("older");
  expect(draft.read()).toBe("newer");
  draft.acknowledge("newer");
  await app.restart();
  expect(noteDraft(true).read()).toBe("");
});

it("zeigt einem neu angelegten Workspace nichts vom alten", async () => {
  noteDraft(true).write("private");
  await app.restart();
  device("two");
  await app.restart();
  expect(noteDraft(true).read()).toBe("");
  device("one");
  await app.restart();
  expect(noteDraft(true).read()).toBe("private");
});

it("sagt, wenn der neue Stand nicht mehr auf das Gerät passt", async () => {
  const draft = noteDraft(true), write = (text: string, d = draft) => { d.write(text); return d.kept(); };
  expect(await write("A")).toBe(true);
  app.disk.full = true;
  expect(await write("B")).toBe(false);
  expect(await write("C", noteDraft(false))).toBe(true);
  app.disk.full = false;
  expect(await write("B")).toBe(true);
  expect(await write("")).toBe(true);
});

it("vergisst nach dem Speichern auch den Anfang, der noch auf das Gerät passte (F116)", async () => {
  const draft = noteDraft(true);
  draft.write("Astra");
  expect(await draft.kept()).toBe(true);
  app.disk.full = true;
  draft.write("Astra Morgen");
  expect(await draft.kept()).toBe(false);
  app.disk.full = false;
  draft.acknowledge("Astra Morgen");
  await app.restart();
  expect(noteDraft(true).read()).toBe("");
});

it("trifft mit einer eingereihten Datei den Workspace, für den sie gedacht war", async () => {
  const slot = (name: string) => ({ bytes: new ArrayBuffer(1), name, type: "" });
  kv.held.set("two", slot("theirs.txt"));
  let go = () => undefined as void;
  kv.gate = new Promise((done) => { go = done; });
  const all = [keepFile(new File(["a"], "mine.txt")), keptFile(), dropFile()] as const;
  device("two");
  go();
  expect((await all[1])?.file.name).toBe("mine.txt");
  await all[2];
  expect([...kv.held]).toEqual([["two", slot("theirs.txt")]]);
});
