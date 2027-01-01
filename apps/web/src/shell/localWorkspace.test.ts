// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { selectedSlot, slots, workspaceAddress, workspaceFiles, workspaceKey, type Slot } from "./localWorkspace.js";

test("the existing solo files stay in place and every store and channel is distinct", () => {
  expect(workspaceFiles(1)).toEqual({ database: "based.sqlite", history: "history.sqlite", ydocs: "ydocs.sqlite", assets: "assets", imports: "based-assets", channel: "based-store" });
  const names = slots.flatMap(slot => Object.values(workspaceFiles(slot)));
  expect(new Set(names).size).toBe(names.length);
  expect(selectedSlot("?workspace=../../other")).toBe(1);
  expect(selectedSlot("?guest=abc&workspace=2")).toBe(2);
  for (const prefix of ["based:unsent:", "based.unsavedJournal."]) {
    expect(workspaceKey(prefix, 2).startsWith(prefix)).toBe(false);
  }
});

async function open(slot: Slot) {
  history.replaceState(null, "", workspaceAddress("/app", slot));
  vi.resetModules();
  const { browserTabsStorage } = await import("./router.js");
  const { deviceNode, startPage, syncConfig } = await import("./storage.js");
  const { guestSearch, leaveGuest } = await import("./guest.js");
  expect(selectedSlot(guestSearch("0123456789abcdef", "page"))).toBe(slot);
  const replace = vi.fn();
  leaveGuest({ pathname: "/app", replace });
  expect(replace).toHaveBeenCalledWith(workspaceAddress("/app", slot));
  const { composerDraft } = await import("./composerDraft.js");
  return { tabs: browserTabsStorage(), guest: browserTabsStorage({ guestID: "guest" }), deviceNode, startPage, syncConfig, draft: composerDraft("same-page") };
}

test("a full navigation isolates tabs, settings, credentials and identical draft scopes, including the return trip", async () => {
  localStorage.setItem("based.device", JSON.stringify("original"));
  localStorage.setItem("based.sync", JSON.stringify({ url: "https://solo.invalid", token: "example" }));
  for (const slot of slots) {
    const w = await open(slot);
    expect(w.deviceNode.get()).toBe(slot === 1 ? "original" : undefined);
    expect(w.tabs.load()).toBeUndefined();
    expect(w.draft.read()).toBe("");
    if (slot !== 1) expect(await w.syncConfig.load()).toBeUndefined();
    w.deviceNode.set("device-" + slot);
    w.startPage.set("page-" + slot);
    w.draft.write("draft-" + slot);
    w.tabs.save({ v: 1, active: String(slot), tabs: [{ id: String(slot), entries: ["home"], index: 0 }] });
    expect(w.guest.load()).toBeUndefined();
  }
  expect(localStorage.getItem("based.sync")).toContain("solo.invalid");
  for (const slot of [3, 1, 2] as const) {
    const w = await open(slot);
    expect(w.tabs.load()?.active).toBe(String(slot));
    expect(w.deviceNode.get()).toBe("device-" + slot);
    expect(w.startPage.get()).toBe("page-" + slot);
    expect(w.draft.read()).toBe("draft-" + slot);
  }
});

test("switch waits for saves and checks for new writes and other tabs before navigation", async () => {
  const local = await import("./localWorkspace.js");
  const open = vi.fn(), notice = vi.fn();
  const next = local.activeSlot === 1 ? 2 : 1;
  let dirty = false;
  const guard = {
    confirm: vi.fn(async () => true), otherTabs: vi.fn(async () => false),
    blocked: () => dirty, flush: vi.fn(async () => {}), notice, open,
  };
  local.installWorkspaceSwitch(guard);
  guard.confirm.mockResolvedValueOnce(false);
  await local.switchWorkspace!(next);
  expect(guard.flush).not.toHaveBeenCalled();
  guard.flush.mockImplementationOnce(async () => { dirty = true; });
  await local.switchWorkspace!(next);
  dirty = false;
  guard.otherTabs.mockResolvedValueOnce(true);
  await local.switchWorkspace!(next);
  guard.flush.mockRejectedValueOnce(new Error("disk full"));
  await local.switchWorkspace!(next);
  expect(notice).toHaveBeenCalledTimes(3);
  expect(open).not.toHaveBeenCalled();
  await Promise.all([local.switchWorkspace!(next), local.switchWorkspace!(next)]);
  expect(open).toHaveBeenCalledExactlyOnceWith(next);
});
