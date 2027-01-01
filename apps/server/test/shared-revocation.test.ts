// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { DRIVE_MCP_URL } from "../src/google-drive.js";
import { SharedAccounts } from "../src/shared-accounts.js";

const grant = (accountID: string) => ({ auth: "google" as const, accountID, service: "google-drive", key: "fixture" });
const post = (send: typeof fetch) => send(DRIVE_MCP_URL, { method: "POST", body: "{}" });

it("retires the old transport and its outstanding response when switching Google accounts", async () => {
  const shared = new SharedAccounts({ now: () => 10 });
  let finish!: (value: { status: number; body: string }) => void;
  const reply = new Promise<{ status: number; body: string }>(resolve => { finish = resolve; });
  const relay = vi.fn(async (_input: unknown, _signal: AbortSignal) => reply);
  shared.google = relay;
  shared.putConnection("drive", DRIVE_MCP_URL, grant("first"), "edit");
  const first = shared.putConnection("drive", DRIVE_MCP_URL, grant("first"));
  expect(shared.driveAccess("drive")).toBe("edit");
  const old = shared.fetchFor("drive");
  const pending = post(old);
  const second = shared.putConnection("drive", DRIVE_MCP_URL, grant("second"));
  expect(second.at).toBeGreaterThan(first.at);
  expect(shared.driveAccess("drive")).toBe("off");
  expect(relay.mock.calls[0]![1].aborted).toBe(true);
  finish({ status: 200, body: "old" });
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(post(old)).rejects.toMatchObject({ status: 409 });
  expect(relay).toHaveBeenCalledTimes(1);
  shared.close();
});

it("disconnecting one account cancels only its requests", async () => {
  const signals: AbortSignal[] = [];
  const shared = new SharedAccounts({ fetch: async (_url, init) => {
    signals.push(init!.signal!);
    return new Response(null);
  } });
  for (const id of ["first", "second"]) {
    shared.putConnection(id, DRIVE_MCP_URL, { auth: "none" });
    await post(shared.fetchFor(id));
  }
  shared.removeConnection("first");
  expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
  shared.close();
});

it("retiring AI access does not cancel the personal Drive session or revive an old grant", () => {
  const shared = new SharedAccounts();
  shared.putConnection("drive", DRIVE_MCP_URL, grant("first"), "edit");
  const personal = shared.connectionLifetime("drive"), tools = shared.toolLifetime("drive");
  shared.setDriveAccess("drive", "edit");
  expect(tools.aborted).toBe(false);
  shared.setDriveAccess("drive", "off");
  shared.setDriveAccess("drive", "edit");
  expect(tools.aborted).toBe(true);
  expect(personal.aborted).toBe(false);
  expect(shared.toolLifetime("drive").aborted).toBe(false);
  shared.close();
});
