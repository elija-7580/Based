// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { earlyStoreScript } from "../../scripts/early-store.js";
import { takeEarlyWorker } from "./earlyStore.js";

class FakeWorker extends EventTarget {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  constructor(readonly url: string, readonly options: object) { super(); }
}
const at = globalThis as { __basedEarlyStore?: unknown };
afterEach(() => { delete at.__basedEarlyStore; });

/** Das Skript aus der HTML-Seite ausführen. */
async function page(o: { search?: string; hash?: string; device?: string | null; held?: string[]; reload?: boolean; taken?: boolean } = {}) {
  const started: FakeWorker[] = [];
  const timers: (() => void)[] = [];
  const window: { __basedEarlyStore?: unknown } = {};
  runInNewContext(earlyStoreScript("/assets/store.worker-abcdefgh.js"), {
    window, location: { search: o.search ?? "", hash: o.hash ?? "" },
    localStorage: { getItem: () => (o.device === undefined ? '"dev"' : o.device) },
    navigator: { locks: { query: async () => ({ held: (o.held ?? []).map((name) => ({ name })) }) } },
    performance: { getEntriesByType: () => [{ type: o.reload ? "reload" : "navigate" }] },
    setTimeout: (fn: () => void) => { timers.push(fn); },
    Worker: class extends FakeWorker { constructor(u: string, w: object) { super(u, w); started.push(this); } },
  });
  if (o.taken) window.__basedEarlyStore = null;
  await new Promise((r) => setTimeout(r));
  return { started, window, timeUp: () => timers.forEach((f) => f()) };
}

describe("früher Start des Store-Workers", () => {
  it("startet im gewöhnlichen Fenster; nicht für Gäste, Nebenfenster, Teilen-Links, neue Geräte oder neben einem Store-Tab", async () => {
    const { started } = await page();
    expect(started.map((w) => [w.url, w.options])).toEqual([["/assets/store.worker-abcdefgh.js", { type: "module", name: "based-store" }]]);
    for (const o of [{ search: "?guest=0123456789abcdef" }, { search: "?window=page" }, { hash: "#/share/x" }, { device: null }, { held: ["based-store"] }, { taken: true }])
      expect((await page(o)).started, JSON.stringify(o)).toHaveLength(0);
    expect((await page({ held: ["based-store"], reload: true })).started).toHaveLength(1);
    expect((await page({ held: ["based-guest-1"] })).started).toHaveLength(1);
  });

  it("wird genau einmal übernommen, mit allem, was er schon gemeldet hat", async () => {
    const { started, window, timeUp } = await page();
    started[0]!.onmessage!({ data: { type: "boot" } });
    at.__basedEarlyStore = window.__basedEarlyStore;
    const worker = takeEarlyWorker();
    expect(worker).toBe(started[0]);
    const got: unknown[] = [];
    worker!.addEventListener("message", (e) => got.push((e as MessageEvent).data));
    await Promise.resolve();
    expect(got).toEqual([{ type: "boot" }]);
    expect(takeEarlyWorker()).toBeUndefined();
    window.__basedEarlyStore = at.__basedEarlyStore;
    timeUp();
    expect(started[0]!.terminate).not.toHaveBeenCalled();
  });

  it("endet, wenn ihn niemand abholt oder sein Skript nicht lud", async () => {
    const idle = await page();
    idle.timeUp();
    expect(idle.started[0]!.terminate).toHaveBeenCalled();
    expect(idle.window.__basedEarlyStore).toBeNull();
    const broken = await page();
    broken.started[0]!.onerror!();
    at.__basedEarlyStore = broken.window.__basedEarlyStore;
    expect(takeEarlyWorker()).toBeUndefined();
    expect(broken.started[0]!.terminate).toHaveBeenCalled();
  });
});
