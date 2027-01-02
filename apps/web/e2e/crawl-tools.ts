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

export interface Target {
  name: string;
  nth: number;
  row?: { id: string; group: string | undefined; table: number; top: number };
}

/** Sichtbare, bedienbare Elemente nach Name und Nummer, in virtualisierten Tabellen mit der Kennung der Zeile. */
export async function targets(page: Page, scope: string): Promise<Target[]> {
  return page.evaluate(([scope, sel]) => {
    const root = document.querySelector(scope);
    if (!root) return [];
    const seen = new Map<string, number>();
    const tables = [...root.querySelectorAll(".dbui-scroll")];
    const out: Target[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert], [aria-hidden=true]")) continue;
      if (el.closest("[data-testid=block-editor]")) continue; // Editor-Inhalt prüfen die Editor-Tests
      if (el instanceof HTMLAnchorElement && /^(https?|mailto):/.test(el.getAttribute("href") ?? "")) continue; // nach außen
      // Schon gewählt (Tab, Umschalter, aktuelle Seite): ein Klick darf nichts tun.
      if (["aria-selected", "aria-pressed", "aria-checked"].some((a) => el.getAttribute(a) === "true") || (el.closest("[aria-current]")?.getAttribute("aria-current") ?? "false") !== "false" || getComputedStyle(el).visibility === "hidden") continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      const n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      const target: Target = { name, nth: n };
      // Die laufende Nummer ist bei gleichnamigen Knöpfen einer virtualisierten Tabelle nicht stabil.
      const row = el.closest<HTMLElement>(".dbui-vrow[data-row-id]"), table = row?.closest(".dbui-scroll");
      if (row?.dataset.rowId && table) {
        const index = tables.indexOf(table);
        if (index >= 0) target.row = { id: row.dataset.rowId, group: row.dataset.groupId, table: index, top: table.scrollTop };
      }
      out.push(target);
    }
    return out;
  }, [scope, CLICKABLE] as const);
}

/**
 * Klickt ein Element und meldet, ob sich etwas getan hat. Hat sich etwas getan und ist das DOM seither `still` ms ruhig, geht es
 * weiter; „es tut sich nichts“ gilt erst nach der vollen Viertelsekunde.
 */
