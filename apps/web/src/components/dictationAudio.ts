// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Dictation has no timestamps to preserve. Keep consonants and the server's
 * language boundaries, but don't ask Whisper to invent text for empty audio. */
export function prepareSpeech(channels: Float32Array[], rate: number) {
  const size = channels[0]?.length ?? 0;
  const frame = Math.max(1, Math.round(rate / 50));
  const pad = Math.round(rate * 0.35);
  const ranges: [number, number][] = [];
  let active = 0, peak = 0;
  for (let from = 0; from < size; from += frame) {
    const to = Math.min(size, from + frame);
    let energy = 0;
    for (let i = from; i < to; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i]!;
      sample /= channels.length;
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
    }
    if (energy < (to - from) * 0.0005 ** 2) continue;
    active += to - from;
    const last = ranges.at(-1);
    if (!last || from - last[1] > 4 * rate) ranges.push([from, to]);
    else last[1] = to;
  }
  if (active < rate * 0.06) return { channels: [new Float32Array(0)], sampleRate: rate };

  // Leave two seconds in long pauses. Cap gain on quiet microphones and never clip.
  const gain = Math.min(6, Math.max(1, 0.8 / peak));
  const mono = new Float32Array(Math.max(size, Math.ceil(rate * 1.1)));
  let written = 0;
  for (const [index, [from, to]] of ranges.entries()) {
    const start = index ? from - rate : Math.max(0, from - pad);
    const end = index < ranges.length - 1 ? to + rate : Math.min(size, to + pad);
    for (let i = start; i < end; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i]!;
      mono[written++] = sample / channels.length * gain;
    }
  }
  // whisper.cpp requires at least one second, even for short answers.
  if (written < rate) mono.fill(0, written, Math.ceil(rate * 1.1));
  return { channels: [mono.subarray(0, written < rate ? Math.ceil(rate * 1.1) : written)], sampleRate: rate };
}
