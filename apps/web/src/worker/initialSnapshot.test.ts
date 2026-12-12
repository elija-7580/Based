// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { initialSnapshot, type Source } from "./initialSnapshot.js";

it("shares reads only within one client and area, and retries after failure", async () => {
  const agentSnapshot = vi.fn<Source["agentSnapshot"]>().mockRejectedValue(new Error("offline"));
  const driveSnapshot = vi.fn<Source["driveSnapshot"]>().mockRejectedValue(new Error("offline"));
  const client = { agentSnapshot, driveSnapshot };
  const first = initialSnapshot(client, "agents");
  expect(initialSnapshot(client, "agents")).toBe(first);
  const drive = initialSnapshot(client, "drive");
  const other = initialSnapshot({ ...client }, "agents");
  await Promise.all([first, drive, other].map((p) => expect(p).rejects.toThrow("offline")));
  expect(agentSnapshot).toHaveBeenCalledTimes(2);
  expect(driveSnapshot).toHaveBeenCalledTimes(1);
  await expect(initialSnapshot(client, "agents")).rejects.toThrow("offline");
  expect(agentSnapshot).toHaveBeenCalledTimes(3);
});
