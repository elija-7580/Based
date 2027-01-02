// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Foto aus der schnellen Notiz für den Main Agent (Issue #1026). Der Bildweg des Gesprächs nimmt PNG und JPEG bis
// zu einer festen Größe. Kamerafotos sind oft größer oder HEIC: Dann geht eine kleinere Kopie mit, das Original
// bleibt in der Notiz.
import { MAX_CHAT_IMAGE_BYTES } from "@based/brain";

const NAMES = /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp)$/i;
const DIRECT = ["image/png", "image/jpeg"];
/** Längste Seite und Güte, in dieser Reihenfolge, bis es passt. */
const STEPS: readonly (readonly [side: number, quality: number])[] = [[2_560, 0.86], [2_048, 0.8], [1_600, 0.75], [1_200, 0.7]];

export interface MessagePhoto { file: File; /** Es geht eine kleinere Kopie mit, nicht die Datei selbst. */ smaller: boolean }

/** SVG ist Text mit möglichem Skript und kein Foto. */
export const isPhoto = (file: File | undefined): boolean =>
  !!file && (file.type ? file.type.startsWith("image/") && file.type !== "image/svg+xml" : NAMES.test(file.name));

const jpeg = (canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> => new Promise((done) => { canvas.toBlob(done, "image/jpeg", quality); });

async function smaller(bitmap: ImageBitmap, name: string): Promise<File | undefined> {
  for (const [side, quality] of STEPS) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    // Durchsichtiges würde als JPEG schwarz.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await jpeg(canvas, quality);
    if (blob && blob.size <= MAX_CHAT_IMAGE_BYTES) return new File([blob], name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  }
  return undefined;
}

/** Lässt sich das Bild hier nicht lesen, geht die Datei unverändert weiter: Der Bildweg nennt dann selbst, was ihm nicht passt. */
export async function photoForMessage(file: File): Promise<MessagePhoto> {
  if (DIRECT.includes(file.type) && file.size <= MAX_CHAT_IMAGE_BYTES) return { file, smaller: false };
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const copy = await smaller(bitmap, file.name);
    return copy ? { file: copy, smaller: true } : { file, smaller: false };
  } catch {
    return { file, smaller: false };
  } finally {
    bitmap?.close();
  }
}
