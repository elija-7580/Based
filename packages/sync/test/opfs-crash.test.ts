// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Stromausfall mitten im Schreiben, mit dem echten Browser-Treiber über einem nachgebauten OPFS: Was nach dem letzten
// `flush` einer Datei geschrieben wurde, kommt nach dem Absturz nur zum Teil an, in beliebiger Auswahl. Danach muss die
// Datei heil sein und genau den Stand vor oder nach der offenen Transaktion zeigen; Bestätigtes fehlt nie.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WireRecord } from "@based/core";

// In Node wählt das Paket eine Fassung ohne OPFS; hier läuft die des Browsers.
const wasmFile = createRequire(import.meta.url).resolve("@sqlite.org/sqlite-wasm/sqlite3.wasm");
const browserBuild = join(dirname(wasmFile), "index.mjs");
const wasmBinary = readFileSync(wasmFile);

class PowerLoss extends Error {}

/** OPFS im Speicher: ein Ordnerbaum, je Datei der gesicherte Inhalt und die noch nicht gesicherten Änderungen. */
class Disk {
  files = new Map<string, { safe: Uint8Array; now: Uint8Array; open: ((b: Uint8Array) => Uint8Array)[] }>();
  dirs = new Set<string>([""]);
  /** Nach so vielen Zugriffen fällt der Strom aus. */
  left = Infinity;
  off = false;
  flushes = 0;

  tick() {
    if (this.off || --this.left < 0) {
      this.off = true;
      throw new PowerLoss("power loss");
    }
  }
  /** Neustart: von den ungesicherten Änderungen überlebt eine zufällige Auswahl. */
  restart(random: () => number) {
    for (const f of this.files.values()) {
      let b = f.safe;
      for (const change of f.open) if (random() < 0.5) b = change(b);
      f.safe = f.now = b;
      f.open = [];
    }
    this.off = false;
    this.left = Infinity;
  }
}

const sized = (b: Uint8Array, n: number) => { const out = new Uint8Array(n); out.set(b.subarray(0, Math.min(n, b.length))); return out; };

function install(disk: Disk) {
  class FileSystemHandle {}
  class FileSystemSyncAccessHandle {
    constructor(readonly path: string) {}
    private get f() { return disk.files.get(this.path)!; }
    private change(fn: (b: Uint8Array) => Uint8Array) { this.f.now = fn(this.f.now); this.f.open.push(fn); }
    getSize() { return this.f.now.length; }
    read(into: Uint8Array, opts?: { at?: number }) {
      if (disk.off) throw new PowerLoss("power loss");
      const part = this.f.now.subarray(opts?.at ?? 0, (opts?.at ?? 0) + into.byteLength);
      new Uint8Array(into.buffer, into.byteOffset, into.byteLength).set(part);
      return part.length;
    }
    write(from: Uint8Array, opts?: { at?: number }) {
      disk.tick();
      const at = opts?.at ?? 0, bytes = new Uint8Array(from.buffer, from.byteOffset, from.byteLength).slice();
      this.change((b) => { const out = b.slice(); const all = out.length < at + bytes.length ? sized(out, at + bytes.length) : out; all.set(bytes, at); return all; });
      return bytes.length;
    }
    truncate(n: number) { disk.tick(); this.change((b) => sized(b, n)); }
    flush() { disk.tick(); disk.flushes += 1; this.f.safe = this.f.now; this.f.open = []; }
    close() {}
  }
  class FileSystemFileHandle extends FileSystemHandle {
    readonly kind = "file";
    constructor(readonly path: string) { super(); }
    get name() { return this.path.split("/").pop()!; }
    async createSyncAccessHandle() { return new FileSystemSyncAccessHandle(this.path); }
  }
  class FileSystemDirectoryHandle extends FileSystemHandle {
    readonly kind = "directory";
    constructor(readonly path: string) { super(); }
    get name() { return this.path.split("/").pop()!; }
    async getDirectoryHandle(name: string) { disk.dirs.add(`${this.path}/${name}`); return new FileSystemDirectoryHandle(`${this.path}/${name}`); }
    async getFileHandle(name: string) {
      const path = `${this.path}/${name}`;
      if (!disk.files.has(path)) disk.files.set(path, { safe: new Uint8Array(), now: new Uint8Array(), open: [] });
      return new FileSystemFileHandle(path);
    }
    async removeEntry(name: string) { disk.files.delete(`${this.path}/${name}`); }
    async *[Symbol.asyncIterator]() {
      const inside = (p: string) => p.startsWith(this.path + "/") && !p.slice(this.path.length + 1).includes("/");
      for (const p of disk.dirs) if (inside(p)) yield [p.split("/").pop()!, new FileSystemDirectoryHandle(p)] as const;
      for (const p of disk.files.keys()) if (inside(p)) yield [p.split("/").pop()!, new FileSystemFileHandle(p)] as const;
    }
  }
  for (const [name, value] of Object.entries({ FileSystemHandle, FileSystemFileHandle, FileSystemDirectoryHandle, FileSystemSyncAccessHandle })) vi.stubGlobal(name, value);
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => new FileSystemDirectoryHandle("") } });
}

