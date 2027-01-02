// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchSecurityAlerts } from "./securityAlerts.js";

const state = vi.hoisted(() => ({ server: { url: "https://example.invalid", token: "fixture" }, enabled: true }));
vi.mock("./storage.js", () => ({ syncConfig: { get: () => state.server } }));
vi.mock("../inbox/alerts.js", () => ({ desktopAlerts: { get: () => state.enabled } }));
const shown: FakeNotification[] = [];
class FakeNotification {
  static permission = "granted";
  close = vi.fn();
  onclick?: () => Promise<void>;
  constructor(readonly title: string, readonly options?: NotificationOptions) { shown.push(this); }
}
const stop: (() => void)[] = [];
const open = vi.fn();
let ids: string[], allowed: boolean, busy: boolean;
const KEEP = 180000;
const tick = () => vi.advanceTimersByTimeAsync(40000);
/** Lets pending answers through without moving the clock. */
const flush = async () => { for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0); };
/** Jumps like a computer waking up: the time has passed, but no timer ran meanwhile. */
const wake = async (after: number) => {
  vi.setSystemTime(Date.now() + after);
  window.dispatchEvent(new Event("online"));
  await flush();
};
const tags = () => shown.map(x => x.options?.tag);
const claimed = () => Object.keys(JSON.parse(localStorage.getItem("based.security.delivered.v1") ?? "{}") as object);
const watch = () => stop.push(watchSecurityAlerts(state.server, open));
beforeEach(() => {
  vi.useFakeTimers();
  ids = [];
  busy = false;
  allowed = state.enabled = true;
  FakeNotification.permission = "granted";
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal("navigator", { onLine: true, locks: { request: (_key: string, f: () => Promise<void>) => f() } });
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "ok", notices: ids.map(id =>
    ({ id, rule: "access_locked", urgency: "urgent", triggered: 7 })) }, { status: busy ? 503 : allowed ? 200 : 403 })));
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

it("delivers a notice once that arrived during a short server failure", async () => {
  ids.push("5".repeat(64));
  watch(); watch();
  await tick();
  busy = true;
  ids.push("6".repeat(64));
  await tick();
  await tick();
  expect(shown).toHaveLength(0);
  busy = false;
  await tick();
  await tick();
  expect(shown).toHaveLength(1);
});

it("starts silently again after a longer failure and closes what it can no longer confirm", async () => {
  watch();
  await tick();
  ids.push("7".repeat(64));
  await tick();
  busy = true;
  await tick();
  expect(shown[0]!.close).not.toHaveBeenCalled();
  ids.push("8".repeat(64));
  for (let i = 0; i < 3; i++) await tick();
  expect(shown[0]!.close).not.toHaveBeenCalled();
  await tick();
  expect(shown[0]!.close).toHaveBeenCalled();
  busy = false;
  await tick();
  await tick();
  expect(shown).toHaveLength(1);
});

it("closes alerts as soon as a check after a failure finds access revoked", async () => {
  watch();
  await tick();
  ids.push("9".repeat(64));
  await tick();
  busy = true;
  await tick();
  expect(shown[0]!.close).not.toHaveBeenCalled();
  busy = allowed = false;
  ids.push("0".repeat(64));
  await tick();
  expect(shown[0]!.close).toHaveBeenCalled();
  await tick();
  expect(shown).toHaveLength(1);
});

it("tries again when only the check right before delivery fails", async () => {
  watch();
  await tick();
  ids.push("a1".repeat(32));
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementationOnce(answer).mockRejectedValueOnce(new TypeError("network"));
  await tick();
  expect(shown).toHaveLength(0);
  await tick();
  await tick();
  expect(shown).toHaveLength(1);
});

it("delivers the remaining notices when showing one of them fails", async () => {
  watch();
  await tick();
  let broken = true;
  vi.stubGlobal("Notification", class extends FakeNotification {
    constructor(title: string) {
      super(broken ? "failed" : title);
      if (!broken) return;
      broken = false;
      throw new Error("unavailable");
    }
  });
  ids.push("b2".repeat(32), "c3".repeat(32));
  await tick();
  await tick();
  await tick();
  expect(shown.map(x => x.title)).toEqual(["failed", "New security notice in Based"]);
});

const OLD = "d4".repeat(32), GAP = "e5".repeat(32), NEXT = "f6".repeat(32);