export async function probe(page: Page, scope: string, t: Target, still = 60): Promise<"ok" | "dead" | "missing"> {
  // „New“ kann bis ans Tabellenende rollen. Vor dem nächsten Klick wieder den ursprünglichen Ausschnitt laden.
  if (t.row) await page.evaluate(async ([scope, row]) => {
    const table = document.querySelector(scope)?.querySelectorAll(".dbui-scroll")[row.table];
    if (!table || table.scrollTop === row.top) return;
    table.scrollTop = row.top;
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }, [scope, t.row] as const);
  const mark = () => page.evaluate(([scope, sel, t]) => {
    document.querySelector("[data-crawl-target]")?.removeAttribute("data-crawl-target");
    const area = document.querySelector(scope);
    const root = t.row ? area?.querySelectorAll(".dbui-scroll")[t.row.table] : area;
    if (!root) return false;
    let n = 0;
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert], [aria-hidden=true]")) continue;
      if (el.closest("[data-testid=block-editor]")) continue;
      if (el instanceof HTMLAnchorElement && /^(https?|mailto):/.test(el.getAttribute("href") ?? "")) continue;
      if (["aria-selected", "aria-pressed", "aria-checked"].some((a) => el.getAttribute(a) === "true") || (el.closest("[aria-current]")?.getAttribute("aria-current") ?? "false") !== "false" || getComputedStyle(el).visibility === "hidden") continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (name !== t.name) continue;
      const row = el.closest<HTMLElement>(".dbui-vrow[data-row-id]");
      if (t.row) {
        if (row?.dataset.rowId !== t.row.id || row?.dataset.groupId !== t.row.group) continue;
      } else if (n++ !== t.nth) continue;
      el.setAttribute("data-crawl-target", "");
      // Über einer vorberechneten Zeile kann der Tabellenkopf oder sogar die Seite selbst liegen.
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && (row ? !row.contains(hit) : !el.contains(hit) && !hit.contains(el))) el.scrollIntoView({ block: "center" });
      return true;
    }
    return false;
  }, [scope, CLICKABLE, t] as const);
  if (!await mark()) return "missing";
  const target = page.locator("[data-crawl-target]");
  // Den Zeiger hinbewegen wie eine Hand: Knöpfe einer Tabellenzeile nehmen Klicks erst an, wenn er über der Zeile steht.
  // `hover` allein wartet darauf vergeblich und verschiebt dabei die Liste.
  // Zeilenwerkzeuge tauschen den ruhenden Knopf gegen den eigentlichen, sobald sich der Zeiger auf ihm bewegt (RowTools.tsx),
  // und `mark` kann die Tabelle rollen. Geklickt wird deshalb der Knopf mit diesem Namen, der am Ende unter dem Zeiger liegt.
  for (let i = 0; i < 4; i++) {
    if (await target.count() === 0 && !await mark()) break;
    const box = await target.boundingBox().catch(() => null);
    if (!box) continue;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y, { steps: 4 });
    if (t.row && await target.count() === 0) continue;
    await target.hover({ timeout: 500 }).catch(() => undefined);
    await page.mouse.move(x + 1, y);
    if (await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest("[data-crawl-target]"), [x + 1, y] as const)) break;
  }
  // Die App rendert weiter, während Playwright auf einen stabilen Treffer wartet.
  // Nach dem Lernfenster bis zum Zeigerdruck weder neue Störquellen noch Treffer zählen.
  const observation = await page.evaluateHandle(() => {
    const noise = new Set<Node>();
    const learnUntil = performance.now() + 200;
    let last = 0;
    let pressed: Element | null = null;
    let focus: Element | null = null;
    let href = "";
    let changed = false;
    const observe = (records: MutationRecord[]) => {
      last = performance.now();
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
    const learned = () => new Promise<void>((done) => setTimeout(done, learnUntil + 10 - performance.now()));
    // Höchstens `max` ms: früher nur, wenn eine Änderung feststeht und seit `still` ms nichts mehr nachkommt.
    const settled = ([still, max]: readonly [number, number]) => new Promise<void>((done) => {
      const end = performance.now() + max;
      const look = () => {
        const now = performance.now();
        if (now >= end || (changed && now - last >= still)) done();
        else setTimeout(look, 10);
      };
      look();
    });
    const finish = () => {
      window.removeEventListener("pointerdown", start, true);
      observer.disconnect();
      if (!pressed) return false;
      const active = document.activeElement;
      const focusMoved = active !== focus && active !== pressed && active !== document.body;
      return changed || location.href !== href || focusMoved;
    };
    return { learned, settled, finish };
  });
  await observation.evaluate((o) => o.learned());
  let events = 0, loading = 0;
  const count = () => { events += 1; };
  const request = () => { loading += 1; };
  const answered = () => { loading -= 1; };
  page.on("download", count);
  page.on("filechooser", count);
  page.on("popup", count);
  page.on("dialog", count);
  page.on("request", request);
  page.on("requestfinished", answered);
  page.on("requestfailed", answered);
  try {
    // Unter Last kann ein beim Überfahren eingeblendeter Knopf noch animieren („stable“): dann einmal direkt klicken.
    await target.click({ timeout: 1000, noWaitAfter: true })
      .catch((error: Error) => {
        if (t.row) throw error; // Nie ersatzweise den Tabellenkopf oder einen anderen Datensatz anklicken.
        return target.click({ timeout: 1000, noWaitAfter: true, force: true });
      })
      .catch((e: Error) => { if (process.env.CRAWL_DEBUG) console.log("click failed:", String(e).split("\n").slice(0, 12).join(" | ")); });
    const clicked = Date.now();
    await observation.evaluate((o, times) => o.settled(times), [still, 250] as const);
    // Der Klick lädt noch etwas nach (ein Dialog als eigenes Stück der App): dann die ganze Viertelsekunde.
    if (loading > 0) await page.waitForTimeout(Math.max(0, 250 - (Date.now() - clicked)));
    const changed = await observation.evaluate((o) => o.finish());
    return changed || events > 0 ? "ok" : "dead";
  } finally {
    page.off("download", count);
    page.off("filechooser", count);
    page.off("popup", count);
    page.off("dialog", count);
    page.off("request", request);
    page.off("requestfinished", answered);
    page.off("requestfailed", answered);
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

/**
 * Warten, bis keine Animation und kein Übergang mehr läuft und dieser Stand auch gezeichnet ist: zwei Bilder ohne laufende
 * Animation, höchstens `max`. Der Zustand allein reicht nicht. Kommt unter Last kein neues Bild, meldet WebKit eine
 * Animation nach der Uhr schon als beendet, während `getComputedStyle` noch die Deckkraft vom letzten Bild liefert; axe maß
 * dann halb eingeblendete Schrift (Quick Find, Kontrast 3,4 statt über 4,5).
 */
export async function still(page: Page, max = 5000) {
  const running = await page.evaluate(async (max) => {
    const until = performance.now() + max;
    for (let calm = 0; calm < 2;) {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      const now = document.getAnimations().filter((a) => a.playState === "running");
      calm = now.length > 0 ? 0 : calm + 1;
      if (now.length > 0 && performance.now() > until) return now.map((a) => (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.id);
    }
    return [];
  }, max);
  expect(running, "laufende Animationen").toEqual([]);
}

/** Nach einer neuen Fenstergröße: zwei Bilder (Größe ist angekommen, Beobachter haben gemeldet), dann `ms` Ruhe, höchstens `max`. */
export async function resized(page: Page, ms = 80, max = 500) {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await quiet(page, ms, max);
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
  // Erst zählen, wenn der Bereich steht: beim ersten Öffnen lädt er noch, und eine leere Liste hieße „nichts zu klicken“.
  let list = await targets(page, screen.scope);
  for (const until = Date.now() + 5000; Date.now() < until;) {
    await page.waitForTimeout(250);
    const again = await targets(page, screen.scope), same = again.length > 0 && JSON.stringify(again) === JSON.stringify(list);
    list = again;
    if (same) break;
  }
  // Prüft der Aufrufer nach dem Klick den Aufbau, muss auch fertig sein, was aufgegangen ist.
  const still = after ? 100 : 60;
  let clicked = 0;
  for (const t of list) {
    if (clicked >= (screen.limit ?? 25)) break;
    const skip = SKIP.find((s) => s.re.test(t.name));
    if (skip) {
      skipped.push(`${screen.name}: „${t.name}“ (${skip.why})`);
      continue;
    }
    const t0 = Date.now();
    let r = await probe(page, screen.scope, t, still);
    // Zeichnete die Fläche gerade noch, zählt ihre Änderung als Rauschen: erst ein zweiter Klick ohne Wirkung ist ein toter Knopf.
    if (r === "dead") { await reset(page, screen.hash); r = await probe(page, screen.scope, t, still); }
    clicked += 1;
    if (process.env.CRAWL_DEBUG) console.log(screen.name, JSON.stringify(t.name), r, Date.now() - t0, "ms");
    if (r === "dead") dead.push(`${screen.name}: „${t.name || "(ohne Namen)"}“ #${t.nth}`);
    await after?.(t.name);
    await reset(page, screen.hash);
  }
  return clicked;
}
