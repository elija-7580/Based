// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createPage } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it } from "vitest";
import { ShareService } from "../src/share.js";
import { SyncService } from "../src/sync.js";

it("keeps unreadable IDs out of guest pulls and reports them to the owner", () => {
  const db = openNodeDatabase();
  const first = new SyncService(db);
  const shared = createPage(first.store, { title: "Shared" });
  const privateID = createPage(first.store, { title: "Private" });
  first.close();
  db.run("UPDATE records SET data = ? WHERE kind = 'block' AND id = ?", [new TextEncoder().encode(JSON.stringify({ id: privateID, type: 7 })), privateID]);
  const sync = new SyncService(db);
  const share = new ShareService(sync.store, sync.persistence);
  try {
    const owner = { kind: "owner" } as const;
    const { link } = share.createLink("access", shared, "view", owner);
    expect(share.pull(owner, sync, 0, 100).unreadable).toEqual([{ kind: "block", id: privateID }]);
    const guest = share.pull({ kind: "link", link }, sync, 0, 100);
    expect(guest.incomplete).toBe(true);
    expect(guest.unreadable).toBeUndefined();
    expect(JSON.stringify(guest)).not.toContain(privateID);
    expect(guest.records.some((r) => r.data.id === shared)).toBe(true);
  } finally {
    share.close();
    sync.close();
    db.close();
  }
});
