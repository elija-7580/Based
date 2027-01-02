// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Hilfen für die Prüfungen „⌘ lange halten“ (e2e/key-hints.spec.ts): halten, loslassen, und die drei Messungen der Regel
// aus docs/design/elements.md – im Ruhezustand keine Kappe an einem Knopf, beim Halten verschiebt sich nichts, und keine
// Kappe ist abgeschnitten oder liegt über dem Wort eines Nachbarknopfs.

import { expect, type Page } from "@playwright/test";

/** Wie die App (shell/keyHints.ts): auf Apple ⌘, sonst Strg. Playwright-WebKit meldet sich als Mac. */
export const holdModifier = (page: Page) =>
  page.evaluate(() => (/Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control"));

export const keysShown = (page: Page) => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"));

/** ⌘ (Strg) drücken und halten, bis die Kappen stehen. Gibt die gehaltene Taste zurück (für `release`). */
export async function hold(page: Page): Promise<string> {
  const mod = await holdModifier(page);
  await page.keyboard.down(mod);
  await expect.poll(() => keysShown(page), { timeout: 3000 }).toBe(true);
  // Einblenden (duration-fast) abwarten: gemessen und fotografiert wird der Endzustand.
  await page.waitForTimeout(200);
  return mod;
}

export async function release(page: Page, mod: string) {
  await page.keyboard.up(mod);
  await expect.poll(() => keysShown(page)).toBe(false);
}

/** Sichtbare Kappen an Knöpfen (nicht in Menüs, nicht im Design-Kit, das sie dauerhaft zeigt). */
export const buttonCaps = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".based-button-keys:not([data-menu])")]
    .filter((cap) => cap.getClientRects().length && !cap.closest("[data-keys-demo]") && getComputedStyle(cap).visibility === "visible")
    .map((cap) => {
      const text = cap.textContent ?? "", all = cap.parentElement?.closest("button, .based-keyed")?.textContent ?? "";
      return `${(all.endsWith(text) ? all.slice(0, all.length - text.length) : all).trim()} [${text}]`;
    }));

/** Tasten ohne Knopf: Einträge der Kurzanzeige und die Zeile am Fuß der Fläche (AreaKeys). */
export const hudRows = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>("[data-testid=shortcut-hud] .keys-row, .panel .based-hints > span")]
    .filter((row) => row.getClientRects().length && getComputedStyle(row).visibility === "visible").map((row) => row.textContent ?? ""));

/** Kappen an Bedienelementen ohne eigene Taste im Knopf (Seitenleiste, Reiter, Suchfeld). */
export const inlineHints = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".command-hint")].filter((hint) => hint.getClientRects().length).map((hint) => hint.dataset.keyTarget ?? ""));

/** Lage aller sichtbaren Knöpfe, Links, Felder und Reiter – vor und nach dem Halten muss sie gleich sein. */
export const controlRects = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>("button, a[href], input, textarea, [role=tab], [role=radio], [role=option], [role=treeitem], h1")]
    // Die Leiste der Hülle tauscht beim Halten ihre Symbole gegen Kappen (components/commands.css) – eigene Regel.
    .filter((el) => el.getClientRects().length && !el.closest("nav.sidebar"))
    .map((el) => {
      const r = el.getBoundingClientRect();
      // Name ohne die eingeblendeten Kappen (sie stehen beim Halten im Text des Knopfs)
      const name = el.getAttribute("aria-label") ?? [...el.childNodes].filter((n) => n.nodeType === 3 || !(n as Element).matches?.(".command-hint, .based-button-keys, .key-badge")).map((n) => n.textContent).join("");
      return `${el.tagName} ${name.slice(0, 24).replace(/\s+/g, " ")} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)}`;
    }));

/**
 * Was an den sichtbaren Knopfkappen nicht stimmt: außerhalb des Fensters, von einem Vorfahren mit `overflow`
 * abgeschnitten, von etwas anderem verdeckt oder über dem Wort eines anderen Knopfs. Leere Liste = alles gut.
 */
export const capProblems = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  // Kappen nehmen keine Zeiger an und hängen halb unter ihrem Knopf: für die Frage „was liegt oben?“ kurz treffbar machen.
  const solid = document.head.appendChild(document.createElement("style"));
  solid.textContent = ".based-button-keys { pointer-events: auto !important; }";
  const caps = [...document.querySelectorAll<HTMLElement>(".based-button-keys:not([data-menu]) .keycap")].filter((cap) => cap.getClientRects().length && !cap.closest("[data-keys-demo]"));
  const words = [...document.querySelectorAll<HTMLElement>("button, a[href], [role=tab], [role=radio]")].filter((el) => el.getClientRects().length).filter((el) => (el.textContent ?? "").trim()).map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { el, rects: [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1) };
  });
  for (const cap of caps) {
    const c = cap.getBoundingClientRect();
    const own = cap.closest("button, .based-keyed");
    // Die ausgeblendete Liste hinter einer geöffneten Mail behält ihre Rechtecke für den Rückweg.
    if (own?.closest("[aria-hidden=true]") && getComputedStyle(own).visibility === "hidden" && getComputedStyle(cap).visibility === "hidden") continue;
    const name = `${own?.textContent ?? ""}`.trim();
    // Ein Knopf, der selbst aus dem Bild gerollt ist, nimmt seine Kappe mit – das ist kein Fehler der Kappe.
    const b = own!.getBoundingClientRect();
    const seen = (box: { left: number; top: number; right: number; bottom: number }) => b.left >= box.left - 0.5 && b.top >= box.top - 0.5 && b.right <= box.right + 0.5 && b.bottom <= box.bottom + 0.5;
    if (!seen({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })) continue;
    let hidden = false;
    for (let p = own!.parentElement; p && p !== document.documentElement && !hidden; p = p.parentElement) {
      const style = getComputedStyle(p);
      if ([style.overflowX, style.overflowY].some((v) => v !== "visible") && !seen(p.getBoundingClientRect())) hidden = true;
    }
    if (hidden) continue;
    if (c.left < 0 || c.top < 0 || c.right > innerWidth || c.bottom > innerHeight) out.push(`${name}: outside the window`);
    // Abschneiden kann nur, was den Bezugsrahmen der Kappe (den Knopf) enthält – nicht die Texthülle im Knopf.
    const anchor = cap.closest<HTMLElement>(".based-button-keys")!.offsetParent as HTMLElement | null;
    for (let p = anchor; p && p !== document.documentElement; p = getComputedStyle(p).position === "absolute" ? p.offsetParent as HTMLElement | null : p.parentElement) {
      const style = getComputedStyle(p);
      if (![style.overflowX, style.overflowY].some((v) => v !== "visible")) continue;
      const box = p.getBoundingClientRect();
      if (c.left < box.left - 0.5 || c.top < box.top - 0.5 || c.right > box.right + 0.5 || c.bottom > box.bottom + 0.5) { out.push(`${name}: cut off by ${p.className || p.tagName}`); break; }
    }
    const top = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    if (top && own && !own.contains(top) && !top.contains(own)) out.push(`${name}: covered by ${(top as HTMLElement).className || top.tagName}`);
    for (const word of words) {
      if (word.el === own || own?.contains(word.el) || word.el.contains(cap)) continue;
      if (word.rects.some((r) => r.left < c.right - 0.5 && r.right > c.left + 0.5 && r.top < c.bottom - 0.5 && r.bottom > c.top + 0.5)) out.push(`${name}: over the word of “${(word.el.textContent ?? "").trim().slice(0, 24)}”`);
    }
  }
  solid.remove();
  return out;
});
