// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Standbild einer selbst gebauten Ansicht (26.12.2026). Skripte aus einer Antwort laufen nur in der geöffneten Vorschau.
// Hat ein Mensch sie geöffnet, reicht ihr Rahmen das fertige Bild der Seite heraus (Markup ohne Skripte, Zeichenflächen als
// Bilder); im Chat steht danach genau das, was rechts zu sehen war. Nur im Speicher, nie gesichert.

export interface Still { html: string; width: number; height: number }

const HTML_MAX = 4_000_000;
const KEPT = 12;
const stills = new Map<string, Still>();
const listeners = new Set<() => void>();

export const subscribeStills = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const stillOf = (source: string): Still | undefined => stills.get(source);

/** Was der Rahmen meldet, ist fremd: nur ein begrenzter Text mit vernünftigen Maßen gilt. */
export function parseStill(data: unknown, ticket: string): Still | undefined {
  if (!data || typeof data !== "object" || (data as { based?: unknown }).based !== "still" || (data as { ticket?: unknown }).ticket !== ticket) return undefined;
  const { html, width, height } = data as Record<string, unknown>;
  const size = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 80 && n <= 6000;
  return typeof html === "string" && html.length > 0 && html.length <= HTML_MAX && size(width) && size(height) ? { html, width, height } : undefined;
}

export function keepStill(source: string, still: Still) {
  stills.delete(source);
  stills.set(source, still);
  while (stills.size > KEPT) stills.delete(stills.keys().next().value!);
  for (const fn of listeners) fn();
}

/** `ticket` gehört zu genau diesem Laden: Ein Bild der vorigen Fassung, das noch unterwegs ist, zählt nicht. Läuft im Rahmen der Vorschau: einmal, wenn die Seite steht, und noch einmal, wenn Bewegungen zur Ruhe gekommen sind. */
export const stillScript = (ticket: string) => '<script>{const still=()=>{try{const root=document.documentElement,copy=root.cloneNode(true),live=document.querySelectorAll("canvas");' +
  'copy.querySelectorAll("canvas").forEach((c,i)=>{const at=live[i].getBoundingClientRect(),img=document.createElement("img");img.id=c.id;img.className=c.className;' +
  'img.style.cssText=c.style.cssText;img.style.width=live[i].offsetWidth+"px";img.style.height=live[i].offsetHeight+"px";img.style.maxWidth=img.style.maxHeight="none";if(at.width&&at.height)img.src=live[i].toDataURL("image/webp",0.8);c.replaceWith(img)});' +
  'copy.querySelectorAll("script,iframe,object,embed,link,base,meta[http-equiv]").forEach(e=>e.remove());' +
  'parent.postMessage({based:"still",ticket:' + JSON.stringify(ticket) + ',html:copy.outerHTML,width:innerWidth,height:innerHeight},"*")}catch{}};' +
  'addEventListener("load",()=>{setTimeout(still,600);setTimeout(still,3000)})}</script>';
