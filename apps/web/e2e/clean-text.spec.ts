// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 14.12.2026: „überlappende Texte“, „UI-Beschriftungen kopierbar“, Settings „Zurück springt falsch“.
import { expect, test, type Page } from "@playwright/test";

const AREAS = ["home", "notifications", "library", "graph", "tasks", "team", "team-runs", "team-routines", "calendar", "calls", "customers", "connections", "mail", "drive", "trash", "chat", "prefs-sync", "prefs-appearance", "prefs-agents", "prefs-diagnostics"];

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
async function go(page: Page, area: string) {
  await page.evaluate((h) => { location.hash = "#" + h; }, area);
  await expect.poll(() => page.evaluate(() => location.hash)).toContain(area.split("-")[0]!);
  await expect(page.locator(".panel")).not.toBeEmpty();
}

/** Sichtbare Textstücke, die einander überdecken; gekürzter und weggerollter Text zählt nur, soweit man ihn sieht. */
const overlaps = (page: Page) => page.evaluate(() => {
  const seen: { text: string; el: Element; l: number; r: number; t: number; b: number }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement, text = walker.currentNode.textContent?.trim();
    if (!el || !text || el.closest("script, style, svg, .sr-only") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(walker.currentNode);
    for (const box of range.getClientRects()) {
      let l = Math.max(0, box.left), r = Math.min(innerWidth, box.right), t = Math.max(0, box.top), b = Math.min(innerHeight, box.bottom);
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        const css = getComputedStyle(a);
        if (css.clip !== "auto" || css.clipPath.startsWith("inset(50%")) r = l;
        if (css.overflowX !== "visible" || css.overflowY !== "visible") {
          const c = a.getBoundingClientRect();
          l = Math.max(l, c.left); r = Math.min(r, c.right); t = Math.max(t, c.top); b = Math.min(b, c.bottom);
        }
      }
      if (r - l < 2 || b - t < 4) continue;
      // Verdeckt (z. B. hinter einem stehenden Kopf) zählt nicht. `elementFromPoint` übergeht Elemente ohne Klicks, deshalb
      // nimmt das gemessene sie kurz an: sonst gälte die Uhrzeit-Marke im Kalender vor 7 Uhr als Überdeckung.
      const own = (el as HTMLElement).style, before = own.pointerEvents;
      if (getComputedStyle(el).pointerEvents === "none") own.pointerEvents = "auto";
      const top = document.elementFromPoint((l + r) / 2, (t + b) / 2);
      own.pointerEvents = before;
      if (top && !top.contains(el) && !el.contains(top)) continue;
      seen.push({ text: text.slice(0, 40), el, l, r, t, b });
    }
  }
  // Der Reiter „Ask …“ liegt deckend über dem Ende einer Liste. Solange sie weiterrollt, kommt die Zeile darunter hervor;
  // erst am Ende der Liste muss sie frei stehen (agent-button.spec.ts prüft das auch).
  const rollsOn = (a: Element, b: Element) => {
    const under = a.closest(".agent-tab") ? b : b.closest(".agent-tab") ? a : undefined;
    for (let el = under?.parentElement; el; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
    }
    return false;
  };
  const out: string[] = [];
  seen.forEach((a, i) => seen.slice(i + 1).forEach((c) => {
    if (!rollsOn(a.el, c.el) && a.el !== c.el && Math.min(a.r, c.r) - Math.max(a.l, c.l) > 3 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 5) out.push(`„${a.text}“ und „${c.text}“`);
  }));
  return out;
});

// Die Messung selbst: hinter einem deckenden Kopf zählt nicht, darüber schon – auch wenn das Element keine Klicks annimmt.
test("Überdeckte Texte: verdeckt zählt nicht, sichtbar schon", async ({ page }) => {
  const label = (z: number) => `<div style="position:absolute;top:20px;left:20px;z-index:2;background:white;width:200px">Wed 23 Dec</div>
    <div style="position:absolute;top:20px;left:20px;z-index:${z};pointer-events:none"><span>06:04</span></div>`;
  await page.setContent(label(1));
  expect(await overlaps(page)).toEqual([]);
  await page.setContent(label(3));
  expect(await overlaps(page)).toEqual(["„Wed 23 Dec“ und „06:04“"]);
});

// Früh am Morgen steht die Uhrzeit-Marke über dem gezeigten Ausschnitt, also hinter der Tageszeile.
test("Kalender um 6:04: die Uhrzeit-Marke überdeckt die Tageszeile nicht", async ({ page }) => {
  const at = new Date(); at.setHours(6, 4, 0, 0);
  await page.clock.setFixedTime(at);
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page);
  await go(page, "calendar");
  await expect(page.locator(".cal-now")).toHaveCount(1);
  await expect.poll(() => overlaps(page)).toEqual([]);
});

