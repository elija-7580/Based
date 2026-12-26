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
/** Der Speicher zählt Bytes, nicht nur Einträge. */
const KEEP_BYTES = 64 * 1024 * 1024;
/** So viele Bilder holt der Server gleichzeitig. */
const AT_ONCE = 6;
/** Kein SVG: es kann Skripte und Verweise tragen. */
const TYPES = /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/;

export interface LoadedMailImage { url: string; type?: string; data?: string }
type Get = (url: string, o?: { signal?: AbortSignal }) => Promise<{ url?: string; status: number; contentType: string; body: Buffer; truncated?: boolean }>;

/** Kein Schritt der Kette geht unverschlüsselt hinaus: `guardedGet` prüft vor jeder Umleitung. */
const httpsGet: Get = (url, o) => guardedGet(url, { ...o, httpsOnly: true });

export function mailImageLoader(get: Get = httpsGet, now: () => number = Date.now) {
  const kept = new Map<string, { at: number; type: string; body: Buffer }>();
  let keptBytes = 0;
  const forget = (key: string) => { const old = kept.get(key); if (old) { keptBytes -= old.body.length; kept.delete(key); } };
  async function one(url: string, signal?: AbortSignal): Promise<{ type: string; body: Buffer } | undefined> {
    let u: URL;
    try { u = new URL(url); } catch { return undefined; }
    if (u.protocol !== "https:" || u.username || u.password) return undefined;
    const hit = kept.get(u.href);
    if (hit && now() - hit.at < KEEP_MS) return hit;
    try {
      const res = await get(u.href, signal ? { signal } : {});
      const type = res.contentType.split(";")[0]!.trim().toLowerCase();
      // Auch nach Umleitungen muss die Adresse https sein.
      if (res.url !== undefined && !/^https:/i.test(res.url)) return undefined;
      if (res.status !== 200 || res.truncated || !TYPES.test(type) || res.body.length === 0 || res.body.length > MAIL_IMAGE_BYTES) return undefined;
      const entry = { at: now(), type, body: res.body };
      forget(u.href);
      kept.set(u.href, entry);
      keptBytes += entry.body.length;
      while (kept.size > KEEP_COUNT || keptBytes > KEEP_BYTES) forget(kept.keys().next().value!);
      return entry;
    } catch (e) {
      if (e instanceof WebError || e instanceof Error) return undefined;
      throw e;
    }
  }
  /** Jede Adresse steht in der Antwort; ohne `data`, wenn das Bild nicht geladen werden konnte oder zu groß ist. */
  return async function load(urls: readonly string[], signal?: AbortSignal): Promise<LoadedMailImage[]> {
    const unique = [...new Set(urls)].slice(0, MAIL_IMAGE_COUNT);
    const got: Awaited<ReturnType<typeof one>>[] = new Array(unique.length);
    let next = 0;
    let loaded = 0;
    // Wenige zugleich, und nichts mehr, sobald die Antwort voll ist.
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, unique.length) }, async () => {
      while (next < unique.length && loaded < MAIL_IMAGE_TOTAL) {
        const i = next++;
        got[i] = await one(unique[i]!, signal);
        loaded += got[i]?.body.length ?? 0;
      }
    }));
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
