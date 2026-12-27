// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNotePlayer } from "./notePlayer.js";

/** Ein Ton, dessen Anlaufen der Test entscheidet. */
class Sound { src = ""; paused = true; onplaying?: () => void; onpause?: () => void; onended?: () => void; answers: { yes(): void; no(why?: unknown): void }[] = [];
  constructor() { sounds.push(this); }
  play() { return new Promise<void>((yes, no) => this.answers.push({ yes: () => { this.paused = false; this.onplaying?.(); yes(); }, no: (why = new Error("no")) => no(why) })); }
  pause() { if (!this.paused) { this.paused = true; this.onpause?.(); } } }
let sounds: Sound[], root: Root, player: ReturnType<typeof useNotePlayer>, urls: Set<string>, made = 0;
const file = (name: string) => new File(["x"], name), soon = () => new Promise((done) => setTimeout(done));
/** React zeichnet in einer eigenen Aufgabe. Auf einem vollen Rechner kommt sie erst nach `soon`. */
const shows = (now: unknown) => vi.waitFor(() => expect(player.now).toEqual(now));
let assets: ((v: unknown) => void)[];

beforeEach(() => {
  sounds = []; urls = new Set(); assets = [];
  vi.stubGlobal("Audio", Sound);
  URL.createObjectURL = () => { const url = `blob:${++made}`; urls.add(url); return url; };
  URL.revokeObjectURL = (url) => { urls.delete(url); };
  root = createRoot(document.createElement("div"));
  const client = { assetGet: () => new Promise((done) => assets.push(done)) };
  const Player = () => { player = useNotePlayer(client as never); return null; };
  flushSync(() => root.render(<Player />));
});
afterEach(() => { flushSync(() => root.unmount()); vi.unstubAllGlobals(); });

it("eine späte Absage an A ersetzt nicht die Anzeige von B (P1-033)", async () => {
  void player.toggle("a", file("a"));
  sounds[0]!.answers[0]!.yes();
  sounds[0]!.pause();
  void player.toggle("a", file("a"));
  void player.toggle("b", file("b"));
  sounds[1]!.answers[0]!.yes();
  sounds[0]!.answers[1]!.no();
  await soon();
  await shows({ id: "b", playing: true });
});

it("ein zweiter Tipp beim Laden ist kein Fehler (P1-033)", async () => {
  void player.toggle("a", { id: "x" } as never);
  void player.toggle("a", { id: "x" } as never);
  await soon();
  expect(player.now).toBeUndefined();
  assets[0]!({ ok: true, bytes: new Uint8Array(1) });
  await soon();
  sounds[0]!.answers[0]!.yes();
  await soon();
  await shows({ id: "a", playing: true });
});

it("gibt auch nach einem Fehlstart die Daten frei (P1-046)", async () => {
  for (let i = 0; i < 3; i++) { void player.toggle("a", file("a")); sounds[i]!.answers[0]!.no(); await soon(); }
  await shows({ id: "a", playing: false, failed: true });
  expect(urls.size).toBe(0);
});

it("angehalten, bevor der erste Ton kommt, ist kein Fehler (R1-018)", async () => {
  void player.toggle("a", file("a"));
  sounds[0]!.answers[0]!.no(new DOMException("paused", "AbortError"));
  await soon();
  expect(player.now).toBeUndefined();
  void player.toggle("a", file("a"));
  sounds[0]!.answers[1]!.yes();
  await soon();
  await shows({ id: "a", playing: true });
});
