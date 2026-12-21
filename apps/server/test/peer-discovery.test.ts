// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startPeerDiscovery } from "../src/peer-discovery.js";
import { createPage } from "@based/core";
import { pair } from "./peer-helpers.js";

it("discovers a pre-paired private listener without disclosing a roster and rejects unrelated workspaces", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-discovery-"));
  const keyFile = join(dir, "key");
  writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
  const settings = { keyFile, space: randomBytes(16).toString("hex"), port: 9443 };
  const listener = startPeerDiscovery({ ...settings, mode: "listen", host: "127.0.0.1" });
  const client = startPeerDiscovery({ ...settings, mode: "connect" });
  const foreign = startPeerDiscovery({ ...settings, mode: "connect", space: "f".repeat(32) });
  try {
    await expect(Promise.all([client.resolve(), client.resolve()])).resolves.toEqual(["127.0.0.1", "127.0.0.1"]);
    await expect(client.resolve()).resolves.toBe("127.0.0.1");
    await expect(foreign.resolve()).rejects.toThrow("unavailable");
    const waiting = foreign.resolve();
    foreign.stop();
    await expect(waiting).rejects.toThrow();
    client.stop();
    await expect(client.resolve()).rejects.toThrow();
    for (const host of ["8.8.8.8", "0.0.0.0", "169.254.169.254", "::1"]) {
      expect(() => startPeerDiscovery({ ...settings, mode: "listen", host })).toThrow("private IPv4");
    }
  } finally {
    listener.stop();
    foreign.stop();
    client.stop();
    rmSync(dir, { recursive: true });
  }
});

it("finds a paired server with no saved address, then syncs over pinned TLS", async () => {
  const { mac, pc, a, b, credentials, local, remote, start } = await pair();
  const page = createPage(local.sync.store, { title: "Discovered workspace" });
  await start(local, { ...mac, mode: "listen", ...credentials(a, b), discover: true });
  await start(remote, { ...pc, mode: "connect", ...credentials(b, a), host: undefined, discover: true });
  expect(remote.sync.store.blocks.get(page)?.text).toBe("Discovered workspace");
}, 12_000);
