// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, expect, it, vi } from "vitest";

const id = "20261216-090000-abcd";
const pending = new Set<string>();
vi.mock("../desktop.js", () => ({ isTauri: () => false }));
vi.mock("./reportStore.js", () => ({
  reportsChanged: () => undefined,
  reportStore: async () => ({
    load: async () => ({ bundle: { id, format: "based-bug-report", note: "Offline report" } }),
    queue: async (key: string, on: boolean) => { if (on) pending.add(key); else pending.delete(key); },
    queued: async () => [...pending],
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  pending.clear();
  vi.resetModules();
});

async function start() {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => ({ status: 200, json: async () => ({ ok: true, id }) }));
  vi.stubGlobal("fetch", fetch);
  const { installReportOutbox, sendSaved } = await import("./reportSend.js");
  installReportOutbox({ setTimeout, clearTimeout, addEventListener: vi.fn() } as unknown as Window);
  return { fetch, sendSaved };
}

it("retries a queued report in a live tab after startup, even without an online event", async () => {
  const { fetch, sendSaved } = await start();
  await vi.advanceTimersByTimeAsync(4_000);
  fetch.mockResolvedValueOnce({ status: 503, json: async () => ({ ok: false, id }) });
  expect((await sendSaved(id)).kind).toBe("later");
  expect(pending.has(id)).toBe(true);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(pending.size).toBe(0);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("drains the startup queue, backs off after rate limiting and stops on rejection", async () => {
  const { fetch } = await start();
  pending.add(id);
  fetch.mockResolvedValueOnce({ status: 429, json: async () => ({ ok: false, id }) });
  fetch.mockResolvedValueOnce({ status: 400, json: async () => ({ ok: false, id }) });
  await vi.advanceTimersByTimeAsync(4_000 + 59_999);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(pending.has(id)).toBe(true);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(pending.size).toBe(0);
});
