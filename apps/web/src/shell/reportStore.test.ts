// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ablage der Berichte in beiden Hüllen (Astra, E16-005, E16-006, E16-019).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BugBundle } from "@based/core";

const shell = vi.hoisted(() => ({ tauri: false, files: new Map<string, string>() }));
vi.mock("../desktop.js", () => ({ isTauri: () => shell.tauri }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/home", join: async (...p: string[]) => p.join("/"), BaseDirectory: { Home: 1 } }));
vi.mock("@tauri-apps/plugin-fs", () => {
  const { files } = shell;
  const under = (d: string) => [...files.keys()].filter((f) => f.startsWith(d + "/"));
  return {
    BaseDirectory: { Home: 1 },
    mkdir: async () => undefined,
    exists: async (p: string) => files.has(p) || under(p).length > 0,
    readDir: async (d: string) => [...new Set(under(d).map((f) => f.slice(d.length + 1).split("/")[0]!))].map((name) => ({ name, isDirectory: true })),
    readTextFile: async (p: string) => { const t = files.get(p); if (t === undefined) throw new Error("missing"); return t; },
    writeTextFile: async (p: string, t: string) => void files.set(p, t),
    writeFile: async (p: string) => void files.set(p, "png"),
    remove: async (p: string) => { files.delete(p); for (const f of under(p)) files.delete(f); },
  };
});

const id = "20261228-080000-abcd";
const bundle = { id, format: "based-bug-report", note: "Hier" } as unknown as BugBundle;

afterEach(() => { shell.tauri = false; shell.files.clear(); vi.unstubAllGlobals(); vi.resetModules(); });

/** Gerade so viel IndexedDB, dass Lesen und Schreiben ihre Transaktion zeigen; `rows` teilen sich alle Fenster. */
function fakeIDB() {
  const rows = new Map<string, unknown>(), modes: string[] = [];
  const later = (f: () => void) => void Promise.resolve().then(f);
  const db = {
    close: () => undefined,
    transaction: (_: string, mode: string) => {
      modes.push(mode);
      const t = { oncomplete: undefined as (() => void) | undefined, objectStore: () => store };
      const ask = (value: unknown) => {
        const r = { result: value, onsuccess: undefined as (() => void) | undefined };
        later(() => { r.onsuccess?.(); later(() => t.oncomplete?.()); });
        return r;
      };
      const store = {
        get: (k: string) => ask(rows.get(k)), getAll: () => ask([...rows.values()]),
        put: (v: { id: string }) => { rows.set(v.id, v); return ask(v.id); }, delete: (k: string) => { rows.delete(k); return ask(undefined); },
      };
      return t;
    },
  };
  vi.stubGlobal("indexedDB", { open: () => { const r = { result: db, onsuccess: undefined as (() => void) | undefined }; later(() => r.onsuccess?.()); return r; }, databases: async () => [{ name: "based-reports" }] });
  return { rows, modes };
}

describe("im Browser", () => {
  it("vormerken liest und schreibt in einem Zug und holt einen gelöschten Bericht nicht zurück", async () => {
    const { rows, modes } = fakeIDB();
    const store = await (await import("./reportStore.js")).reportStore();
    await store.queue(id, true);
    expect([rows.size, modes]).toEqual([0, ["readwrite"]]);
    rows.set(id, { id, bundle });
    await store.queue(id, true);
    expect(await store.queued()).toEqual([id]);
    await store.queue(id, false);
    expect(await store.queued()).toEqual([]);
    expect(rows.get(id)).toEqual({ id, bundle });
  });
});

describe("in der Mac-App", () => {
  const dir = `.config/based/reports/${id}`;
  it("ein gelöschter Bericht bekommt keine Marke mehr", async () => {
    shell.tauri = true;
    const store = await (await import("./reportStore.js")).reportStore();
    expect(store.kind).toBe("files");
    await store.queue(id, true);
    expect(shell.files.size).toBe(0);
  });
  it("ein kaputter Bericht steht in der Liste und lässt sich löschen", async () => {
    shell.tauri = true;
    shell.files.set(`${dir}/report.json`, "{ halb");
    const store = await (await import("./reportStore.js")).reportStore();
    expect(await store.list()).toMatchObject([{ id, broken: true }]);
    await store.remove(id);
    expect(await store.list()).toEqual([]);
  });
});
