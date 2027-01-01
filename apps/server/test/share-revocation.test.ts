// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import { dbops, keyOf } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { OWNER } from "../src/share.js";
import { auth, startApp } from "./helpers.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0)) await close(); });

async function setup() {
  let now = Date.now();
  const app = await startApp({ nowMillis: () => now });
  cleanup.push(() => app.close());
  const { share, sync } = app;
  const page = app.pages.create({ title: "Sales", markdown: "Team" });
  const db = dbops.createDatabase(sync.store, { parent: "b:" + page, title: "Contacts", sampleRows: 0 });
  const a = dbops.addRow(sync.store, db.databaseID)!;
  const b = dbops.addRow(sync.store, db.databaseID)!;
  const member = (name: string) => {
    const user = share.createUser(name);
    const token = share.issueUserToken(user.id)!;
    return { user, token, principal: share.principal(token)! };
  };
  return { app, share, sync, page, a, b, member, tomorrow: () => { now += 86_400_000; } };
}

it("Abmelden gilt auch für laufende Zugriffe genau dieses Geräts", async () => {
  const { share, sync, a, b, member } = await setup();
  const first = member("Alex"), other = member("Sam");
  const second = share.principal(share.issueUserToken(first.user.id)!)!;
  share.setGrant(first.user.id, a, "edit", OWNER);
  share.setGrant(other.user.id, b, "view", OWNER);
  const row = sync.store.record(keyOf("block", a))!;
  expect(share.canRead(first.principal, row)).toBe(true);
  expect(share.canRead(other.principal, row)).toBe(false);
  share.dropUserTokens(first.user.id, { only: first.token });
  expect(share.canRead(second, row)).toBe(true);
  expect(share.canRead(first.principal, row)).toBe(false);
  expect(share.roots(first.principal)).toEqual([]);
  expect(share.pull(first.principal, sync, 0, 100)).toEqual({ records: [], deletions: [], next: 0, more: false });
  expect(share.snapshot(first.principal, sync).records).toEqual([]);
  expect(share.push(first.principal, sync, { records: [row], deletions: [], stamps: new Map() }))
    .toMatchObject({ rejected: [keyOf("block", a)], newer: [] });
  expect(share.rolePage(second, a)).toBe("edit");
  expect(share.rolePage(other.principal, b)).toBe("view");
});

it("Entzug weckt Sync und lässt die separat freigegebene Zeile bestehen", async () => {
  const { share, sync, page, a, b, member } = await setup();
  const { user, principal } = member("Alex");
  share.setGrant(user.id, page, "edit", OWNER);
  share.setGrant(user.id, a, "view", OWNER);
  const before = sync.seq;
  expect(share.rolePage(principal, a)).toBe("edit");
  share.setGrant(user.id, page, null, OWNER);
  const delta = share.pull(principal, sync, before, 100);
  expect(delta.next).toBeGreaterThan(before);
  expect(delta.deletions.map(d => d.id)).toEqual(expect.arrayContaining([page, b]));
  expect(delta.deletions.map(d => d.id)).not.toContain(a);
  expect(share.rolePage(principal, a)).toBe("view");
  expect(share.rolePage(principal, b)).toBeUndefined();
});

it("bereits aufgelöste Links beachten Rollenwechsel, Rollback, Widerruf und Ablauf im selben Schritt", async () => {
  const { share, page, a, tomorrow } = await setup();
  const { link, secret } = share.createLink("access", page, "edit", OWNER, { expiresInDays: 1 });
  const p = share.principal(secret!)!;
  expect(share.rolePage(p, a)).toBe("edit");
  share.reload();
  share.setLinkRole(link.id, "view", OWNER);
  expect(share.rolePage(p, a)).toBe("view");
  const other = share.principal(share.createLink("access", page, "edit", OWNER).secret!)!;
  if (other.kind !== "link") throw new Error();
  share.revokeLink(other.link.id, OWNER);
  expect(share.rolePage(other, a)).toBeUndefined();
  expect(share.rolePage(p, a)).toBe("view");
  tomorrow();
  expect(share.rolePage(p, a)).toBeUndefined();
});

it.each(["publish", "access"] as const)("ein laufender Download über %s endet beim Widerruf vor dem nächsten Dateiblock", async kind => {
  const { app, share, page, sync } = await setup();
  const bytes = Buffer.alloc(512 * 1024, 42), hash = createHash("sha256").update(bytes).digest("hex");
  const upload = await fetch(app.url + "/sync/v2/asset/" + hash, { method: "PUT", headers: auth, body: bytes });
  expect(upload.status).toBe(200);
  sync.store.transact("Image", tx => tx.put({ kind: "block", data: {
    id: "image", type: "image", parent: "b:" + page, sk: "z0", createdAt: 0, updatedAt: 0,
    props: { asset: { id: hash, name: "test.png", mime: "image/png", size: bytes.length } },
  } }));
  const { link, secret } = share.createLink(kind, page, "view", OWNER);
  const read = share.canReadAsset.bind(share);
  let checks = 0;
  vi.spyOn(share, "canReadAsset").mockImplementation((p, id) => {
    if (++checks === 3) share.revokeLink(link.id, OWNER);
    return read(p, id);
  });
  const response = kind === "publish" ? await fetch(app.url + "/p/" + link.id + "/asset/" + hash)
    : await fetch(app.url + "/sync/v2/asset/" + hash, { headers: { Authorization: "Bearer " + secret, Range: "bytes=0-262143" } });
  expect(response.headers.get("cache-control")).toContain(kind === "publish" ? "no-cache" : "no-store");
  await expect(response.arrayBuffer()).rejects.toThrow();
  expect(checks).toBe(3);
});
