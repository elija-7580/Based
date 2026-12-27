// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { ASSET_URL_PREFIX } from "@based/editor";
import { assets } from "../assetBridge.js";
import { paint, PAINT } from "./nativePaint.js";

/** Das Bild einer Quelle als base64, für Seiten, Zeichen, Cover und Karten. */
export async function picture(source: string): Promise<string | null> {
  if (source.startsWith(PAINT)) { const made = await paint(source); return "png" in made ? made.png : null; }
  const files = assets();
  const url = source.startsWith(ASSET_URL_PREFIX) ? await Promise.race([files?.resolveFileUrl(source), new Promise<undefined>((done) => setTimeout(done, 20_000))]) : undefined;
  if (!url) return null;
  const answer = await fetch(url);
  // Auch eine Fehlerseite kann ein Bild sein. Die Hülle behielte es statt des richtigen.
  if (!answer.ok) return null;
  const blob = await answer.blob();
  return new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? null);
    reader.onerror = () => done(null);
    reader.readAsDataURL(blob);
  });
}
