// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Foto aus der schnellen Notiz für den Main Agent (Issue #1026). In der Datei einer Kamera steht mehr als das Bild:
// Aufnahmeort, Zeit, Gerät, oft ein Vorschaubild. Deshalb geht nie die Datei selbst mit, sondern immer eine neu gezeichnete
// Kopie, in der nur die Bildpunkte stehen. Das Original bleibt in der Notiz. Der Bildweg des Gesprächs nimmt PNG und JPEG
// bis zu einer festen Größe: Was größer oder HEIC ist, wird dabei kleiner.
import { MAX_CHAT_IMAGE_BYTES } from "@based/brain";

const NAMES = /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp)$/i;
type Try = readonly [side: number, type: "image/png" | "image/jpeg", quality?: number];
/** Längste Seite, Format und Güte, in dieser Reihenfolge, bis es passt. */
const AS_JPEG: readonly Try[] = [[2_560, "image/jpeg", 0.86], [2_048, "image/jpeg", 0.8], [1_600, "image/jpeg", 0.75], [1_200, "image/jpeg", 0.7]];
/** Ein Bildschirmfoto bleibt als PNG scharf, solange es passt. */
const AS_PNG: readonly Try[] = [[2_560, "image/png"], ...AS_JPEG];

export interface MessagePhoto { file: File; /** Die Kopie hat weniger Bildpunkte als das Original. */ smaller: boolean }

/** SVG ist Text mit möglichem Skript und kein Foto. */
export const isPhoto = (file: File | undefined): boolean =>
  !!file && (file.type ? file.type.startsWith("image/") && file.type !== "image/svg+xml" : NAMES.test(file.name));

const encoded = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> => new Promise((done) => { canvas.toBlob(done, type, quality); });

async function redrawn(bitmap: ImageBitmap, name: string, tries: readonly Try[]): Promise<MessagePhoto | undefined> {
  for (const [side, type, quality] of tries) {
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
    const blob = await encoded(canvas, type, quality);
    if (blob?.type !== type || blob.size > MAX_CHAT_IMAGE_BYTES) continue;
    return { file: new File([blob], name.replace(/\.[^.]+$/, "") + (type === "image/png" ? ".png" : ".jpg"), { type }), smaller: scale < 1 };
  }
  return undefined;
}

/** `undefined`: Hier entsteht keine Kopie ohne verborgene Angaben. Der Aufrufer schickt dann nichts, auch nicht das Original. */
export async function photoForMessage(file: File): Promise<MessagePhoto | undefined> {
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    return await redrawn(bitmap, file.name, file.type === "image/png" ? AS_PNG : AS_JPEG);
  } catch {
    return undefined;
  } finally {
    bitmap?.close();
  }
}