test("In keinem Bereich überdecken sich Texte: 1280 × 820, 900 × 600 und schmal", async ({ page }) => {
  test.slow();
  await open(page);
  // Gegenprobe: der Test erkennt eine Überlappung
  await page.evaluate(() => { const p = document.createElement("p"); p.id = "probe"; p.style.cssText = "position:fixed;top:0;left:0;z-index:9999;pointer-events:none"; p.innerHTML = "<span style='position:absolute'>probe one</span><b style='position:absolute'>probe two</b>"; document.body.append(p); });
  expect(await overlaps(page)).toContain("„probe one“ und „probe two“");
  await page.evaluate(() => document.getElementById("probe")!.remove());
  for (const [width, height] of [[1280, 820], [900, 600], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const area of AREAS) {
      await go(page, area);
      await expect.poll(() => overlaps(page), { message: `${area} in ${width} × ${height}` }).toEqual([]);
    }
  }
});

test("Köpfe, Spaltennamen und Erklärtexte lassen sich nicht markieren, Fehler und Eingaben schon", async ({ page }) => {
  await open(page);
  // WebKit meldet am Kind „auto“, obwohl das „none“ des Vorfahren gilt (Chromium rechnet es aus): der nächste Wert zählt.
  const select = (css: string) => page.locator(css).first().evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const style = getComputedStyle(e), value = style.userSelect || style.webkitUserSelect;
      if (value !== "auto") return value;
    }
    return "auto";
  });
  for (const [area, selector] of [["home", ".t-greeting"], ["library", ".lib-columns span"], ["calendar", ".cal-period"], ["connections", ".conn-offer .t-desc"], ["team-routines", ".team-routines h2"], ["prefs-appearance", ".settings-title h1"]] as const) {
    await go(page, area);
    await expect(page.locator(selector).first(), area).toBeVisible();
    expect(await select(selector), area).toBe("none");
  }
  // und wirklich: ein Dreifachklick auf die Begrüßung nimmt nichts mit
  await go(page, "home");
  await page.locator(".t-greeting").first().click({ clickCount: 3 });
  expect(await page.evaluate(() => String(getSelection()))).toBe("");
  await go(page, "connections");
  expect(await select("[data-testid=connections-search] input")).toBe("text");
});

test("Einstellungen: „Back“ führt nach mehreren Seiten dorthin, wo man war, ohne die Leiste des Workspace daneben", async ({ page }) => {
  await open(page);
  await go(page, "tasks");
  await page.evaluate(() => { location.hash = "#prefs-sync"; });
  await expect(page.getByTestId("settings-page")).toBeVisible();
  await page.getByTestId("settings-link-appearance").click();
  await page.getByTestId("settings-link-sync").click();
  await expect(page.locator(".workspace-nav, .sidebar .tree").filter({ visible: true })).toHaveCount(0);
  await page.locator(".settings-leave").getByRole("button", { name: "Back" }).click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#tasks");
});

test("Datumszelle: der Kalender steht sofort da, ein Klick oder die Tasten setzen den Tag", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await go(page, "tasks");
  await page.getByRole("button", { name: /^New task/ }).first().click();
  // Sofort lostippen: nichts geht verloren, auch wenn die Liste noch lädt
  await page.keyboard.type("Pay the invoice");
  const db = page.locator(".dbui-root").first();
  const row = db.locator(".dbui-vrow[data-row-id]", { hasText: "Pay the invoice" });
  await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? "")).toBe("Pay the invoice");
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(1);
  await page.keyboard.press("Escape");
  const col = await db.getByRole("columnheader", { name: /^Due/ }).first().evaluate((h) => [...h.parentElement!.children].indexOf(h));
  const cell = row.locator(".dbui-cell").nth(col - 1);
  await cell.dblclick();
  const editor = page.locator(".dbui-date-editor");
  const day = editor.getByRole("textbox", { name: "Due start" });
  await day.fill("2026-11-24");
  await expect(editor.locator(".nf-cal-title")).toHaveText("November 2026");
  await editor.getByRole("button", { name: /November 26, 2026/ }).click();
  await expect(day).toHaveValue("2026-11-26");
  // Mit Endtag und Uhrzeit wächst das Feld und bleibt im Fenster; der Kalender setzt das Feld, in dem man steht
  await editor.getByText("End date", { exact: true }).click();
  await editor.getByText("Include time", { exact: true }).click();
  const box = (await editor.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  await editor.getByText("Include time", { exact: true }).click();
  const end = editor.getByRole("textbox", { name: "Due end" });
  await end.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(cell).toContainText(/Nov 26.*Dec 3/);
});
