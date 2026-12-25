// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";

// Werkzeuge des Klick-Durchlaufs (BSD-300), benutzt von crawl.spec.ts und sweep.spec.ts.

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
export const command = (page: Page, c: Record<string, unknown>) =>
  page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c);

/**
 * Nicht anklicken, mit Grund: endgültig Löschendes und Zerstörendes (verändert den Workspace für alle folgenden
 * Klicks), nach außen Gehendes (Links ins Netz, Konto, Updates), App-Steuerung.
 */
export const SKIP: { re: RegExp; why: string }[] = [
  { re: /delete|remove|empty trash|discard|clear|reset|erase/i, why: "löscht oder setzt zurück" },
  { re: /sign (in|out)|log ?out|connect|disconnect|subscribe|upgrade|buy/i, why: "Konto oder Kauf, nach außen" },
  { re: /^(give once|sponsor on github)$/i, why: "öffnet GitHub im Browser (settings-billing.spec.ts)" },
  { re: /check for updates|install|restart|quit|relaunch/i, why: "App-Steuerung" },
  { re: /^(zoom in|zoom out|fit)$/i, why: "zeichnet nur auf die Leinwand, im DOM ändert sich nichts (graph-overview.spec.ts)" },
  { re: /^AI features/i, why: "schaltet Agents, Runs und Chat für alle folgenden Bereiche aus" },
  { re: /move to trash|trash page/i, why: "verschiebt die gerade geprüfte Seite" },
];

const CLICKABLE = 'button, [role=button], [role=tab], [role=menuitem], [role=switch], [role=radio], [role=checkbox], a[href], summary';

export interface Target { name: string; nth: number }

/** Sichtbare, bedienbare Elemente im Bereich, als Name + laufende Nummer (übersteht neues Zeichnen). */
export async function targets(page: Page, scope: string): Promise<Target[]> {
  return page.evaluate(([scope, sel]) => {
    const root = document.querySelector(scope);
    if (!root) return [];
    const seen = new Map<string, number>();
    const out: { name: string; nth: number }[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert], [aria-hidden=true]")) continue;
      if (el.closest("[data-testid=block-editor]")) continue; // Editor-Inhalt prüfen die Editor-Tests
      if (el instanceof HTMLAnchorElement && /^https?:/.test(el.getAttribute("href") ?? "")) continue; // nach außen
      // Schon gewählt (Tab, Umschalter, aktuelle Seite): ein Klick darf nichts tun.
      if (["aria-selected", "aria-pressed", "aria-checked"].some((a) => el.getAttribute(a) === "true") || (el.closest("[aria-current]")?.getAttribute("aria-current") ?? "false") !== "false" || getComputedStyle(el).visibility === "hidden") continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      const n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      out.push({ name, nth: n });
    }
    return out;
  }, [scope, CLICKABLE] as const);
}

/** Klickt ein Element und meldet, ob sich etwas getan hat. */
export async function probe(page: Page, scope: string, t: Target): Promise<"ok" | "dead" | "missing"> {
  const found = await page.evaluate(([scope, sel, t]) => {
    document.querySelector("[data-crawl-target]")?.removeAttribute("data-crawl-target");
    const root = document.querySelector(scope);
    if (!root) return false;
    let n = 0;
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert], [aria-hidden=true]")) continue;
      if (el.closest("[data-testid=block-editor]")) continue;
      if (el instanceof HTMLAnchorElement && /^https?:/.test(el.getAttribute("href") ?? "")) continue;
      if (["aria-selected", "aria-pressed", "aria-checked"].some((a) => el.getAttribute(a) === "true") || (el.closest("[aria-current]")?.getAttribute("aria-current") ?? "false") !== "false" || getComputedStyle(el).visibility === "hidden") continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (name !== t.name) continue;
      if (n++ === t.nth) {
        el.setAttribute("data-crawl-target", "");
        // Halb unter einer klebenden Fußzeile (letzte Zeile einer Tabelle): erst hervorholen, wie es eine Hand tut.
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (hit && !el.contains(hit) && !hit.contains(el)) el.scrollIntoView({ block: "center" });
        return true;
      }
    }
    return false;
  }, [scope, CLICKABLE, t] as const);
  if (!found) return "missing";
  const target = page.locator("[data-crawl-target]");
  // Den Zeiger hinbewegen wie eine Hand: Knöpfe einer Tabellenzeile nehmen Klicks erst an, wenn er über der Zeile steht.
  // `hover` allein wartet darauf vergeblich und verschiebt dabei die Liste.
  const box = await target.boundingBox().catch(() => null);
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await target.hover({ timeout: 500 }).catch(() => undefined);
  // Die App rendert weiter, während Playwright auf einen stabilen Treffer wartet.
  // Nach dem Lernfenster bis zum Zeigerdruck weder neue Störquellen noch Treffer zählen.
  const observation = await page.evaluateHandle(() => {
    const noise = new Set<Node>();
    const learnUntil = performance.now() + 200;
    let pressed: Element | null = null;
    let focus: Element | null = null;
    let href = "";
    let changed = false;
    const observe = (records: MutationRecord[]) => {
      for (const m of records) {
        if (m.type === "attributes" && m.attributeName === "data-crawl-target") continue;
        if (pressed) {
          if (!noise.has(m.target)) changed = true;
        } else if (performance.now() < learnUntil) noise.add(m.target);
      }
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const start = (event: PointerEvent) => {
      const button = document.querySelector("[data-crawl-target]");
      if (!button || !event.composedPath().includes(button)) return;
      observer.takeRecords();
      focus = document.activeElement;
      href = location.href;
      pressed = button;
    };
    window.addEventListener("pointerdown", start, true);
    return () => {
      window.removeEventListener("pointerdown", start, true);
      observer.disconnect();
      if (!pressed) return false;
      const active = document.activeElement;
      const focusMoved = active !== focus && active !== pressed && active !== document.body;
      return changed || location.href !== href || focusMoved;
    };
  });
  await page.waitForTimeout(220);
  let events = 0;
  const count = () => { events += 1; };
  page.on("download", count);
  page.on("filechooser", count);
  page.on("popup", count);
  page.on("dialog", count);
  try {
    // Unter Last kann ein beim Überfahren eingeblendeter Knopf noch animieren („stable“): dann einmal direkt klicken.
    await target.click({ timeout: 1000, noWaitAfter: true })
      .catch(() => target.click({ timeout: 1000, noWaitAfter: true, force: true }))
      .catch((e: Error) => { if (process.env.CRAWL_DEBUG) console.log("click failed:", String(e).split("\n").slice(0, 12).join(" | ")); });
    await page.waitForTimeout(250);
    const changed = await observation.evaluate(finish => finish());
    return changed || events > 0 ? "ok" : "dead";
  } finally {
    page.off("download", count);
    page.off("filechooser", count);
    page.off("popup", count);
    page.off("dialog", count);
    await observation.dispose();
  }
}

