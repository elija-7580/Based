// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPage, deleteForever, renamePage } from "@based/core";
import { sha256Hex } from "@based/sync";
import { describe, expect, it } from "vitest";
import { peerPinnedOnly } from "../src/peer-sync.js";
import { connectPeer } from "../src/peer-transport.js";
import { startApp } from "./helpers.js";
import { pair, script } from "./peer-helpers.js";

async function group() {
  const p = await pair();
  const c = join(p.base, "c");
  execFileSync("bash", [script, c, "join"], { stdio: "pipe" });
  const keyFile = join(c, "workspace.key");
  copyFileSync(p.mac.keyFile, keyFile);
  const devices = ["mac", "pc", "linux"];
  const shared = { devices, primary: "linux", space: p.mac.space, intervalMs: p.mac.intervalMs, ownerOnly: true };
  const mac = { ...shared, dir: p.dir, initialize: true, device: "mac", keyFile: p.mac.keyFile };
  const pc = { ...shared, device: "pc", keyFile: p.pc.keyFile, devices: devices.toReversed() };
  const linux = { ...shared, device: "linux", keyFile };
  const { peerCert, ...address } = p.credentials(p.a, p.b);
  const listener = { ...mac, ...address, mode: "listen", peerCerts: { pc: peerCert, linux: join(c, "public.pem") } };
  return { ...p, c, mac, pc, linux, listener };
}

describe("owner group with one primary", () => {
  it.each(["direct", "folder"])("converges across three stores and transfers attachments via %s", async mode => {
    const { local, remote, mac, pc, linux, listener, start, credentials, a, b, c, dir, base } = await group();
    const third = await startApp({ node: "linux", scheduleEvery: false });
    try {
      const page = createPage(local.sync.store, { title: "Initial page" });
      const second = createPage(remote.sync.store, { title: "From PC" });
      const title = createPage(third.sync.store, { title: "From Linux" });
      const bytes = Buffer.from("sample asset contents");
      const hash = await sha256Hex(new Uint8Array(bytes));
      await remote.assets.write(hash, 0, bytes.length, bytes);
      remote.sync.store.applyRemote([{ kind: "block", data: { id: "group-file", type: "file", parent: "b:" + second, sk: "a1",
        props: { asset: { id: hash, name: "demo", size: bytes.length } }, createdAt: 800_000_000, updatedAt: 800_000_000,
        stamp: { millis: Date.now(), counter: 0, node: "pc" } } }]);
      const direct = mode === "direct";
      const one = await start(local, direct ? listener : { ...mac, mode });
      const two = await start(remote, direct ? { ...pc, mode: "connect", ...credentials(b, a) } : { ...pc, mode, dir });
      const three = await start(third, direct ? { ...linux, mode: "connect", ...credentials(c, a) } : { ...linux, mode, dir });
      expect(["mac", "pc", "linux"].filter(id => !peerPinnedOnly(join(base, id + ".json"), id))).toEqual(["linux"]);
      await one.round();
      await two.round();
      renamePage(third.sync.store, page, "From third");
      deleteForever(third.sync.store, [title]);
      await three.round();
      await one.round();
      await two.round();
      for (const app of [local, remote, third]) {
        expect(app.sync.store.blocks.get(page)?.text).toBe("From third");
        expect(app.sync.store.blocks.get(second)?.text).toBe("From PC");
        expect(app.sync.store.blocks.has(title)).toBe(false);
        expect(readFileSync(app.assets.locate(hash)!.path)).toEqual(bytes);
      }
      await three.stop();
      if (direct) {
        const client = connectPeer(credentials(b, a), new AbortController().signal);
        await expect(client.write("devices/linux/cursor.json", Buffer.from("x"))).rejects.toThrow(/rejected/);
        await expect(client.write("devices/mac/000000000045.jsonl", Buffer.from("x"))).rejects.toThrow(/rejected/);
      }
    } finally { await third.close(); }
  }, 20_000);

  it("accepts eight members with exactly one scheduling primary and rejects a ninth", async () => {
    const { base, mac } = await group();
    const file = join(base, "eight.json");
    const devices = ["mac", "pc", "linux", "air", "pro", "work", "office", "nas"];
    const pinned = (device: string) => {
      writeFileSync(file, JSON.stringify({ ...mac, mode: "folder", devices, device }));
      return peerPinnedOnly(file, device);
    };
    expect(devices.filter(d => !pinned(d))).toEqual(["linux"]);
    devices.push("guest");
    expect(() => pinned("mac")).toThrow(/config/);
  });

  it("rejects ambiguous rosters, missing pins, reused certificates and a modified roster", async () => {
    const { local, remote, mac, pc, dir, listener, start } = await group();
    await expect(start(local, { ...mac, mode: "folder", devices: ["mac", "pc", "pc"] })).rejects.toThrow(/roster/);
    await expect(start(local, { ...listener, primary: undefined })).rejects.toThrow(/primary/);
    await expect(start(local, { ...listener, peerCerts: { pc: listener.peerCerts.pc } })).rejects.toThrow(/Pin every/);
    await expect(start(local, { ...listener, peerCerts: { pc: listener.peerCerts.pc, linux: listener.peerCerts.pc } })).rejects.toThrow(/different peer/);
    await start(local, { ...mac, mode: "folder" });
    await expect(start(remote, { ...pc, dir, mode: "folder", devices: ["linux", "pc", "extra"] })).rejects.toThrow(/authentication/);
  });
});
