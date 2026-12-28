// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-226: welche Spuren eine Stelle im Meeting abspielt.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MeetingPlayer, pieceAfter, soundBlob, tracksAt } from "./player.js";

const t = (role: "microphone" | "system", offset: number, duration: number, id: string) => ({ role, offset, duration, asset: { id, name: id } });

describe("tracksAt", () => {
  const tracks = [t("microphone", 0, 60, "m1"), t("system", 0, 60, "s1"), t("microphone", 60, 30, "m2")];
  it("alle Spuren der Aufnahme, in die die Stelle fällt", () => {
    expect(tracksAt(tracks, 12).map((x) => x.asset.id)).toEqual(["m1", "s1"]);
    expect(tracksAt(tracks, 75).map((x) => x.asset.id)).toEqual(["m2"]);
  });
  it("hinter dem Ende: die letzte Aufnahme davor; ohne Spuren nichts", () => {
    expect(tracksAt(tracks, 200).map((x) => x.asset.id)).toEqual(["m2"]);
    expect(tracksAt([], 3)).toEqual([]);
  });
  // Eine Stunde: ein Mikrofon, der Ton der anderen in mehreren Dateien
  const long = [t("system", 0, 900, "s1"), t("microphone", 0, 2700, "m"), t("system", 900, 900, "s2"), t("system", 1800, 899.6, "s3")];
  it("langer Systemton: das Mikrofon führt, dazu die Datei der Stelle, an der Naht nur die neue", () => {
    const ids = (s: number) => tracksAt(long, s).map((x) => x.asset.id);
    expect([ids(10), ids(900.2), ids(2000), ids(2705)]).toEqual([["m", "s1"], ["m", "s2"], ["m", "s3"], ["m", "s3"]]);
  });
  it("nach einer Datei folgt die nächste derselben Spur, aber nur innerhalb der Aufnahme", () => {
    const [s1, m, s2, s3] = long as [typeof long[0], typeof long[0], typeof long[0], typeof long[0]];
    expect([pieceAfter(long, s1, m), pieceAfter(long, s2, m), pieceAfter(long, s3, m)]).toEqual([s2, s3, undefined]);
    // eine zweite Aufnahme danach gehört nicht dazu
    expect(pieceAfter([...tracks, t("system", 60, 30, "s2")], tracks[1]!, tracks[0]!)).toBeUndefined();
  });
});

describe("Wiedergabe", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("ist am Ende wieder am Anfang, und ein Fehler bleibt stehen", async () => {
    const heard: Record<string, () => void> = {};
    let play = async () => {};
    vi.stubGlobal("Audio", class { play = () => play(); pause() {} addEventListener(name: string, on: () => void) { heard[name] = on; } removeAttribute() {} });
    const player = new MeetingPlayer({ url: async () => "blob:a" }, () => {}), tracks = [t("microphone", 0, 12, "m")];
    await player.play("m", tracks, 0);
    expect(player.playback).toMatchObject({ playing: true });
    heard.ended!();
    expect(player.playback).toBeUndefined();
    play = async () => { throw new Error("The operation is not supported."); };
    await player.play("m", tracks, 0);
    expect(player.playback).toMatchObject({ playing: false, error: "Can't play the recording: The operation is not supported." });
  });
  it("sagt WebKit, was für Ton es ist (F114)", () => {
    const bytes = (...b: (number | string)[]) => new Uint8Array(b.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x]))).buffer;
    expect([bytes(0, 0, 0, 28, "ftypiso5"), bytes(0x1a, 0x45, 0xdf, 0xa3), bytes("RIFF", 0, 0, 0, 0, "WAVE"), bytes(1, 2, 3)].map((b) => soundBlob(b).type)).toEqual(["audio/mp4", "audio/webm", "audio/wav", ""]);
  });
});
