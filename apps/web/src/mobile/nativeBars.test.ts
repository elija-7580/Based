// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { readRecording } from "./nativeBars.js";

it("nennt der Hülle den Knopf einer laufenden Aufnahme", () => {
  document.body.innerHTML = `<section class="based-recording" data-tone="live"><span class="based-recording-label">Recording</span><strong class="based-recording-time">0:03</strong><button type="button"><span>Stop</span></button></section>`;
  expect(readRecording()).toEqual({ label: "Recording", time: "0:03", action: "Stop", live: true });
});
