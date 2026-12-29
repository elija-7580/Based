// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Input already passed checkWav or was decoded by Based. Only split canonical PCM.
// Keep every sample, including the quiet frames on either side of each cut.
const BYTES_MS = 32;
const FRAME_MS = 20;
const FRAME = FRAME_MS * BYTES_MS;
const MIN_PAUSE = 1500;
const MIN_SPEECH = 2000;
const MAX_PARTS = 12;

export function languageCuts(wav: Uint8Array): number[] {
  const size = wav.length - 44;
  if (size < 12_000 * BYTES_MS || size % 2) return [];
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  if (view.getUint32(16, true) !== 16 || view.getUint32(36) !== 0x64617461 || view.getUint32(40, true) !== size) return [];
  const cuts: number[] = [];
  let quiet = 0, speech = 0, pending = 0;
  for (let pos = 0; pos + FRAME <= size; pos += FRAME) {
    let energy = 0;
    for (let i = 0; i < FRAME; i += 2) energy += view.getInt16(44 + pos + i, true) ** 2;
    if (energy < (FRAME / 2) * 80 ** 2) { quiet += FRAME_MS; continue; }
    if (quiet >= MIN_PAUSE && speech >= MIN_SPEECH) {
      const mid = pos / BYTES_MS - quiet / 2;
      if (mid - (cuts.at(-1) ?? 0) >= 6000 && size / BYTES_MS - mid >= 4500) {
        pending = mid;
        speech = 0;
      }
    }
    quiet = 0;
    speech += FRAME_MS;
    if (pending && speech >= MIN_SPEECH) {
      cuts.push(pending);
      pending = 0;
      if (cuts.length === MAX_PARTS - 1) break;
    }
  }
  return cuts;
}
