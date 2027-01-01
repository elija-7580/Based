// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchSecurityAlerts } from "./securityAlerts.js";

const state = vi.hoisted(() => ({ server: { url: "https://example.invalid", token: "fixture" }, enabled: true }));
vi.mock("./storage.js", () => ({ syncConfig: { get: () => state.server } }));
vi.mock("../inbox/alerts.js", () => ({ desktopAlerts: { get: () => state.enabled } }));
const shown: FakeNotification[] = [];
class FakeNotification {
  static permission = "granted";
  close = vi.fn();
  onclick?: () => Promise<void>;
  constructor(readonly title: string) { shown.push(this); }
}
const stop: (() => void)[] = [];
const open = vi.fn();
let ids: string[], allowed: boolean;
const tick = () => vi.advanceTimersByTimeAsync(40000);
const watch = () => stop.push(watchSecurityAlerts(state.server, open));
beforeEach(() => {
  vi.useFakeTimers();
  ids = [];
  allowed = state.enabled = true;
  FakeNotification.permission = "granted";
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal("navigator", { onLine: true, locks: { request: (_key: string, f: () => Promise<void>) => f() } });
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "ok", notices: ids.map(id =>
    ({ id, rule: "access_locked", urgency: "urgent", triggered: 7 })) }, { status: allowed ? 200 : 403 })));
});
afterEach(() => {
  stop.splice(0).forEach(f => f());
  shown.length = 0;
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  open.mockClear();
});

it("does not replay the initial snapshot and claims one neutral notification across windows", async () => {
  ids.push("a".repeat(64));
  watch(); watch();
  await tick();
  expect(shown).toHaveLength(0);
  ids.push("b".repeat(64));
  await tick();
  await tick();
  expect(shown.map(x => x.title)).toEqual(["New security notice in Based"]);
  allowed = false;
  await shown[0]!.onclick?.();
  expect(open).not.toHaveBeenCalled();
  await tick();
  expect(shown[0]!.close).toHaveBeenCalled();
});

it("discards offline events and closes outstanding notices after an account switch", async () => {
  watch();
  await tick();
  window.dispatchEvent(new Event("offline"));
  ids.push("c".repeat(64));
  window.dispatchEvent(new Event("online"));
  await tick();
  expect(shown).toHaveLength(0);
  ids.push("d".repeat(64));
  await tick();
  expect(shown).toHaveLength(1);
  state.server = { ...state.server };
  await tick();
  expect(shown[0]!.close).toHaveBeenCalled();
  await shown[0]!.onclick?.();
  expect(open).not.toHaveBeenCalled();
});

it("does not interrupt the foreground or show notifications without permission", async () => {
  watch();
  await tick();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.mocked(document.hasFocus).mockReturnValue(true);
  ids.push("f".repeat(64));
  await tick();
  vi.mocked(document.hasFocus).mockReturnValue(false);
  FakeNotification.permission = "denied";
  ids.push("e".repeat(64));
  await tick();
  expect(shown).toHaveLength(0);
});

it("clears every displayed alert immediately when opening discovers revoked access", async () => {
  watch();
  await tick();
  ids.push("1".repeat(64), "2".repeat(64));
  await tick();
  expect(shown).toHaveLength(2);
  allowed = false;
  await shown[0]!.onclick?.();
  expect(shown[1]!.close).toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it("isolates delivery failure and never replays the failed notification after restart", async () => {
  watch();
  await tick();
  vi.stubGlobal("Notification", class extends FakeNotification {
    constructor() { super("failed"); throw new Error("unavailable"); }
  });
  ids.push("3".repeat(64));
  await tick();
  stop.pop()!();
  vi.stubGlobal("Notification", FakeNotification);
  watch();
  await tick();
  ids.push("4".repeat(64));
  await tick();
  expect(shown.map(x => x.title)).toEqual(["failed", "New security notice in Based"]);
});