/**
 * BSD-450: warten, bis die Seite ruhig ist (`ms` ohne DOM-Änderung, höchstens `max`). Unter Last rendert Home nach
 * dem Laden noch nach. Felder und Menüs sollen beim Tastatur-Durchlauf stabil sein.
 */
export async function quiet(page: Page, ms = 400, max = 5000) {
  await page.evaluate(([ms, max]) => new Promise<void>((done) => {
    let timer = setTimeout(finish, ms);
    const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(finish, ms); });
    const stop = setTimeout(finish, max);
    function finish() { obs.disconnect(); clearTimeout(timer); clearTimeout(stop); done(); }
    obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }), [ms, max] as const);
}

export async function ready(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

export async function goHash(page: Page, hash: string) {
  const moved = await page.evaluate((h) => {
    if (location.hash === h) return false;
    location.hash = h;
    return true;
  }, hash);
  if (moved) await page.waitForTimeout(250);
}

/** Zurück in den Ausgangszustand: Offenes schließen, Screen wieder öffnen. */
export async function reset(page: Page, hash: string) {
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  // Zeiger weg vom linken Rand (dort zeigt sich die ausgeblendete Seitenleiste schwebend) und von Tooltips, an den oberen
  // Rand der Kopfzeile: über einer Listenzeile zeigte er deren Knöpfe, die ohne ihn gar nicht anklickbar sind.
  await page.mouse.move(640, 4);
  await goHash(page, hash);
  // „Hide sidebar“ gehört zum Durchlauf – danach wieder einblenden.
  const show = page.getByTestId("sidebar-show");
  if (await show.isVisible().catch(() => false)) await show.click();
}

export async function crawl(page: Page, screen: { name: string; hash: string; scope: string; limit?: number }, dead: string[], skipped: string[], after?: (name: string) => Promise<void>) {
  await reset(page, screen.hash);
  const list = await targets(page, screen.scope);
  let clicked = 0;
  for (const t of list) {
    if (clicked >= (screen.limit ?? 25)) break;
    const skip = SKIP.find((s) => s.re.test(t.name));
    if (skip) {
      skipped.push(`${screen.name}: „${t.name}“ (${skip.why})`);
      continue;
    }
    const t0 = Date.now();
    let r = await probe(page, screen.scope, t);
    // Zeichnete die Fläche gerade noch, zählt ihre Änderung als Rauschen: erst ein zweiter Klick ohne Wirkung ist ein toter Knopf.
    if (r === "dead") { await reset(page, screen.hash); r = await probe(page, screen.scope, t); }
    clicked += 1;
    if (process.env.CRAWL_DEBUG) console.log(screen.name, JSON.stringify(t.name), r, Date.now() - t0, "ms");
    if (r === "dead") dead.push(`${screen.name}: „${t.name || "(ohne Namen)"}“ #${t.nth}`);
    await after?.(t.name);
    await reset(page, screen.hash);
  }
  return clicked;
}
