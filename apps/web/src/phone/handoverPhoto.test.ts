// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { MAX_CHAT_IMAGE_BYTES } from "@based/brain";
import { afterEach, expect, it, vi } from "vitest";
import { isPhoto, photoForMessage } from "./handoverPhoto.js";

const file = (name: string, type: string, size = 4) => new File([new Uint8Array(size)], name, { type });
/** Ein Bild dieser Größe; `sizes` sind die Bytes, die der Ersatz-Kodierer der Reihe nach liefert. */
function camera(width: number, height: number, sizes: number[]) {
  const close = vi.fn(), drawn: [number, number, number][] = [];
  const fillRect = vi.fn(), drawImage = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect, drawImage } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done, type, quality) {
    drawn.push([this.width, this.height, quality as number]);
    done(new Blob([new Uint8Array(sizes[drawn.length - 1] ?? 4)], { type: type ?? "" }));
  });
  return { close, drawn, fillRect, drawImage };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("erkennt Fotos am Typ und ohne Typ an der Endung, aber kein SVG", () => {
  expect([file("a.png", "image/png"), file("a.heic", "image/heic"), file("IMG_1.HEIC", ""), file("a.jpg", "")].map(isPhoto)).toEqual([true, true, true, true]);
  expect([file("a.svg", "image/svg+xml"), file("a.svg", ""), file("a.pdf", "application/pdf"), file("a.png", "application/pdf"), undefined].map(isPhoto)).toEqual([false, false, false, false, false]);
});

it("gibt ein passendes PNG oder JPEG unverändert weiter", async () => {
  const { drawn } = camera(4000, 3000, []);
  for (const one of [file("Tafel.png", "image/png"), file("Tafel.jpg", "image/jpeg", MAX_CHAT_IMAGE_BYTES)]) {
    expect(await photoForMessage(one)).toEqual({ file: one, smaller: false });
  }
  expect(drawn).toEqual([]);
});

it("macht aus einem HEIC der Kamera eine kleinere JPEG-Kopie auf weißem Grund", async () => {
  const { drawn, close, fillRect, drawImage } = camera(4032, 3024, [1000]);
  const original = file("IMG_0001.heic", "image/heic");
  const { file: copy, smaller } = await photoForMessage(original);
  expect([copy.name, copy.type, copy.size, smaller]).toEqual(["IMG_0001.jpg", "image/jpeg", 1000, true]);
  expect(drawn).toEqual([[2560, 1920, 0.86]]);
  expect(fillRect.mock.invocationCallOrder[0]!).toBeLessThan(drawImage.mock.invocationCallOrder[0]!);
  expect(close).toHaveBeenCalledTimes(1);
  expect(original.name, "das Original bleibt").toBe("IMG_0001.heic");
});

it("vergrößert nichts und versucht es kleiner, solange die Kopie nicht passt", async () => {
  const big = MAX_CHAT_IMAGE_BYTES + 1;
  const small = camera(800, 600, [10]);
  await photoForMessage(file("klein.webp", "image/webp"));
  expect(small.drawn).toEqual([[800, 600, 0.86]]);
  vi.restoreAllMocks();
  const { drawn } = camera(6000, 4000, [big, big, 10]);
  const { file: copy, smaller } = await photoForMessage(file("Plan.png", "image/png", big));
  expect(drawn.map(([width]) => width)).toEqual([2560, 2048, 1600]);
  expect([copy.name, smaller]).toEqual(["Plan.jpg", true]);
});

it("lässt die Datei, wie sie ist, wenn sie sich nicht lesen lässt oder nie passt", async () => {
  const broken = file("IMG_0002.heic", "image/heic");
  vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("cannot decode"); }));
  expect(await photoForMessage(broken)).toEqual({ file: broken, smaller: false });
  const big = MAX_CHAT_IMAGE_BYTES + 1, { drawn, close } = camera(6000, 4000, [big, big, big, big]);
  expect(await photoForMessage(broken)).toEqual({ file: broken, smaller: false });
  expect(drawn).toHaveLength(4);
  expect(close).toHaveBeenCalledTimes(1);
});
