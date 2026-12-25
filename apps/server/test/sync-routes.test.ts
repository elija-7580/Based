// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Was an den Wegen /sync/v2/* unter Last hängen blieb (25.12.2026): offene Dateien nach abgebrochenen Downloads und
// unbegrenzt viele Long-Polls eingeladener Personen.
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPage } from "@based/core";
import { auth, protocolHeader, startApp } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

describe("/sync/v2 unter Last", () => {
  it.skipIf(process.platform !== "linux")("ein abgebrochener Download lässt keine Datei offen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-assets-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const app = await startApp({ assetsDir: dir });
    cleanup.push(() => app.close());
    const data = Buffer.alloc(8 * 1024 * 1024, 7), hash = createHash("sha256").update(data).digest("hex");
    for (let at = 0; at < data.length; at += 1 << 20) {
      const r = await fetch(`${app.url}/sync/v2/asset/${hash}?offset=${at}&total=${data.length}`, { method: "PUT", headers: auth, body: data.subarray(at, at + (1 << 20)) });
      expect(r.status).toBeLessThan(300);
    }
    const openFiles = () => readdirSync("/proc/self/fd").filter((fd) => {
      try { return readlinkSync(`/proc/self/fd/${fd}`).includes(hash); } catch { return false; }
    }).length;
    for (let i = 0; i < 5; i++) {
      await new Promise<void>((resolve) => {
        const req = request(`${app.url}/sync/v2/asset/${hash}`, { headers: auth }, (res) => res.once("data", () => { req.destroy(); resolve(); }));
        req.on("error", () => {});
        req.end();
      });
    }
    await expect.poll(openFiles).toBe(0);
    const whole = await fetch(`${app.url}/sync/v2/asset/${hash}`, { headers: auth });
    expect(Buffer.from(await whole.arrayBuffer()).equals(data)).toBe(true);
  });

  it("die Grenze der Long-Polls gilt auch für eine eingeladene Person", async () => {
    let now = Date.now();
    const app = await startApp({ maxWaitsPerClient: 2, nowMillis: () => (now += 1000) });
    cleanup.push(() => app.close());
    const page = createPage(app.sync.store, { title: "Shared" });
    const invite = app.share.createLink("invite", page, "view", { kind: "owner" });
    const token = app.share.acceptInvite(invite.secret!, "Grace").token;
    const wait = () => fetch(`${app.url}/sync/v2/wait?after=${app.sync.seq}&timeout=30`, { headers: { ...protocolHeader(), Authorization: `Bearer ${token}` } }).catch(() => undefined);
    void wait();
    await expect.poll(() => app.sync.waiting).toBe(1);
    void wait();
    await expect.poll(() => app.sync.waiting).toBe(2);
    expect((await wait())?.status).toBe(429);
  });
});
