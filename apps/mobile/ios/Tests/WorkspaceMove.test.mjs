// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {createContext, runInContext} from "node:vm";
const script = readFileSync(new URL("../Migration/WorkspaceMove.js", import.meta.url), "utf8");
const pool = ".based-sahpool", opaque = ".opaque";
const db = [pool, opaque, "abc"], asset = ["assets", "f".repeat(64)];

class OPFSFile {
  constructor(data = new Uint8Array()) { this.kind = "file"; this.data = data; }
  getFile() { return new Blob([this.data]); }
  createSyncAccessHandle() {
    return {
      getSize: () => this.data.length,
      write: (chunk, {at}) => {
        // Rewrites of an existing byte must fail the test.
        assert.equal(at, this.data.length);
        this.data = new Uint8Array(Buffer.concat([this.data, chunk]));
        return chunk.length;
      },
      read: (chunk, {at}) => { chunk.set(this.data.subarray(at, at + chunk.length)); return chunk.length; },
      flush() {}, close() {},
    };
  }
}
class Directory extends Map {
  getDirectoryHandle(name, options = {}) {
    if (options.create && !this.has(name)) this.set(name, new Directory());
    if (!this.has(name)) throw new Error("Missing directory");
    return this.get(name);
  }
  getFileHandle(name, options) {
    if (options.create && !this.has(name)) this.set(name, new OPFSFile());
    if (!this.has(name)) throw new Error("Missing file");
    return this.get(name);
  }
  file(path) {
    return path.slice(0, -1).reduce((dir, part) => dir.getDirectoryHandle(part, {create: true}), this)
      .getFileHandle(path.at(-1), {create: true});
  }
}

function environment(root = new Directory(), store = new Map()) {
  const navigator = {storage: {getDirectory: async () => root}};
  const urls = new Map();
  class Worker {
    constructor(url) {
      this.ready = urls.get(url).text().then(code => {
        this.space = createContext({navigator, atob, postMessage: data => this.onmessage({data})});
        runInContext(code, this.space);
      });
    }
    async postMessage(data) { await this.ready; this.space.onmessage({data}); }
    terminate() {}
  }
  const space = createContext({
    navigator, Blob, Worker, atob, btoa, setTimeout, clearTimeout,
    URL: {createObjectURL(blob) { urls.set("x", blob); return "x"; }, revokeObjectURL(url) { urls.delete(url); }},
    localStorage: {
      setItem: (k, v) => store.set(k, v),
      getItem: k => store.get(k) ?? null,
      removeItem: k => store.delete(k),
    },
  });
  runInContext(script, space);
  return {root, store, move: space.basedMove};
}

function previous() {
  const source = environment();
  source.store.set("based.device", '"A1B2C3D4"');
  source.store.set("based.sync", "never-copy-this");
  source.store.set("based.propertyRecords", "true");
  const bytes = Buffer.alloc(925200);
  bytes.write("/based.sqlite\0");
  bytes.write("SQLite format 3\0", 4096);
  bytes.write("Last page", 925172);
  source.root.file(db).data = bytes;
  source.root.file(asset).data = new Uint8Array([0, 255, 1]);
  source.root.file([pool, opaque, "empty"]);
  return source;
}

async function transfer(source, dest) {
  assert.equal(await dest.move.begin(await source.move.scan()), true);
  for (;;) {
    const raw = await source.move.read();
    if (raw === null) break;
    await dest.move.write(raw);
  }
  return dest.move.finish();
}

test("Copies every pool file and asset without writing credentials or changing the old origin", async () => {
  const old = previous(), dest = environment();
  assert.equal(await transfer(old, dest), true);
  for (const path of [db, asset]) assert.deepEqual(Buffer.from(dest.root.file(path).data), Buffer.from(old.root.file(path).data));
  assert.equal(dest.store.get("based.device"), old.store.get("based.device"));
  assert.equal(dest.store.get("based.propertyRecords"), "true");
  assert.equal(dest.store.has("based.sync"), false);
  assert.equal(old.store.has("based.sync"), true);
  assert.equal(dest.move.state(), "existing");
});

test("No migration into an existing workspace, even if its localStorage was cleared", async () => {
  const old = previous(), dest = environment();
  dest.root.file(asset).data = new Uint8Array([5, 6]);
  assert.equal(await dest.move.begin(await old.move.scan()), false);
  assert.deepEqual(dest.root.file(asset).data, new Uint8Array([5, 6]));
  assert.equal(dest.store.has("based.device"), false);
});

test("An interrupted append resumes without overwriting an existing byte", async () => {
  const old = previous(), dest = environment();
  await dest.move.begin(await old.move.scan());
  await dest.move.write(await old.move.read());
  assert.throws(() => dest.move.finish());
  assert.equal(dest.move.state(), "pending");
  assert.equal(dest.store.has("based.device"), false);
  assert.equal(await transfer(previous(), environment(dest.root, dest.store)), true);
  assert.deepEqual(Buffer.from(dest.root.file(db).data), old.root.file(db).data);
});

test("A different interrupted copy cannot be promoted", async () => {
  const old = previous(), dest = environment();
  await dest.move.begin(await old.move.scan());
  await dest.move.write(await old.move.read());
  dest.root.file(db).data[32] = 1;
  await assert.rejects(transfer(previous(), environment(dest.root, dest.store)));
  assert.equal(dest.store.has("based.device"), false);
  assert.equal(dest.root.file(db).data[32], 1);
});

test("Empty installs skip transfer and corrupt source files are refused", async () => {
  assert.equal(await environment().move.scan(), "");
  const old = previous();
  old.root.file(db).data[4096] = 1;
  await assert.rejects(old.move.scan());
});

test("A partial block with different bytes is left untouched on resume", async () => {
  const dest = environment(), old = previous();
  await dest.move.begin(await old.move.scan());
  const partial = old.root.file(db).data.slice(0, 173);
  partial[32] ^= 1;
  dest.root.file(db).data = new Uint8Array(partial);
  const resumed = environment(dest.root, dest.store);
  await assert.rejects(transfer(previous(), resumed), /Incomplete workspace transfer/);
  assert.equal(dest.root.file(db).data.length, partial.length);
  assert.deepEqual(Buffer.from(dest.root.file(db).data), partial);
  assert.equal(resumed.move.state(), "pending");
});

test("A matching partial block resumes at the first missing byte", async () => {
  const dest = environment(), old = previous();
  await dest.move.begin(await old.move.scan());
  dest.root.file(db).data = old.root.file(db).data.slice(0, 173);
  const resumed = environment(dest.root, dest.store);
  assert.equal(await transfer(previous(), resumed), true);
  assert.deepEqual(Buffer.from(dest.root.file(db).data), old.root.file(db).data);
  assert.equal(resumed.move.state(), "existing");
});
