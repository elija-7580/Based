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

const copyOf = async (original: File) => (await photoForMessage(original))!;
/** Erfundene Angaben, wie sie eine Kamera vor die Bildpunkte schreibt. */
const HIDDEN = "Exif\0\0GPSLatitude 0.0000 GPSLongitude 0.0000 Synthetic Camera 1";
const snapped = (name: string, type: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1]), HIDDEN, new Uint8Array([0xff, 0xd9])], name, { type });
const read = (of: Blob) => new Promise<string>((done, failed) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => failed(new Error("unreadable"));
  reader.readAsText(of);
});

it.each([["Tafel.jpg", "image/jpeg"], ["Tafel.png", "image/png"]])("gibt auch ein passendes Bild nur neu gezeichnet weiter, ohne Ort und Gerät: %s", async (name, type) => {
  const { drawn } = camera(800, 600, [1000]), original = snapped(name, type);
  const { file: copy, smaller } = await copyOf(original);
  expect(copy).not.toBe(original);
  expect([copy.name, copy.type, copy.size, smaller]).toEqual([name, type, 1000, false]);
  expect(drawn).toHaveLength(1);
  expect(await read(copy)).not.toMatch(/Exif|GPS|Synthetic/);
  expect(await read(original), "das Original behält alles").toContain(HIDDEN);
});

it("macht aus einem HEIC der Kamera eine kleinere JPEG-Kopie auf weißem Grund", async () => {
  const { drawn, close, fillRect, drawImage } = camera(4032, 3024, [1000]);
  const original = file("IMG_0001.heic", "image/heic");
  const { file: copy, smaller } = await copyOf(original);
  expect([copy.name, copy.type, copy.size, smaller]).toEqual(["IMG_0001.jpg", "image/jpeg", 1000, true]);
  expect(drawn).toEqual([[2560, 1920, 0.86]]);
  expect(fillRect.mock.invocationCallOrder[0]!).toBeLessThan(drawImage.mock.invocationCallOrder[0]!);
  expect(close).toHaveBeenCalledTimes(1);
  expect(original.name, "das Original bleibt").toBe("IMG_0001.heic");
});

it("vergrößert nichts und versucht es kleiner, solange die Kopie nicht passt", async () => {
  const big = MAX_CHAT_IMAGE_BYTES + 1;
  const small = camera(800, 600, [10]);
  expect((await copyOf(file("klein.webp", "image/webp"))).smaller).toBe(false);
  expect(small.drawn).toEqual([[800, 600, 0.86]]);
  vi.restoreAllMocks();
  const { drawn } = camera(6000, 4000, [big, big, big, 10]);
  const { file: copy, smaller } = await copyOf(file("Plan.png", "image/png", big));
  expect(drawn.map(([width, , quality]) => [width, quality]), "erst als PNG, dann als JPEG").toEqual([[2560, undefined], [2560, 0.86], [2048, 0.8], [1600, 0.75]]);
  expect([copy.name, copy.type, smaller]).toEqual(["Plan.jpg", "image/jpeg", true]);
});

it("gibt nichts weiter, auch nicht das Original, wenn keine Kopie entsteht", async () => {
  const photo = file("IMG_0002.jpg", "image/jpeg");
  vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("cannot decode"); }));
  expect(await photoForMessage(photo), "nicht lesbar").toBeUndefined();
  const big = MAX_CHAT_IMAGE_BYTES + 1, { drawn, close } = camera(6000, 4000, [big, big, big, big, big]);
  expect(await photoForMessage(photo), "nie klein genug").toBeUndefined();
  expect(drawn).toHaveLength(4);
  expect(close).toHaveBeenCalledTimes(1);
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => { done(new Blob(["x"], { type: "image/png" })); });
  expect(await photoForMessage(photo), "ein anderes Format als verlangt").toBeUndefined();
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => { done(null); });
  expect(await photoForMessage(photo), "nichts kodiert").toBeUndefined();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
  expect(await photoForMessage(photo), "keine Zeichenfläche").toBeUndefined();
});