describe("after a gap without checks", () => {
  it.each([
    ["just under the limit", KEEP - 1, [GAP]],
    ["exactly at the limit", KEEP, []],
    ["a night asleep", 8 * 3600000, []],
    ["the clock set back", -1, []],
  ])("treats %s by its age, although the first check succeeds", async (_, gap, delivered) => {
    watch();
    await flush();
    ids.push(GAP);
    await wake(gap);
    expect(tags()).toEqual(delivered);
    expect(claimed()).toEqual(delivered);
    // Either way the answer is the new starting point, and the next notice arrives once.
    await tick();
    ids.push(NEXT);
    await tick();
    await tick();
    expect(tags()).toEqual([...delivered, NEXT]);
  });

  it("closes shown alerts and delivers nothing when access was revoked meanwhile", async () => {
    watch();
    await flush();
    ids.push(OLD);
    await tick();
    expect(tags()).toEqual([OLD]);
    ids.push(GAP);
    allowed = false;
    await wake(KEEP);
    expect(shown[0]!.close).toHaveBeenCalled();
    allowed = true;
    await tick();
    await tick();
    expect(tags()).toEqual([OLD]);
  });

  it("closes shown alerts and delivers nothing when the session changed meanwhile", async () => {
    watch();
    await flush();
    ids.push(OLD);
    await tick();
    ids.push(GAP);
    state.server = { ...state.server };
    await wake(KEEP - 1);
    expect(shown[0]!.close).toHaveBeenCalled();
    expect(tags()).toEqual([OLD]);
    expect(claimed()).toEqual([OLD]);
  });
});

type Step = "first answer" | "lock" | "second answer";
const STEPS: Step[] = ["first answer", "lock", "second answer"];

/** Holds the next delivery at one step. The answer itself is only formed once it is let go. */
function hold(step: Step): () => Promise<void> {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const answer = vi.mocked(fetch).getMockImplementation()!;
  const late = async (): Promise<Response> => { await gate; return answer("https://example.invalid"); };
  if (step === "first answer") vi.mocked(fetch).mockImplementationOnce(late);
  if (step === "second answer") vi.mocked(fetch).mockImplementationOnce(answer).mockImplementationOnce(late);
  if (step === "lock") vi.stubGlobal("navigator", { onLine: true, locks: {
    request: async (_key: string, f: () => Promise<void>) => { await gate; await f(); } } });
  return async () => { release(); await flush(); };
}

describe("while a delivery is waiting", () => {
  /** One alert is already on screen and the next notice is stuck at `step`. The last known state is from now. */
  const stuck = async (step: Step) => {
    watch();
    await flush();
    ids.push(OLD);
    await tick();
    expect(tags()).toEqual([OLD]);
    const release = hold(step);
    ids.push(GAP);
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(tags()).toEqual([OLD]);
    return release;
  };

  it.each(STEPS.flatMap(step => [[step, KEEP - 1, [OLD, GAP]], [step, KEEP, [OLD]]] as [Step, number, string[]][]))(
    "counts the wait for the %s of %i ms", async (step, wait, delivered) => {
      const release = await stuck(step);
      vi.setSystemTime(Date.now() + wait);
      await release();
      expect(tags()).toEqual(delivered);
      expect(claimed()).toEqual(delivered);
    });

  it.each(STEPS)("starts again after a wait for the %s that took too long", async step => {
    const release = await stuck(step);
    vi.setSystemTime(Date.now() + KEEP);
    await release();
    await tick();
    await tick();
    expect(tags()).toEqual([OLD]);
    ids.push(NEXT);
    await tick();
    await tick();
    expect(tags()).toEqual([OLD, NEXT]);
  });

  it.each(STEPS)("delivers nothing when access is revoked during the %s", async step => {
    const release = await stuck(step);
    allowed = false;
    await release();
    expect(shown[0]!.close).toHaveBeenCalled();
    expect(tags()).toEqual([OLD]);
    expect(claimed()).toEqual([OLD]);
  });

  it.each(STEPS)("delivers nothing when the session changes during the %s", async step => {
    const release = await stuck(step);
    state.server = { ...state.server };
    await release();
    expect(shown[0]!.close).toHaveBeenCalled();
    expect(tags()).toEqual([OLD]);
    expect(claimed()).toEqual([OLD]);
  });
});

it("opens nothing when the server fails briefly on click and still delivers the next notice", async () => {
  vi.spyOn(window, "focus").mockImplementation(() => undefined);
  watch();
  await flush();
  ids.push(OLD, GAP);
  await tick();
  expect(tags()).toEqual([OLD, GAP]);
  busy = true;
  await shown[0]!.onclick?.();
  expect(open).not.toHaveBeenCalled();
  expect(shown[1]!.close).not.toHaveBeenCalled();
  busy = false;
  ids.push(NEXT);
  await tick();
  expect(tags()).toEqual([OLD, GAP, NEXT]);
  await shown[1]!.onclick?.();
  expect(open).toHaveBeenCalledOnce();
});
