// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { CallPlayer } from "./player.js";

afterEach(() => vi.unstubAllGlobals());

it("Pause während des Ladens: es bleibt still, und ein neuer Start spielt", async () => {
  const play = vi.fn(async () => {});
  vi.stubGlobal("Audio", class { play = play; pause() {} addEventListener() {} removeAttribute() {} });
  const waiting: ((url: string) => void)[] = [];
  const player = new CallPlayer(() => new Promise((r) => waiting.push(r)), [{ role: "microphone", offset: 0, duration: 60, asset: { id: "a", name: "a" } }], 60);
  const started = player.play(5);
  expect(player.getState().loading).toBe(true);
  player.pause();
  waiting[0]!("blob:a");
  await started;
  expect(play).not.toHaveBeenCalled();
  expect(player.getState()).toMatchObject({ playing: false, loading: false, position: 5 });

  player.toggle();
  waiting[1]!("blob:a");
  await vi.waitFor(() => expect(player.getState().playing).toBe(true));
  expect(play).toHaveBeenCalledTimes(1);
});

/** Tonelemente, deren Zeit der Test stellt. */
function sound() {
  const made: (EventTarget & { src: string; currentTime: number; paused: boolean; playbackRate: number })[] = [];
  vi.stubGlobal("Audio", class extends EventTarget {
    currentTime = 0; paused = true; playbackRate = 1;
    constructor(readonly src: string) { super(); made.push(this as never); }
    async play() { this.paused = false; }
    pause() { this.paused = true; }
    removeAttribute() {}
  });
  return made;
}
const track = (role: "microphone" | "system", offset: number, duration: number) => ({ role, offset, duration, asset: { id: role, name: role } });

it("beginnt der Ton der anderen eine Sekunde später, setzt er dort ein (E6-029)", async () => {
  const made = sound();
  const player = new CallPlayer(async (id) => id, [track("microphone", 0, 60), track("system", 1, 59)], 60);
  player.setRate(1.5);
  await player.play(0);
  expect(made.map((a) => a.src)).toEqual(["microphone"]);
  made[0]!.currentTime = 1.2;
  made[0]!.dispatchEvent(new Event("timeupdate"));
  await vi.waitFor(() => expect(made[1]?.paused).toBe(false));
  expect(made[1]).toMatchObject({ src: "system", playbackRate: 1.5 });
  expect(made[1]!.currentTime).toBeCloseTo(0.2);
  player.pause();
  expect(made.every((a) => a.paused)).toBe(true);
});

it("endet das Mikrofon früher, läuft der Ton der anderen weiter (E6-012, E6-029)", async () => {
  const made = sound();
  const player = new CallPlayer(async (id) => id, [track("microphone", 0, 10), track("system", 1, 59)], 60);
  await player.play(0);
  made[0]!.currentTime = 10;
  made[0]!.dispatchEvent(new Event("ended"));
  await vi.waitFor(() => expect(player.getState()).toMatchObject({ playing: true, position: 10 }));
  expect(made.filter((a) => !a.paused).map((a) => [a.src, a.currentTime])).toEqual([["system", 9]]);
});
