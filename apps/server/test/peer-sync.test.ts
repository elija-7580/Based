// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPage, deleteForever, renamePage, safeParseRecord } from "@based/core";
import { sha256Hex } from "@based/sync";
import { peerPinnedOnly } from "../src/peer-sync.js";
import { connectPeer } from "../src/peer-transport.js";
import { pair, script } from "./peer-helpers.js";

describe("encrypted Based owner peers", () => {
  it("two live stores converge over mutual TLS, including edits, a file and stamped deletion", async () => {
    const { a, b, local, remote, mac, pc, dir, credentials, start } = await pair();
    const id = createPage(local.sync.store, { title: "private page title" });
    const bytes = Buffer.from("only readable on owner devices");
    const hash = await sha256Hex(new Uint8Array(bytes));
    await local.assets.write(hash, 0, bytes.length, bytes);
    const now = 800_000_000;
    local.sync.store.applyRemote([{ kind: "block", data: { id: "file-1", type: "file", parent: "b:" + id, sk: "a1",
      props: { asset: { id: hash, name: "confidential", size: bytes.length } }, createdAt: now, updatedAt: now,
      stamp: { millis: Date.now(), counter: 0, node: "mac" } } }]);
    for (const r of local.sync.pull(0).records) expect(safeParseRecord(r)).toMatchObject({ ok: true });
    const s = await start(local, { ...mac, ...credentials(a, b), mode: "listen" });
    const c = await start(remote, { ...pc, ...credentials(b, a), mode: "connect" });
    expect(remote.sync.store.blocks.get(id)?.text).toBe("private page title");
    expect(readFileSync(remote.assets.locate(hash)!.path)).toEqual(bytes);
    renamePage(remote.sync.store, id, "second title");
    await c.round();
    await s.round();
    expect(local.sync.store.blocks.get(id)?.text).toBe("second title");
    deleteForever(local.sync.store, [id]);
    await s.round();
    await c.round();
    expect(remote.sync.store.blocks.has(id)).toBe(false);
    for (const name of readdirSync(dir)) {
      const encrypted = readFileSync(join(dir, name));
      expect(encrypted.includes(bytes)).toBe(false);
      expect(encrypted.includes("private page title")).toBe(false);
      expect(encrypted.includes("based-folder-sync")).toBe(false);
    }
  });

  it("can start on a server that has already cleaned up old deletions, and then keeps what the log still needs", async () => {
    const { local, mac, start } = await pair();
    const old = Date.now() - 100 * 86_400_000;
    const block = (id: string, millis: number) => ({ kind: "block" as const, data: { id, type: "page", parent: "w", sk: "a1", text: id, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node: "mac" } } });
    const erase = (id: string) => {
      local.sync.push({ records: [block(id, old - 1)], deletions: [] });
      local.sync.push({ records: [], deletions: [{ kind: "block", id, stamp: { millis: old, counter: 0, node: "mac" } }] });
    };
    erase("before");
    local.sync.compactGradually();
    expect(local.sync.compactGradually()).toBe(1);
    const s = await start(local, { ...mac, mode: "folder" });
    erase("later");
    local.sync.compactGradually();
    expect(local.sync.compactGradually()).toBe(0);
    expect(await s.round()).toMatchObject({ waiting: 0 });
    local.sync.compactGradually();
    expect(local.sync.compactGradually()).toBe(1);
    await expect(s.round()).resolves.toMatchObject({ waiting: 0 });
  });

  it("refuses unknown client and server certificates, unrelated paths and peer writes to our device log", async () => {
    const { base, a, b, local, mac, credentials, start } = await pair();
    const other = join(base, "untrusted");
    execFileSync("bash", [script, other, "join"], { stdio: "pipe" });
    await start(local, { ...mac, ...credentials(a, b), mode: "listen" });
    const connect = (client: string, server: string) => connectPeer(credentials(client, server), new AbortController().signal);
    await expect(connect(other, a).read("manifest")).rejects.toThrow();
    await expect(connect(b, other).read("manifest")).rejects.toThrow();
    const verified = connect(b, a);
    await expect(verified.read("../workspace.key")).rejects.toThrow();
    await expect(verified.write("devices/mac/cursor.json", Buffer.from("x"))).rejects.toThrow();
  });

  it("syncs offline via ciphertext only, retries tampered segments and rejects a different workspace key", async () => {
    const { local, remote, dir, mac, pc, start } = await pair();
    const id = createPage(local.sync.store, { title: "never in the shared folder" });
    await start(local, { ...mac, mode: "folder" });
    const path = join(dir, "mac.000000000001.jsonl");
    const original = readFileSync(path);
    const broken = Buffer.from(original);
    broken[broken.length - 1] = broken[broken.length - 1]! ^ 1;
    writeFileSync(path, broken);
    const client = await start(remote, { ...pc, mode: "folder", dir });
    expect(remote.sync.store.blocks.has(id)).toBe(false);
    writeFileSync(path, original);
    await client.round();
    expect(remote.sync.store.blocks.get(id)?.text).toBe("never in the shared folder");
    await client.stop();
    writeFileSync(pc.keyFile, Buffer.alloc(32));
    await expect(start(remote, { ...pc, mode: "folder", dir })).rejects.toThrow(/authentication/);
  });

  it("validates primary and agent identity before scheduling and binds the primary to encrypted data", async () => {
    const { local, remote, mac, pc, start, base, dir } = await pair();
    await start(local, { ...mac, mode: "folder" });
    const path = join(base, "mac.json");
    expect(peerPinnedOnly(path, "mac", "mac")).toBe(false);
    expect(() => peerPinnedOnly(path, "pc")).toThrow(/BASED_NODE/);
    expect(() => peerPinnedOnly(path, "mac", "pc")).toThrow(/BASED_AGENT_DEVICE_ID/);
    await expect(start(remote, { ...pc, mode: "folder", dir, primary: "pc" })).rejects.toThrow(/authentication/);
    await start(remote, { ...pc, mode: "folder", dir });
    expect(peerPinnedOnly(join(base, "pc.json"), "pc")).toBe(true);
    await expect(start(remote, { ...pc, mode: "folder", dir, ownerOnly: false })).rejects.toThrow(/config/);
  });

  it("resumes its own cursor after reopening and retains a local edit while disconnected", async () => {
    const { local, remote, mac, pc, start, dir } = await pair();
    const id = createPage(local.sync.store, { title: "first" });
    const server = await start(local, { ...mac, mode: "folder" });
    const client = await start(remote, { ...pc, mode: "folder", dir });
    await client.stop();
    renamePage(local.sync.store, id, "a later edit");
    await server.round();
    const other = createPage(remote.sync.store, { title: "offline" });
    await start(remote, { ...pc, mode: "folder", dir });
    await server.round();
    expect(remote.sync.store.blocks.get(id)?.text).toBe("a later edit");
    expect(local.sync.store.blocks.get(other)?.text).toBe("offline");
  });
});
