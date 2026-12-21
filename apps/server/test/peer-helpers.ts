// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect } from "vitest";
import type { AppOptions } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { startPeerSync } from "../src/peer-sync.js";
import { startApp } from "./helpers.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

async function port() {
  const s = createServer();
  await new Promise<void>(resolve => s.listen(0, "127.0.0.1", resolve));
  const p = (s.address() as { port: number }).port;
  await new Promise<void>(resolve => s.close(() => resolve()));
  return p;
}

export const script = fileURLToPath(new URL("../../../scripts/peer-identity.sh", import.meta.url));
export async function pair(first: Partial<AppOptions> = {}, second: Partial<AppOptions> = {}) {
  const base = mkdtempSync(join(tmpdir(), "based-peers-"));
  cleanup.push(() => rmSync(base, { force: true, recursive: true }));
  const a = join(base, "a"), b = join(base, "b");
  execFileSync("bash", [script, a, "new"], { stdio: "pipe" });
  execFileSync("bash", [script, b, "join"], { stdio: "pipe" });
  copyFileSync(join(a, "workspace.key"), join(b, "workspace.key"));
  const space = readFileSync(join(a, "space"), "utf8").trim();
  const dir = join(a, "log");
  const local = await startApp({ scheduleEvery: false, ...first, node: "mac" });
  cleanup.push(() => local.close());
  const remote = await startApp({ scheduleEvery: false, ...second, node: "pc" });
  cleanup.push(() => remote.close());
  const address = { host: "127.0.0.1", port: await port() };
  const credentials = (self: string, other: string) => ({
    ...address, privateKey: join(self, "tls.key"), cert: join(self, "public.pem"), peerCert: join(other, "public.pem"),
  });
  const common = { space, ownerOnly: true, intervalMs: 3_600_000 };
  const mac = { ...common, device: "mac", peer: "pc", keyFile: join(a, "workspace.key"), dir, initialize: true };
  const pc = { ...common, device: "pc", peer: "mac", keyFile: join(b, "workspace.key") };
  const start = async (app: typeof local, config: object) => {
    const file = join(base, app.sync.store.clock.node + ".json");
    writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
    const service = await startPeerSync(app, file, silentLogger);
    cleanup.push(() => service.stop());
    const r = await service.round();
    if ("mode" in config && config.mode !== "folder") expect(r).toMatchObject({ waiting: 0 });
    return service;
  };
  return { base, a, b, dir, local, remote, mac, pc, credentials, start };
}
