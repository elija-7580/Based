// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Bild für den Text einer Mail vorbereiten: kleiner rechnen, bis es unter die Grenze je Bild passt. Durch das
// Neuzeichnen fallen auch die Angaben im Foto weg (Ort, Kamera).
import { RICH_IMAGE_CHARS } from "./richText.js";

/** So breit steht ein Bild höchstens in der Mail; gerechnet wird es doppelt so fein. */
const SHOWN = 600;

const dataURL = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error ?? new Error("The image could not be read."));
  r.readAsDataURL(blob);
});

/** `undefined`: kein lesbares Bild, oder es wird nicht klein genug. */
export async function imageForText(file: Blob): Promise<{ src: string; width: number } | undefined> {
  const bitmap = await createImageBitmap(file);
  try {
    const width = Math.min(SHOWN, bitmap.width);
    // Bewegte Bilder bleiben, wie sie sind; neu gezeichnet stünden sie still.
    if (file.type === "image/gif") {
      const src = await dataURL(file);
      return src.length <= RICH_IMAGE_CHARS ? { src, width } : undefined;
    }
    for (const scale of [2, 1.5, 1]) {
      const w = Math.min(bitmap.width, Math.round(SHOWN * scale)), h = Math.max(1, Math.round(bitmap.height * (w / bitmap.width)));
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const draw = canvas.getContext("2d");
      if (!draw) return undefined;
      draw.drawImage(bitmap, 0, 0, w, h);
      // PNG hält Durchsichtiges und Bildschirmfotos scharf; Fotos werden damit zu groß und gehen als JPEG auf Weiß.
      const png = canvas.toDataURL("image/png");
      if (file.type === "image/png" && png.length <= RICH_IMAGE_CHARS) return { src: png, width };
      draw.globalCompositeOperation = "destination-over";
      draw.fillStyle = "white";
      draw.fillRect(0, 0, w, h);
      for (const quality of [0.88, 0.75]) {
        const jpeg = canvas.toDataURL("image/jpeg", quality);
        if (jpeg.length <= RICH_IMAGE_CHARS) return { src: jpeg, width };
      }
    }
    return undefined;
  } finally {
    bitmap.close();
  }
}
