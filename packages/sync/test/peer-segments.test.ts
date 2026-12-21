// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { createPage, renamePage } from "@based/core";
import { FolderSync, openWorkspace, type FolderTarget } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";

it("recovers a dropped write acknowledgement, preserves old segments and progresses in bounded batches", async () => {
  const files = new Map<string, Uint8Array>();
  const target: FolderTarget = {
    async list(dir) {
      return [...new Set([...files.keys()].filter(p => p.startsWith(dir + "/")).map(p => p.slice(dir.length + 1).split("/")[0]!))];
    },
    async write(path, bytes) {
      if (files.has(path)) throw new Error("immutable");
      files.set(path, bytes.slice());
      if (files.size === 1) throw new Error("lost acknowledgement");
    },
    async read(path) { return files.get(path)!; },
  };
  const db = openNodeDatabase(), other = openNodeDatabase();
  const a = openWorkspace(db, { node: "a" }), b = openWorkspace(other, { node: "b" });
  const sender = new FolderSync({ store: a.store, changeLog: a.persistence, target, device: "a", enabled: true, segmentBytes: 1 });
  const receiver = new FolderSync({ store: b.store, target, device: "b", enabled: true });
  try {
    const one = createPage(a.store, { title: "first" });
    await expect(sender.push()).rejects.toThrow(/lost acknowledgement/);
    renamePage(a.store, one, "updated");
    const two = createPage(a.store, { title: "second" });
    for (let i = 0; i < 8; i++) {
      const count = await sender.push();
      if (!count) break;
      expect(count).toBe(1);
    }
    expect((await receiver.pull()).waiting).toBe(0);
    expect(b.store.blocks.get(one)?.text).toBe("updated");
    expect(b.store.blocks.get(two)?.text).toBe("second");
  } finally {
    sender.stop(); receiver.stop(); db.close(); other.close();
  }
});
