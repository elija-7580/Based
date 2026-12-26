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
