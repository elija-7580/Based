// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); device("one"); });

it("behält den Entwurf in der App über deren Ende, im Browser nur im Tab", () => {
  noteDraft(true).write("one");
  sessionStorage.clear();
  expect(noteDraft(true).read()).toBe("one");
  localStorage.clear();
  noteDraft(false).write("two");
  expect(noteDraft(false).read()).toBe("two");
  sessionStorage.clear();
  expect(noteDraft(false).read()).toBe("");
});

it("vergisst nur, was wirklich gespeichert wurde", () => {
  const draft = noteDraft(true);
  draft.write("newer");
  draft.acknowledge("older");
  expect(draft.read()).toBe("newer");
  draft.acknowledge("newer");
  sessionStorage.clear();
  expect(noteDraft(true).read()).toBe("");
});

it("zeigt einem neu angelegten Workspace nichts vom alten", () => {
  noteDraft(true).write("private");
  sessionStorage.clear();
  device("two");
  expect(noteDraft(true).read()).toBe("");
  device("one");
  expect(noteDraft(true).read()).toBe("private");
});

it("sagt, wenn der neue Stand nicht mehr auf das Gerät passt", () => {
  const draft = noteDraft(true);
  expect(draft.write("A")).toBe(true);
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
  expect(draft.write("B")).toBe(false);
  spy.mockRestore();
  expect(draft.write("B")).toBe(true);
  expect(draft.write("")).toBe(true);
  expect(noteDraft(false).write("C")).toBe(true);
});

it("vergisst nach dem Speichern auch den Anfang, der noch auf das Gerät passte (F116)", () => {
  const draft = noteDraft(true);
  draft.write("Astra");
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
  expect(draft.write("Astra Morgen")).toBe(false);
  spy.mockRestore();
  draft.acknowledge("Astra Morgen");
  sessionStorage.clear();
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
