// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { prepareSpeech } from "./dictationAudio.js";

it("keeps both phrases, boosts quiet speech and preserves a language break", () => {
  const audio = new Float32Array(16000 * 15);
  audio.fill(0.02, 16000, 32000);
  audio.fill(-0.02, 16000 * 12, 16000 * 13);
  const out = prepareSpeech([audio], 16000).channels[0]!;
  expect(out.length).toBe(16000 * 4.7);
  expect(out[5600]).toBeCloseTo(0.12);
  expect(out[5600 + 16000 * 3]).toBeCloseTo(-0.12);
});

it("pads a short answer without clipping and ignores isolated clicks", () => {
  const audio = new Float32Array(8000);
  audio[40] = 1;
  expect(prepareSpeech([audio], 16000).channels[0]).toHaveLength(0);
  audio.fill(-0.9, 400, 4000);
  const out = prepareSpeech([audio], 16000).channels[0]!;
  expect(out.length).toBeGreaterThan(16000);
  expect(out[400]).toBeCloseTo(-0.9);
  expect(out.at(-1)).toBe(0);
});
