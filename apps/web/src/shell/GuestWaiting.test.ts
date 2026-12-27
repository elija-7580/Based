// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { reachGuestServer, type GuestWaitingView } from "./GuestWaiting.js";

const cfg = { server: "https://x.example", secret: "bdl_s" };
const me = { kind: "link", name: "Link", pages: [{ id: "p1", title: "Wiki", role: "edit" }] };

it("antwortet der Server nicht, steht das da, und es geht von selbst weiter", async () => {
  vi.useFakeTimers();
  try {
    let up = false;
    const shown: GuestWaitingView[] = [], fetcher = vi.fn(async () => { if (!up) throw new TypeError("offline"); return Response.json(me); });
    let got: unknown;
    void reachGuestServer(cfg, (v) => shown.push(v), { fetcher: fetcher as unknown as typeof fetch, events: new EventTarget() }).then((r) => { got = r; });
    await vi.advanceTimersByTimeAsync(0);
    expect(shown.at(-1)).toMatchObject({ away: true, busy: false });
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    up = true;
    shown.at(-1)!.retry(); // „Try again“ wartet die Pause nicht ab
    await vi.advanceTimersByTimeAsync(0);
    expect(got).toEqual(me);
  } finally { vi.useRealTimers(); }
});

it("schweigt die Leitung, steht nach einer Sekunde etwas da; antwortet er gleich, nichts", async () => {
  vi.useFakeTimers();
  try {
    const shown: GuestWaitingView[] = [];
    void reachGuestServer(cfg, (v) => shown.push(v), { fetcher: (() => new Promise(() => {})) as unknown as typeof fetch, events: new EventTarget() });
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown).toMatchObject([{ away: false, busy: true }]);
    const none: GuestWaitingView[] = [];
    expect(await reachGuestServer(cfg, (v) => none.push(v), { fetcher: (async () => Response.json(me)) as unknown as typeof fetch, events: new EventTarget() })).toEqual(me);
    await vi.advanceTimersByTimeAsync(5000);
    expect(none).toEqual([]);
  } finally { vi.useRealTimers(); }
});
