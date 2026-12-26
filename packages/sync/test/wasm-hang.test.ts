// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Öffnen des OPFS-Pools, wenn der Browser nicht antwortet oder die Dateien noch belegt sind (gestelltes SQLite-WASM).
import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ install: (): Promise<unknown> => Promise.reject(new Error("not set")), loads: 0, failLoads: 0 }));
vi.mock("@sqlite.org/sqlite-wasm", () => ({
  default: async () => {
    env.loads += 1;
    if (env.failLoads > 0) { env.failLoads -= 1; throw new TypeError("Load failed"); }
    return { installOpfsSAHPoolVfs: () => env.install() };
  },
}));
const load = async () => { vi.resetModules(); return import("../src/drivers/wasm.js"); };
const pool = { getCapacity: () => 14, OpfsSAHPoolDb: class { exec() { /* gestellt */ } close() { /* gestellt */ } } };
const busy = () => Object.assign(new Error("The object is in an invalid state."), { name: "InvalidStateError" });

beforeEach(() => { env.loads = 0; env.failLoads = 0; });

describe("Workspace-Dateien öffnen", () => {
  it("keine Antwort: Fehler nach der Frist, und kein zweiter Versuch neben dem hängenden", async () => {
    const { openWasmDatabase, StorageNoAnswer, storageInUse } = await load();
    let installs = 0;
    env.install = () => { installs += 1; return new Promise(() => undefined); };
    const e: unknown = await openWasmDatabase({ opfs: "based.sqlite", waitMs: 5000, answerMs: 30 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(StorageNoAnswer);
    expect(storageInUse(e)).toBe(false);
    expect(installs).toBe(1);
  });

  it("noch vom endenden Fenster belegt: wartet, bis sie frei sind", async () => {
    const { openWasmDatabase } = await load();
    let installs = 0;
    env.install = async () => { installs += 1; if (installs < 3) throw busy(); return pool; };
    await openWasmDatabase({ opfs: "based.sqlite", waitMs: 5000, answerMs: 1000 });
    expect(installs).toBe(3);
  });

  it("dauerhaft belegt: der Fehler ist als „in Gebrauch“ zu erkennen", async () => {
    const { openWasmDatabase, storageInUse } = await load();
    env.install = async () => { throw busy(); };
    const e: unknown = await openWasmDatabase({ opfs: "based.sqlite", waitMs: 80 }).catch((x: unknown) => x);
    expect(storageInUse(e)).toBe(true);
    expect(storageInUse(new Error("unknown transient reason"))).toBe(false);
  });

  it("das SQLite-Modul lädt erst beim dritten Mal", async () => {
    const { wasmReady } = await load();
    env.failLoads = 2;
    await wasmReady();
    expect(env.loads).toBe(3);
    env.failLoads = 9;
    const again = await load();
    await expect(again.wasmReady()).rejects.toThrow("Load failed");
  });
});