/** Ein neuer Worker: Modul, Pool und Verbindung von vorn. `released`: ohne das behaltene Journal, wie Builds davor. */
async function boot(released: boolean) {
  vi.resetModules();
  vi.doMock("@sqlite.org/sqlite-wasm", async () => {
    const { default: init } = (await import(browserBuild)) as { default: (o: object) => Promise<unknown> };
    return { default: () => init({ wasmBinary, print: () => {}, printErr: () => {} }) };
  });
  const { openWasmDatabase } = await import("../src/drivers/wasm.js");
  const { SqlitePersistence } = await import("../src/index.js");
  const db = await openWasmDatabase({ opfs: "crash.sqlite" });
  if (released) db.exec("PRAGMA journal_mode = DELETE");
  return { db, p: new SqlitePersistence(db) };
}

const N = 60;
const records = (n: number) => Array.from({ length: N }, (_, i): WireRecord =>
  ({ kind: "block", data: { id: `${(i * 7919) % 997}-${i}`, type: "text", parent: "w", sk: `a${i}`, text: `${n} ${"x".repeat(900)}`, createdAt: 0, updatedAt: n, stamp: { millis: n, counter: 0, node: "dev" } } }) as WireRecord);

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.doUnmock("@sqlite.org/sqlite-wasm"); });

describe("Browser-Speicher bei Stromausfall", () => {
  it("kein halber Stand und kein Verlust von Bestätigtem, auch wenn alte und neue Builds sich abwechseln", async () => {
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {}); // SQLite meldet jeden Abbruch
    const disk = new Disk();
    install(disk);
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let done = 1;
    { const { p } = await boot(false); p.write(records(1), [], new Map(), true); }
    let interrupted = 0;
    for (let round = 0; round < 60; round++) {
      const writer = await boot(round % 4 === 3);
      disk.left = Math.floor(random() * 260);
      let trying = done;
      try {
        for (;;) {
          trying = done + 1;
          writer.p.write(records(trying), [], new Map(), true);
          done = trying;
          writer.p.setMeta("n", String(done));
        }
      } catch {
        interrupted += 1;
      }
      disk.restart(random);
      const { db, p } = await boot(round % 2 === 0);
      const values = [...new Set(p.loadAll().map((r) => (r.data as { updatedAt: number }).updatedAt))];
      expect(db.all("PRAGMA integrity_check")[0]).toEqual({ integrity_check: "ok" });
      expect(values, `round ${round}`).toHaveLength(1);
      expect([done, trying]).toContain(values[0]);
      expect(p.recordCount()).toBe(N);
      expect(p.changes(0, 1000)).toHaveLength(N);
      expect(Number(p.meta("n") ?? 0)).toBeLessThanOrEqual(values[0]!);
      done = values[0]!;
    }
    expect(interrupted).toBe(60);
  }, 60_000);

  it("die vorige Sicherung geht erst, wenn die neue geschrieben ist", async () => {
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
    const disk = new Disk();
    install(disk);
    const { db, p } = await boot(false);
    p.write(records(1), [], new Map(), true);
    expect(db.backup!(1)).toBe("/crash.sqlite.bak-v1");
    disk.left = 0;
    expect(() => db.backup!(2)).toThrow();
    disk.off = false;
    disk.left = Infinity;
    const { openWasmDatabase } = await import("../src/drivers/wasm.js");
    const old = await openWasmDatabase({ opfs: "crash.sqlite.bak-v1" });
    expect(old.all("SELECT count(*) AS n FROM records")[0]).toEqual({ n: N });
    old.close();
    expect(db.backup!(2)).toBe("/crash.sqlite.bak-v2");
    expect((await openWasmDatabase({ opfs: "crash.sqlite.bak-v1" })).all("SELECT count(*) AS n FROM sqlite_master")[0]).toEqual({ n: 0 });
  });

  it("eine kleine Änderung wartet viermal auf die Platte, nicht sechsmal", async () => {
    const disk = new Disk();
    install(disk);
    const { db, p } = await boot(false);
    p.write(records(1), [], new Map(), true);
    disk.flushes = 0;
    p.write(records(2).slice(0, 1), [], new Map(), true);
    expect(disk.flushes).toBe(4);
    expect(db.all("PRAGMA synchronous")[0]).toEqual({ synchronous: 2 });
  });
});
