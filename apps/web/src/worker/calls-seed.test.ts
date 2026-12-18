// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, vi } from "vitest";
import { callsRequest, listCalls } from "./calls.js";

it.each([0, 1, 19, 20, 60])("keeps the newest example today at local midnight + %i minutes", minutes => {
  const midnight = new Date(2026, 11, 18).getTime();
  const now = midnight + minutes * 60_000;
  const db = openNodeDatabase();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const { store } = openWorkspace(db);
    callsRequest(store, { op: "seed", count: 2 });
    const rows = listCalls(store);
    expect(rows[0]!.atMs).toBe(midnight + Math.max(0, minutes - 20) * 60_000);
    expect(rows[1]!.atMs).toBe(now - 20 * 60_000 - 7 * 3_600_000);
  } finally {
    clock.mockRestore();
    db.close();
  }
});
