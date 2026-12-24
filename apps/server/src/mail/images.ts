// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bilder einer Mail über den Based-Server laden (Elijá, 24.12.2026: „ja das halt als funktion einbauen“). Das Gerät
// fragt nie selbst beim Absender an: der Server holt das Bild und gibt es als Daten zurück. Der Absender sieht so nur
// den Server, nicht Adresse, Gerät oder Browser des Lesenden, und es gehen weder Cookies noch eine Herkunftsangabe mit.
// Zählpixel lässt schon die App weg (apps/web/src/mail/body.ts, `remoteImageUrls`), sie werden gar nicht erst geholt.
import { guardedGet, WebError } from "../web-research.js";

export const MAIL_IMAGE_COUNT = 40;
/** Je Bild; größere bleiben aus (die Lesefläche zeigt dann den Alt-Text). */
export const MAIL_IMAGE_BYTES = 2 * 1024 * 1024;
/** Je Antwort insgesamt, vor der Base64-Kodierung. */
export const MAIL_IMAGE_TOTAL = 12 * 1024 * 1024;
const KEEP_MS = 60 * 60 * 1000;
const KEEP_COUNT = 200;
/** Kein SVG: es kann Skripte und Verweise tragen. */
const TYPES = /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/;

export interface LoadedMailImage { url: string; type?: string; data?: string }
type Get = (url: string, o?: { signal?: AbortSignal }) => Promise<{ status: number; contentType: string; body: Buffer }>;

export function mailImageLoader(get: Get = guardedGet, now: () => number = Date.now) {
  const kept = new Map<string, { at: number; type: string; body: Buffer }>();
  async function one(url: string, signal?: AbortSignal): Promise<{ type: string; body: Buffer } | undefined> {
    let u: URL;
    try { u = new URL(url); } catch { return undefined; }
    if (u.protocol !== "https:" || u.username || u.password) return undefined;
    const hit = kept.get(u.href);
    if (hit && now() - hit.at < KEEP_MS) return hit;
    try {
      const res = await get(u.href, signal ? { signal } : {});
      const type = res.contentType.split(";")[0]!.trim().toLowerCase();
      if (res.status !== 200 || !TYPES.test(type) || res.body.length === 0 || res.body.length > MAIL_IMAGE_BYTES) return undefined;
      const entry = { at: now(), type, body: res.body };
      kept.delete(u.href);
      kept.set(u.href, entry);
      while (kept.size > KEEP_COUNT) kept.delete(kept.keys().next().value!);
      return entry;
    } catch (e) {
      if (e instanceof WebError || e instanceof Error) return undefined;
      throw e;
    }
  }
  /** Jede Adresse steht in der Antwort; ohne `data`, wenn das Bild nicht geladen werden konnte oder zu groß ist. */
  return async function load(urls: readonly string[], signal?: AbortSignal): Promise<LoadedMailImage[]> {
    const unique = [...new Set(urls)].slice(0, MAIL_IMAGE_COUNT);
    const got = await Promise.all(unique.map((url) => one(url, signal)));
    let total = 0;
    return unique.map((url, i) => {
      const g = got[i];
      if (!g || total + g.body.length > MAIL_IMAGE_TOTAL) return { url };
      total += g.body.length;
      return { url, type: g.type, data: g.body.toString("base64") };
    });
  };
}
export type MailImageLoader = ReturnType<typeof mailImageLoader>;
