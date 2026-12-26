// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { lazyMeetingHost } from "./lazyHost.js";

const calls: string[] = [];
vi.mock("./host.js", () => ({
  createMeetingHost: () => ({
    subscribe: () => () => undefined,
    start: async () => { calls.push("start"); },
    startOnPage: async () => { calls.push("startOnPage"); return true; },
    stop: async () => { calls.push("stop"); },
    play: () => { calls.push("play"); },
    stopPlayback: () => { calls.push("stopPlayback"); },
  }),
}));
type Start = Parameters<ReturnType<typeof lazyMeetingHost>["start"]>;
const store = {} as Start[0];

describe("Aufnahme, solange der Host noch lädt", () => {
  beforeEach(() => { calls.length = 0; });

  it("Stop vor dem Laden: es beginnt keine Aufnahme mehr, die nächste läuft wieder", async () => {
    const host = lazyMeetingHost({} as StoreClient);
    const first = host.start(store, "m", { systemAudio: false }), onPage = host.startOnPage("p");
    await host.stop();
    await first;
    expect(await onPage).toBe(false);
    expect(calls).toEqual([]);
    expect(await host.startOnPage("p")).toBe(true);
    expect(calls).toEqual(["startOnPage"]);
  });

  it("Abspielen und gleich anhalten: es spielt danach nichts", async () => {
    const host = lazyMeetingHost({} as StoreClient);
    host.play(store, "m", 0);
    host.stopPlayback();
    await host.preload();
    expect(calls).toEqual([]);
    host.play(store, "m", 0);
    await vi.waitFor(() => expect(calls).toEqual(["play"]));
  });
});
