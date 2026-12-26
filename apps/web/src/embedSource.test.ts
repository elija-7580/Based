// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { embedTarget } from "@based/core";
import { playerError, playerSource } from "@based/editor";
import { describe, expect, it } from "vitest";
import { embedSource } from "./embedSource.js";

const video = embedTarget("https://youtu.be/dQw4w9WgXcQ?t=42")!;
const vimeo = embedTarget("https://vimeo.com/76979871")!;

describe("Einbettung je Hülle", () => {
  it("Browser: beim Anbieter direkt", () => expect(embedSource({ phone: false, desktop: false })).toBeUndefined());
  it("Mac-App: YouTube über die Zwischenseite, andere direkt; ohne Zwischenseite kein Rahmen", async () => {
    const mac = embedSource({ phone: false, desktop: true, address: async () => "http://127.0.0.1:5000/youtube/" })!;
    expect(await mac(video)).toBe("http://127.0.0.1:5000/youtube/dQw4w9WgXcQ?start=42");
    expect(await mac(vimeo)).toBe("https://player.vimeo.com/video/76979871");
    expect(await embedSource({ phone: false, desktop: true, address: async () => null })!(video)).toBeUndefined();
  });
  it("iPhone-App: nie ein fremder Rahmen", async () => {
    const phone = embedSource({ phone: true })!;
    expect([await phone(video), await phone(vimeo)]).toEqual([undefined, undefined]);
  });
  it("Player meldet Fehler, anderes zählt nicht", () => {
    expect(playerSource(video)).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42&enablejsapi=1");
    expect(playerSource(vimeo)).toBe(vimeo.src);
    expect(playerError('{"event":"onError","info":153,"channel":"widget","id":1}')).toBe(153);
    for (const other of ['{"event":"onReady","info":null}', "onError", { event: "onError", info: 1 }, "null"]) expect(playerError(other)).toBeUndefined();
  });
});
