import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overflows, overlaps } from "./layout-checks.js";

// BSD-264 (Whiteboard 2): Board-Fläche im Browser – anlegen, Zettel setzen, verschieben, Größe ändern, Undo, Zoom,
// Tastatur, Rechtsklick, Neuladen. Die Fläche ist ein Canvas; geprüft wird über die Zustände an der Wurzel
// (data-objects, data-selected, data-tool), die Zoom-Anzeige und das, was nach dem Neuladen noch da ist.

async function fresh(page: Page) {
  await page.goto("/");
  // Erst fertig laden: WebKit meldet beim Neuladen abgebrochene Nachladungen als Seitenfehler.
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function newBoard(page: Page) {
  await page.keyboard.press("ControlOrMeta+n");
  const palette = page.getByTestId("new-palette");
  await expect(palette).toBeVisible();
  await page.keyboard.type("board");
  await palette.getByRole("option", { name: "New board" }).click();
  const board = page.getByTestId("board");
  await expect(board).toBeVisible();
  return board;
}

/** Mitte der Fläche in Seitenkoordinaten. */
async function center(page: Page) {
  const b = (await page.getByTestId("board").boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
}

async function placeNote(page: Page, dx = 0, dy = 0) {
  const c = await center(page);
  await page.getByTestId("board-tool-note").click();
  await page.mouse.click(c.x + dx, c.y + dy);
  // BSD-266: ein neuer Zettel nimmt sofort Text an; Esc übernimmt (leer) und lässt ihn gewählt.
  await expect(page.getByTestId("board-edit")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("board-edit")).toHaveCount(0);
  return { x: c.x + dx, y: c.y + dy };
}

test("Board anlegen: leere Fläche erklärt den nächsten Schritt; Zettel setzen, verschieben, Undo/Redo", { tag: "@smoke" }, async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  await expect(page.getByRole("treeitem", { name: "Untitled board" })).toBeVisible();
  await expect(board).toContainText("Nothing on this board yet");
  await expect(board).toHaveAttribute("data-objects", "0");
  await expect(page.getByTestId("board-undo")).toBeDisabled();

  const at = await placeNote(page);
  await expect(board).toHaveAttribute("data-objects", "1");
  await expect(board).toHaveAttribute("data-selected", "1");
  await expect(board).toHaveAttribute("data-tool", "select");
  await expect(board).not.toContainText("Nothing on this board yet");

  // Ziehen: verschiebt (Auswahl bleibt), dann liegt an der alten Stelle nichts mehr.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 120, at.y + 60, { steps: 6 });
  await page.mouse.up();
  await page.mouse.click(at.x - 60, at.y - 50); // alte linke obere Ecke: jetzt leer
  await expect(board).toHaveAttribute("data-selected", "0");
  await page.mouse.click(at.x + 120, at.y + 60);
  await expect(board).toHaveAttribute("data-selected", "1");

  await page.getByTestId("board-undo").click(); // Verschieben zurück
  await page.mouse.click(at.x, at.y);
  await expect(board).toHaveAttribute("data-selected", "1");
  await page.getByTestId("board-undo").click(); // Anlegen zurück
  await expect(board).toHaveAttribute("data-objects", "0");
  await page.getByTestId("board-redo").click();
  await page.getByTestId("board-redo").click();
  await expect(board).toHaveAttribute("data-objects", "1");
  await expect(page.getByTestId("board-redo")).toBeDisabled();

});

// Dauerhaftes Profil in beiden Browsern (WebKit hat im flüchtigen Testprofil kein OPFS, siehe persist-reload.spec.ts).
test("Board bleibt nach sofortigem Neuladen: Zettel und Lage sind da", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const dir = mkdtempSync(join(tmpdir(), "based-board-"));
  const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL! });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on("dialog", (d) => void d.accept());
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
    await newBoard(page);
    const at = await placeNote(page, -200, -100);
    await placeNote(page, 180, 90);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 40, at.y + 30, { steps: 4 });
    await page.mouse.up();
    await page.reload(); // sofort, ohne auf den Store-Worker zu warten
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const board = page.getByTestId("board");
    await expect(board).toHaveAttribute("data-objects", "2");
    // Nach dem Neuladen passt die Fläche den Inhalt ein; beide Zettel sind noch zwei getrennte Objekte.
    await board.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await expect(board).toHaveAttribute("data-selected", "2");
    await expect(page.getByRole("treeitem", { name: "Untitled board" })).toBeVisible();
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Tastatur: N + Enter legt an, Tab wählt in Leserichtung und sagt es an, Pfeile schieben, Entf löscht, ⌘Z holt zurück", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  await board.focus();
  await page.keyboard.press("n");
  await expect(board).toHaveAttribute("data-tool", "note");
  await page.keyboard.press("Enter");
  await expect(board).toHaveAttribute("data-objects", "1");
  // Der neue Zettel nimmt gleich Text an (E13-017); Escape verlässt nur das Feld.
  await page.keyboard.type("Plan");
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  await page.keyboard.press("Enter");
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-selected", "0");
  await page.keyboard.press("Tab");
  await expect(board).toHaveAttribute("data-selected", "1");
  await expect(board.locator(".wb-live")).toHaveText(/^(Sticky note: Plan|Shape), 1 of 2$/);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect(board).toHaveAttribute("data-objects", "1");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(board).toHaveAttribute("data-selected", "2");
  // Nach einem Klick auf eine Pille wirken die Tasten sofort weiter (Fokus zurück auf der Fläche).
  await page.getByTestId("board-zoom-in").click();
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-selected", "0");
  // ⌘K gehört weiter der App (⌘1–9 ebenso: Controller-Test)
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: /Search|Quick Find/i }).or(page.locator(".qf"))).toBeVisible();
});

test("Zoom: Knöpfe, ⌘+Rad um den Zeiger, Fit; waagrechtes Wischen auf der Fläche blättert nicht zurück", async ({ page }) => {
  await fresh(page);
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click(); // ein Eintrag im Verlauf, zu dem „Zurück“ ginge
  const board = await newBoard(page);
  await placeNote(page);
  const zoom = page.getByTestId("board-zoom");
  await expect(zoom).toHaveText("100 %");
  await page.getByTestId("board-zoom-in").click();
  await expect(zoom).toHaveText("150 %");
  await page.getByTestId("board-zoom-out").click();
  await page.getByTestId("board-zoom-out").click();
  await expect(zoom).toHaveText("75 %");
  const c = await center(page);
  await page.mouse.move(c.x, c.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await expect(zoom).not.toHaveText("75 %");
  await page.getByRole("button", { name: "Zoom to fit" }).click();
  await expect(zoom).toHaveText("100 %");

  // Zwei Finger nach rechts/links: verschiebt die Fläche, die App bleibt auf dem Board (kein „Zurück“) –
  // auch wenn der Zeiger dabei über einer Pille steht (hier: noch über „Fit“).
  for (let i = 0; i < 6; i++) await page.mouse.wheel(-60, 0);
  await page.waitForTimeout(300);
  await expect(board).toBeVisible();
  await page.mouse.move(c.x, c.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(-60, 0);
  await page.waitForTimeout(300);
  await expect(board).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "Untitled board" })).toHaveAttribute("aria-selected", "true");
  // der Zettel ist mitgewandert: in der Mitte liegt nichts mehr
  await page.mouse.click(c.x, c.y);
  await expect(board).toHaveAttribute("data-selected", "0");
});

test("Seitenaktionen auf einem Board: ⌘F, •••-Menü, Verlauf und Export öffnen ohne Fehler", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await fresh(page);
  const board = await newBoard(page);
  await placeNote(page);
  await board.focus();
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Page menu" }).click();
  const menu = page.getByRole("menu").last();
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText("Small text"); // Schrift-Optionen gelten für Textseiten
  await menu.getByText("Version history").click();
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.keyboard.press("Escape");
  { await page.getByRole("button", { name: "Page menu" }).click(); await page.getByRole("menuitem", { name: "Export…" }).click(); }
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-objects", "1");
  expect(errors).toEqual([]);
});

test("Viele Objekte: 4 096 Zettel weit herausgezoomt, Verschieben der Fläche bleibt flüssig", { tag: "@perf" }, async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await fresh(page);
  const board = await newBoard(page);
  await board.focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape"); // aus dem Textfeld
  // ⌘A + ⌘D verdoppelt: 1 → 4096
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+d");
    await expect(board).toHaveAttribute("data-objects", String(2 ** (i + 1)), { timeout: 60_000 });
  }
  await page.keyboard.press("Escape");
  for (let i = 0; i < 4; i++) await page.getByTestId("board-zoom-out").click();
  await expect(page.getByTestId("board-zoom")).toHaveText("10 %");
  const frames = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>("[data-testid=board] canvas")!;
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      el.dispatchEvent(new WheelEvent("wheel", { deltaX: 12, deltaY: 9, bubbles: true, cancelable: true, clientX: 600, clientY: 400 }));
      await new Promise((r) => requestAnimationFrame(() => r(0)));
      await new Promise((r) => setTimeout(r, 0));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return { p50: times[10]!, p95: times[18]! };
  });
  console.log(`board pan ${browserName}, 4096 objects at 10 %: p50 ${frames.p50.toFixed(0)} ms, p95 ${frames.p95.toFixed(0)} ms`);
  // Gemessen 17.11. (Linux, Software-Canvas): Chromium ~20 ms, WebKit ~90 ms; vor der Fernsicht 40 bzw. 360 ms.
  expect(frames.p95).toBeLessThan(400);
});

test("Rechtsklick auf der Fläche: Based-Menü für die Auswahl, kein Systemmenü", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  const at = await placeNote(page);
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-selected", "0");
  await page.evaluate(() => {
    (window as unknown as { __ctx?: boolean[] }).__ctx = [];
    window.addEventListener("contextmenu", (e) => (window as unknown as { __ctx: boolean[] }).__ctx.push(e.defaultPrevented), { once: true });
  });
  await page.mouse.click(at.x, at.y, { button: "right" });
  expect(await page.evaluate(() => (window as unknown as { __ctx: boolean[] }).__ctx)).toEqual([true]);
  await expect(board).toHaveAttribute("data-selected", "1");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await expect(menu.getByRole("menuitem", { name: /Duplicate/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: /Duplicate/ }).click();
  await expect(board).toHaveAttribute("data-objects", "2");
});

test("Board im Papierkorb: nur lesen – ansehen und zoomen ja, ändern nein; nach dem Wiederherstellen wieder bearbeitbar", async ({ page }) => {
  await fresh(page);
  await newBoard(page);
  await placeNote(page);
  { await page.getByRole("button", { name: "Page menu" }).click(); await page.getByRole("menuitem", { name: "Move to Trash" }).click(); }
  await page.getByRole("button", { name: "Trash" }).click();
  await page.getByText("Untitled board").first().click();
  const trashed = page.getByTestId("board");
  await expect(trashed).toHaveAttribute("data-objects", "1");
  await expect(page.getByTestId("board-tool-note")).toBeDisabled();
  await expect(page.getByTestId("board-undo")).toBeDisabled();
  await expect(page.getByTestId("board-hint")).toContainText("Read only");
  const c = await center(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 150, c.y + 80, { steps: 4 });
  await page.mouse.up();
  await page.mouse.click(c.x + 150, c.y + 80);
  await expect(trashed).toHaveAttribute("data-selected", "0"); // nicht verschoben
  await page.getByTestId("board-zoom-in").click();
  await expect(page.getByTestId("board-zoom")).toHaveText("150 %");
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByTestId("board-tool-note")).toBeEnabled();
});

const SHOTS = "test-results/screens/";
// Fotos für die Abnahme nur auf Wunsch wie in den anderen Specs; geprüft wird immer.
const PHOTOS = process.env.BASED_SCREENSHOTS === "1";
for (const theme of ["light", "dark"] as const) {
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Fläche ${w} × ${h} ${theme}: leer und gefüllt, nichts läuft über oder überdeckt sich`, async ({ page, browserName }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/");
      await page.evaluate(() => { const a = localStorage.getItem("based.appearance"); localStorage.clear(); if (a) localStorage.setItem("based.appearance", a); });
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      const board = await newBoard(page);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(250);
      expect(await overflows(page), "leer").toEqual([]);
      expect(await overlaps(page), "leer").toEqual([]);
      if (PHOTOS && browserName === "chromium" && w === 1280) await page.screenshot({ path: `${SHOTS}board-empty-${theme}.png` });

      await placeNote(page, -160, -40);
      await placeNote(page, 60, 30);
      await page.getByTestId("board-tool-shape").click();
      const c = await center(page);
      await page.mouse.move(c.x - 250, c.y + 90);
      await page.mouse.down();
      await page.mouse.move(c.x - 90, c.y + 170, { steps: 4 });
      await page.mouse.up();
      await expect(board).toHaveAttribute("data-objects", "3");
      await page.keyboard.press("ControlOrMeta+a");
      await page.mouse.move(0, 0);
      await page.waitForTimeout(250);
      expect(await overflows(page), "gefüllt").toEqual([]);
      expect(await overlaps(page), "gefüllt").toEqual([]);
      // Die Pillen liegen ganz in der Fläche.
      const box = (await board.boundingBox())!;
      for (const sel of [".wb-tools", ".wb-history", ".wb-zoom"]) {
        const r = (await page.locator(sel).boundingBox())!;
        expect(r.x, sel).toBeGreaterThanOrEqual(box.x);
        expect(r.x + r.width, sel).toBeLessThanOrEqual(box.x + box.width + 0.5);
        expect(r.y + r.height, sel).toBeLessThanOrEqual(box.y + box.height + 0.5);
      }
      // Hinweis und Minimap überdecken sich nicht (900 × 600: der Hinweis weicht).
      // Der Hinweis erscheint nur beim ersten Mal je Werkzeug (Elija 17.11.) – gibt es ihn, überdeckt er nichts.
      const hint = (await page.locator(".wb-hint").count()) ? await page.locator(".wb-hint").boundingBox() : null;
      const map = await page.locator(".wb-minimap").boundingBox();
      if (hint && map) expect(hint.x + hint.width, "Hinweis endet vor der Minimap").toBeLessThanOrEqual(map.x);
      if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-${w}x${h}-${theme}.png` });
    });
  }
}

// BSD-265–267 (Whiteboard 3–5): Stift, Textmarker, Radierer, Text, Frame, Verbindung im Browser.
async function stroke(page: Page, pts: [number, number][]) {
  await page.mouse.move(pts[0]![0], pts[0]![1]);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 3 });
  await page.mouse.up();
}
const curve = (x: number, y: number, n = 14): [number, number][] => Array.from({ length: n }, (_, i) => [x + i * 14, y + Math.sin(i / 2.2) * 26]);

test("Stift, Textmarker, Radierer: zeichnen, Farbe wählen, radieren, Undo; nach dem Neuladen ist die Tinte da", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await board.focus();
  await page.keyboard.press("p");
  await expect(board).toHaveAttribute("data-tool", "pen");
  await expect(page.getByTestId("board-options")).toBeVisible();
  await stroke(page, curve(c.x - 260, c.y - 120));
  await expect(board).toHaveAttribute("data-objects", "1");
  await page.getByTestId("board-color-blue").click();
  await page.getByTestId("board-width-2").click();
  await stroke(page, curve(c.x - 260, c.y - 20));
  await page.keyboard.press("Shift+P");
  await expect(board).toHaveAttribute("data-tool", "highlighter");
  await stroke(page, [[c.x - 260, c.y - 120], [c.x - 80, c.y - 120]]);
  await expect(board).toHaveAttribute("data-objects", "3");
  // Radierer: über den zweiten Strich reiben
  await page.keyboard.press("e");
  await stroke(page, [[c.x - 200, c.y - 70], [c.x - 200, c.y + 40]]);
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(board).toHaveAttribute("data-objects", "3");
  // Neuladen: WebKit behält den lokalen Speicher nur in einem dauerhaften Profil (siehe Test oben), darum hier Chromium.
  if (browserName !== "chromium") return;
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByTestId("board")).toHaveAttribute("data-objects", "3");
});

test("Text: Doppelklick ins Leere tippt los; Zettel nimmt sofort Text, Tab legt den nächsten an; Frame und Verbindung", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await page.mouse.dblclick(c.x - 300, c.y - 160);
  const edit = page.getByTestId("board-edit");
  await expect(edit).toBeFocused();
  await page.keyboard.type("Least squares picks the line");
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-objects", "1");
  // Tippen im Feld darf kein Werkzeug umschalten (p, e, n sind Kürzel).
  await expect(board).toHaveAttribute("data-tool", "select");

  await page.keyboard.press("n");
  await page.mouse.click(c.x - 200, c.y + 20);
  await expect(edit).toBeFocused();
  await page.keyboard.type("first");
  await page.keyboard.press("Tab");
  await expect(edit).toBeFocused();
  await page.keyboard.type("second");
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-objects", "3");

  // Verbindung vom ersten zum zweiten Zettel
  await page.keyboard.press("a");
  await stroke(page, [[c.x - 200, c.y + 20], [c.x - 100, c.y + 30], [c.x - 16, c.y + 20]]);
  await expect(board).toHaveAttribute("data-objects", "4");
  // Frame um beide Zettel
  await page.keyboard.press("f");
  await stroke(page, [[c.x - 320, c.y - 100], [c.x, c.y + 60], [c.x + 110, c.y + 130]]);
  await expect(board).toHaveAttribute("data-objects", "5");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  test(`Zeichnen ${theme}: Werkzeugleiste mit Optionen passt in 1280 × 820, 900 × 600 und 390 × 760`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await page.evaluate(() => { const a = localStorage.getItem("based.appearance"); localStorage.clear(); if (a) localStorage.setItem("based.appearance", a); });
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const board = await newBoard(page);
    const c = await center(page);
    await page.mouse.dblclick(c.x - 80, c.y + 110);
    await page.keyboard.type("Least squares picks the line with the smallest sum of squared residuals.");
    await page.keyboard.press("Escape");
    await page.keyboard.press("n");
    await page.mouse.click(c.x + 250, c.y + 60);
    await page.keyboard.type("Check: are the residuals roughly normal?");
    await page.keyboard.press("Escape");
    await page.keyboard.press("p");
    await stroke(page, [[c.x - 300, c.y + 40], [c.x - 60, c.y + 44]]);
    await stroke(page, [[c.x - 298, c.y + 42], [c.x - 300, c.y - 150]]);
    await page.getByTestId("board-color-blue").click();
    await stroke(page, curve(c.x - 290, c.y - 20).map(([x, y], i) => [x, y - i * 9] as [number, number]));
    await page.getByTestId("board-color-red").click();
    await stroke(page, [[c.x - 200, c.y - 30], [c.x - 200, c.y - 62]]);
    await page.keyboard.press("Shift+P");
    await stroke(page, [[c.x - 80, c.y + 124], [c.x + 180, c.y + 124]]);
    await page.keyboard.press("p");
    await expect(board).toHaveAttribute("data-objects", "7");
    for (const [w, h] of [[1280, 820], [900, 600], [390, 760]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(250);
      expect(await overflows(page), `${w}`).toEqual([]);
      if (w === 390) {
        const bar = page.locator("header.topbar");
        const current = bar.getByRole("navigation", { name: "Breadcrumb", exact: true }).locator('[aria-current="page"]');
        await expect(current).toHaveText("Untitled board");
        expect(await current.evaluate(el => el.scrollWidth - el.clientWidth), "full board title").toBeLessThanOrEqual(1);
        // On the phone "Share" is an entry of the page menu (elements.md, "Telefon").
        for (const label of ["Back", "Ask about this page", "Page menu"]) {
          const button = bar.getByRole("button", { name: label, exact: true });
          await expect(button).toBeVisible();
          const rect = (await button.boundingBox())!;
          expect(Math.min(rect.width, rect.height), label).toBeGreaterThanOrEqual(44);
        }
      }
      const box = (await board.boundingBox())!;
      for (const sel of [".wb-tools", ".wb-options"]) {
        const r = (await page.locator(sel).boundingBox())!;
        expect(r.x, `${sel} ${w}`).toBeGreaterThanOrEqual(box.x);
        expect(r.x + r.width, `${sel} ${w}`).toBeLessThanOrEqual(box.x + box.width + 0.5);
      }
      const tools = (await page.locator(".wb-tools").boundingBox())!, options = (await page.locator(".wb-options").boundingBox())!;
      if (w !== 390) {
        const node = page.getByTestId("agent-button");
        await expect(node).toBeVisible();
        if (w === 900) {
          await expect(page.locator(".agent-tab")).toHaveAttribute("data-compact");
          await node.hover();
        }
        // The entire canvas is still available. The agent chooses a free spot beside the tools.
        expect(Math.abs(box.y + box.height - h)).toBeLessThanOrEqual(1);
        await expect.poll(() => page.locator(".agent-tab").evaluate(el => {
          const tab = el.getBoundingClientRect();
          return [...document.querySelectorAll(".wb-tools, .wb-options, .wb-hint")].every(tool => {
            const r = tool.getBoundingClientRect();
            return !r.width || r.right <= tab.left || r.left >= tab.right || r.bottom <= tab.top || r.top >= tab.bottom;
          });
        })).toBe(true);
      }
      expect(options.y + options.height, `Optionen über der Leiste ${w}`).toBeLessThanOrEqual(tools.y);
      if (w === 390) {
        for (const sel of [".wb-history", ".wb-corner"]) {
          const controls = (await board.locator(sel).boundingBox())!;
          expect(controls.y + controls.height, sel).toBeLessThanOrEqual(options.y);
        }
      }
      if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-draw-${w}x${h}-${theme}.png` });
    }
  });
}

test("Dateien: Bild und HTML-Datei ablegen – Bild als Bild, Datei als Karte; bleibt nach dem Neuladen; im Record steht nur die Adresse", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const png = readFileSync(join(process.cwd(), "public/based-512.png"));
  await page.getByTestId("board-file-input").setInputFiles([
    { name: "lecture.png", mimeType: "image/png", buffer: png },
    { name: "report.html", mimeType: "text/html", buffer: Buffer.from("<h1>Report</h1><script>document.title='ran'</script>") },
  ]);
  await expect(board).toHaveAttribute("data-objects", "2");
  await expect(board).toHaveAttribute("data-selected", "2");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  await page.waitForTimeout(600);
  if (browserName !== "chromium") return;
  if (PHOTOS) await page.screenshot({ path: `${SHOTS}board-files-light.png` });
  await page.reload();
  await expect(page.getByTestId("board")).toHaveAttribute("data-objects", "2");
  // Die Datei läuft nie in der App: der Titel bleibt der der Seite.
  expect(await page.title()).not.toBe("ran");
});

/** Kleinstes gültiges PDF mit `n` leeren A6-Seiten (Querverweis-Tabelle stimmt, damit pdf.js es ohne Reparatur liest). */
function tinyPdf(n: number): Buffer {
  const kids = Array.from({ length: n }, (_, i) => `${3 + i} 0 R`).join(" ");
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`, ...Array.from({ length: n }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 298 420] >>")];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

test("Dateien in drei Stufen: PDF als Ausdruck (je Seite ein Objekt), Agent-Log und HTML als Vorschau; HTML läuft ohne Skripte", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const log = [{ role: "user", content: "Fix the sync bug in the queue" }, { role: "assistant", content: [{ type: "text", text: "Looking at the retry path." }, { type: "tool_use", name: "Bash" }] }, { role: "assistant", content: "Done: the queue now backs off." }]
    .map((l) => JSON.stringify(l)).join("\n");
  await page.getByTestId("board-file-input").setInputFiles([{ name: "slides.pdf", mimeType: "application/pdf", buffer: tinyPdf(2) }]);
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.getByTestId("board-file-input").setInputFiles([{ name: "agent-session.jsonl", mimeType: "", buffer: Buffer.from(log) }]);
  await expect(board).toHaveAttribute("data-objects", "3");
  await page.getByTestId("board-file-input").setInputFiles([
    { name: "report.html", mimeType: "text/html", buffer: Buffer.from("<h1>Weekly report</h1><p>All green.</p><script>parent.document.title='ran'</script><img src='https://example.com/x.png'>") },
  ]);
  await expect(board).toHaveAttribute("data-objects", "4");
  await board.focus();
  const embed = page.getByTestId("board-embed");
  await expect(embed).toHaveCount(1);
  const frame = embed.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "");
  await expect(page.frameLocator('[data-testid="board-embed"] iframe').locator("h1")).toHaveText("Weekly report");
  expect(await page.title()).not.toBe("ran");
  // Eingebettetes fängt keine Zeiger ab, solange die Karte nicht gewählt ist.
  await page.keyboard.press("Escape");
  await expect(embed).not.toHaveAttribute("data-active", "");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  if (PHOTOS && browserName === "chromium") {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}board-html-light.png` });
    await page.keyboard.press("ControlOrMeta+0");
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${SHOTS}board-previews-light.png` });
  }
});

test("Einfügen: kurzer Text wird ein Text-Objekt", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  await board.focus();
  await board.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "Remember: residual plots are on the exam");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(board).toHaveAttribute("data-objects", "1");
  await expect(board).toHaveAttribute("data-selected", "1");
});

test("Seite über @ (Suche wie ⌘K) als ganze Seite, Untergrund im •••-Menü, gemerkter Stift", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  await board.focus();
  // @ öffnet die Suche der App (wie ⌘K); Enter legt die gewählte Seite als ganze Seite aufs Board
  await page.keyboard.press("@");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  await expect(qf).toBeVisible();
  await page.keyboard.type("Welcome");
  await qf.getByRole("option", { name: /Welcome to Based/ }).first().click();
  await expect(qf).toHaveCount(0);
  await expect(board).toHaveAttribute("data-objects", "1");
  // Die Seite steht als ganze darauf: Inhalt der Seite ist zu sehen.
  await expect(page.getByTestId("board-embed")).toHaveCount(1);
  await expect(page.getByTestId("board-embed").locator(".bx2-editor")).toBeVisible();
  // Untergrund über das •••-Menü der Seite (nicht mehr im Rechtsklick); dort keine Wortzahl, kein „Find in page“
  await page.getByRole("button", { name: "Page menu" }).click();
  const menu = page.getByRole("menu", { name: "Page menu" });
  await expect(menu.getByRole("menuitem", { name: "Find in page" })).toHaveCount(0);
  await expect(menu.getByTestId("page-menu-words")).toHaveCount(0);
  await menu.getByTestId("board-bg-lines").click();
  await expect(menu.getByTestId("board-bg-lines")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  // Stift merken und wiederfinden
  await board.focus();
  await page.keyboard.press("p");
  await page.getByTestId("board-color-red").click();
  await page.getByTestId("board-preset-save").click();
  await expect(page.getByTestId("board-preset-0")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("board-color-blue").click();
  await expect(page.getByTestId("board-preset-0")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("board-preset-0").click();
  await expect(page.getByTestId("board-color-red")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  if (PHOTOS && browserName === "chromium") {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}board-lines-page-light.png` });
  }
});

test("Present: Frames als Folien – Knopf erscheint mit dem ersten Frame, Pfeile blättern, Esc zurück; Leisten treten zurück", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await board.focus();
  await expect(page.getByRole("button", { name: /^Present/ })).toHaveCount(0);
  for (const dx of [-320, 60]) {
    await page.keyboard.press("f");
    await stroke(page, [[c.x + dx, c.y - 120], [c.x + dx + 120, c.y], [c.x + dx + 260, c.y + 100]]);
  }
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.getByRole("button", { name: /^Present 2 frames/ }).click();
  await expect(board).toHaveAttribute("data-present", "1");
  await expect(page.locator(".wb-tools")).toBeHidden();
  await expect(page.getByTestId("board-present")).toContainText("1 / 2");
  await page.keyboard.press("ArrowRight");
  await expect(board).toHaveAttribute("data-present", "2");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-present-light.png` });
  await page.keyboard.press("Escape");
  await expect(board).not.toHaveAttribute("data-present", /./);
  await expect(page.locator(".wb-tools")).toBeVisible();
  // BSD-269: dasselbe ohne Maus; Tab nimmt die Frames zuerst.
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape"); // Textfeld
  await page.keyboard.press("Escape"); // Auswahl
  await page.keyboard.press("Tab");
  await expect(board.locator(".wb-live")).toHaveText(/^Frame.*, 1 of 3$/);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(board).toHaveAttribute("data-present", "1");
  await page.keyboard.press("Escape");
  await expect(board).not.toHaveAttribute("data-present", /./);
});

// BSD-268: das Menü nach dem Lasso. Handschrift bleibt Tinte; was nicht geht, fehlt.
test("Lasso: Menü räumt Formen auf, macht aus Zetteln eine Seite und verknüpft eine Seite; ⌘Z holt alles zurück", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  const menu = page.getByTestId("board-lasso-menu");
  const circle = (x: number, y: number, w: number, h: number) => stroke(page, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
  await board.focus();
  await page.keyboard.press("p");
  await circle(c.x - 260, c.y - 120, 150, 90);
  await expect(board).toHaveAttribute("data-objects", "1");
  await page.keyboard.press("l");
  await circle(c.x - 300, c.y - 160, 230, 170);
  await expect(menu.getByRole("button")).toHaveText(["Read handwriting", "Clean up shapes", "Turn into page", "Link a page"]); // kein „Ask“: Tinte hat keinen Text
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  await menu.getByRole("button", { name: "Clean up shapes" }).click();
  await expect(board.locator(".wb-live")).toHaveText("Cleaned up 1 shape");
  await expect(menu.getByRole("button", { name: "Clean up shapes" })).toHaveCount(0);
  await expect(menu.getByRole("button", { name: "Turn into page" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await page.keyboard.press("n");
  await page.mouse.click(c.x + 100, c.y - 60);
  await page.keyboard.type("Offsite plan");
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await circle(c.x - 300, c.y - 170, 520, 230);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-lasso-light.png` });
  await menu.getByRole("button", { name: "Turn into page" }).click();
  await expect(board).toHaveAttribute("data-objects", "1");
  await expect(board.locator(".wb-live")).toHaveText("Turned into the page “Offsite plan”");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(board).toHaveAttribute("data-objects", "1");

  // Die Seite trägt den Text als Titel und die Form als Board darin.
  await page.mouse.click(c.x - 38, c.y - 60);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("board-block").getByTestId("board")).toHaveAttribute("data-objects", "1");
  await page.goBack();

  await board.focus();
  await page.keyboard.press("p");
  await stroke(page, curve(c.x - 300, c.y + 160, 8));
  await page.keyboard.press("l");
  await circle(c.x - 330, c.y + 100, 200, 120);
  await menu.getByRole("button", { name: "Link a page" }).click();
  const search = page.getByRole("dialog", { name: "Quick Find" });
  await expect(search).toBeVisible();
  await page.keyboard.type("Offsite");
  await search.getByRole("option", { name: /Offsite plan/ }).first().click();
  await expect(board).toHaveAttribute("data-objects", "4"); // Karte, Tinte, neue Karte, Verbindung
  await page.keyboard.press("ControlOrMeta+z");
  await expect(board).toHaveAttribute("data-objects", "2");
});

// BSD-268: Ändert jemand die Zeichnung, bevor der Text sie ersetzt, geht das Gelesene nicht verloren.
test("Handschrift: Ist die Zeichnung inzwischen anders, bleibt das Fenster mit dem Text stehen", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await board.focus();
  await page.keyboard.press("p");
  await stroke(page, curve(c.x - 260, c.y - 60, 8));
  await expect(board).toHaveAttribute("data-objects", "1");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number, images: boolean): void } }).__basedChat.useScript([{ text: "<transcript>Raum buchen</transcript>" }], 0, true));
  await page.keyboard.press("l");
  await stroke(page, [[c.x - 300, c.y - 110], [c.x - 110, c.y - 110], [c.x - 110, c.y - 10], [c.x - 300, c.y - 10], [c.x - 300, c.y - 110]]);
  await page.getByTestId("board-lasso-menu").getByRole("button", { name: "Read handwriting" }).click();
  const panel = page.getByTestId("board-reading");
  await panel.getByRole("button", { name: "Read", exact: true }).click();
  await expect(panel.getByRole("document")).toHaveText("Raum buchen");

  // Jemand anderes nimmt den Strich weg.
  await board.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(board).toHaveAttribute("data-objects", "0");
  await expect(panel.getByRole("document")).toHaveText("Raum buchen");
  await expect(panel.locator(".based-selection-note")).toContainText("The drawing has changed");
  await expect(panel.getByRole("button")).toHaveText(["Copy text", "Close"]);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-reading-changed-light.png` });
  await panel.getByRole("button", { name: "Copy text" }).click();
  await expect(page.getByTestId("copy-toast")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
});

// BSD-268: Handschrift lesen, mit nachgestellter Antwort. Gesendet wird erst nach „Read“, und nur die gewählten Striche.
test("Handschrift: Modell steht da, „Read“ schickt ein Bild der Auswahl, „Convert to text“ tauscht, ⌘Z holt die Tinte zurück", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await board.focus();
  await page.keyboard.press("p");
  await stroke(page, curve(c.x - 260, c.y - 60, 8));
  await stroke(page, curve(c.x + 160, c.y + 120, 8)); // bleibt draußen
  const lasso = async () => {
    await page.keyboard.press("l");
    await stroke(page, [[c.x - 300, c.y - 110], [c.x - 110, c.y - 110], [c.x - 110, c.y - 10], [c.x - 300, c.y - 10], [c.x - 300, c.y - 110]]);
    await page.getByTestId("board-lasso-menu").getByRole("button", { name: "Read handwriting" }).click();
  };
  const panel = page.getByTestId("board-reading");

  // Ohne Modell: ein Satz, was zu tun ist.
  await lasso();
  await expect(panel).toHaveAttribute("data-step", "blocked");
  await expect(panel.locator(".based-selection-note")).not.toBeEmpty();
  await expect(panel.getByRole("button")).toHaveText(["Close"]);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  await page.waitForFunction(() => "__basedChat" in globalThis);
  const answer = (script: unknown) => page.evaluate((s) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number, images: boolean): void } }).__basedChat.useScript(s, 0, true), script);
  await answer([[{ fail: "HTTP 529" }], [{ text: "<transcript>- Müller anrufen\n- Raum [?] buchen</transcript>" }]]);
  await page.keyboard.press("Escape");
  await lasso();
  await expect(panel.locator(".based-selection-note")).toHaveText("Based sends a picture of the selected strokes to Test model.");
  expect(await page.evaluate(() => "__basedPictures" in globalThis)).toBe(false); // noch nichts gesendet
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-reading-ready-light.png` });
  await page.keyboard.press("Enter");
  await expect(panel).toHaveAttribute("data-step", "failed");
  await expect(board).toHaveAttribute("data-objects", "2");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByRole("document")).toHaveText("- Müller anrufen\n- Raum [?] buchen");
  await expect(panel.locator(".based-selection-note")).toContainText("could not read");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-reading-light.png` });

  // Das Bild: weiß mit dunklen Strichen, so groß wie die Auswahl, ohne den zweiten Strich.
  const seen = await page.evaluate(async () => {
    const [request] = (globalThis as unknown as { __basedPictures: { images: { data: string }[]; history?: unknown }[] }).__basedPictures;
    const img = new Image();
    img.src = "data:image/png;base64," + request!.images[0]!.data;
    await img.decode();
    const cv = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }), x = cv.getContext("2d")!;
    x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, img.width, img.height).data;
    let dark = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i]! < 90) dark++;
    return { images: request!.images.length, history: request!.history, w: img.width, h: img.height, corner: px[0], dark: dark / (px.length / 4) };
  });
  expect(seen).toMatchObject({ images: 1, corner: 255 });
  expect(seen.history).toBeUndefined();
  expect(seen.w).toBeLessThan(3 * 220);
  expect(seen.h).toBeLessThan(3 * 160);
  expect(seen.dark).toBeGreaterThan(0.005);
  expect(seen.dark).toBeLessThan(0.3);

  await panel.getByRole("button", { name: "Convert to text" }).click();
  await expect(panel).toHaveCount(0);
  await expect(board.locator(".wb-live")).toHaveText("Converted to text");
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(board).toHaveAttribute("data-objects", "2");
  await page.keyboard.press("Escape");
  await lasso(); // die Tinte liegt wieder da
  await expect(panel).toBeVisible();
});

// Die Seite geht mit ⌘Z in den Papierkorb: Sonst läge beim nächsten Öffnen ihre große Karte neben dem Zettel.
/** Seiten im Papierkorb. Die Seitenleiste nennt die Zahl nicht. */
const trashed = (page: Page) => page.evaluate(() => (globalThis as unknown as { __based: { client: { getState(): { outline?: { trash: unknown[] } } } } }).__based.client.getState().outline?.trash.length ?? 0);

test("Lasso: ⌘Z nach „Turn into page“ räumt die Seite weg, ⇧⌘Z holt sie wieder", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await board.focus();
  await page.keyboard.press("n");
  await page.mouse.click(c.x, c.y);
  await page.keyboard.type("Offsite plan");
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await stroke(page, [[c.x - 200, c.y - 170], [c.x + 200, c.y - 170], [c.x + 200, c.y + 170], [c.x - 200, c.y + 170], [c.x - 200, c.y - 170]]);
  await page.getByTestId("board-lasso-menu").getByRole("button", { name: "Turn into page" }).click();
  await expect(board.locator(".wb-live")).toHaveText("Turned into the page “Offsite plan”");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => trashed(page)).toBe(1);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => trashed(page)).toBe(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => trashed(page)).toBe(1);
  // Weggehen und wiederkommen: nur der Zettel (WebKit in Playwright speichert nichts über ein Neuladen hinweg).
  await page.getByRole("treeitem", { name: /Welcome to Based/ }).first().click();
  await expect(board).toHaveCount(0);
  await page.getByRole("treeitem", { name: /Untitled board/ }).first().click();
  await expect(board).toHaveAttribute("data-objects", "1");
  await expect(page.locator(".wb-notice, [data-testid=board-notice]")).toHaveCount(0);
});

// Die Verbindung nach außen hängt an der Karte der neuen Seite; das ist keine Erwähnung der Seite.
test("Lasso: „Turn into page“ mit Verbindung nach außen lässt sich mehrmals zurücknehmen und wiederholen", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  const live = board.locator(".wb-live");
  await board.focus();
  for (const [dx, text] of [[-220, "Draft"], [220, "Outside"]] as const) {
    await page.keyboard.press("n");
    await page.mouse.click(c.x + dx, c.y);
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
  }
  await page.keyboard.press("a");
  await stroke(page, [[c.x - 220, c.y], [c.x, c.y + 10], [c.x + 220, c.y]]);
  await expect(board).toHaveAttribute("data-objects", "3");
  await page.keyboard.press("l");
  await stroke(page, [[c.x - 400, c.y - 170], [c.x - 50, c.y - 170], [c.x - 50, c.y + 170], [c.x - 400, c.y + 170], [c.x - 400, c.y - 170]]);
  await expect(board).toHaveAttribute("data-selected", "1");
  await page.getByTestId("board-lasso-menu").getByRole("button", { name: "Turn into page" }).click();
  await expect(live).toHaveText("Turned into the page “Draft”");
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => trashed(page)).toBe(1);
    await expect(board).toHaveAttribute("data-objects", "3");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => trashed(page)).toBe(0);
    await expect(board).toHaveAttribute("data-objects", "3");
  }
  await expect(page.getByTestId("board-notice")).toHaveCount(0);
  // Inzwischen in einem anderen Fenster endgültig gelöscht: ⇧⌘Z lässt alles, wie es ist, statt den Zettel zu nehmen.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => trashed(page)).toBe(1);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<unknown> } } }).__based.client.command({ op: "emptyTrash" }));
  await expect.poll(() => trashed(page)).toBe(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(page.getByTestId("board-notice")).toHaveText("The new page was deleted for good, so the board stays as it was.");
  await page.getByRole("treeitem", { name: /Welcome to Based/ }).first().click();
  await expect(board).toHaveCount(0);
  await page.getByRole("treeitem", { name: /Untitled board/ }).first().click();
  await expect(board).toHaveAttribute("data-objects", "3");
});

// Zwischen zwei Seitenkarten ist die Verbindung auch ein Link von Seite zu Seite; den schreibt das Board, niemand sonst.
test("Lasso: „Turn into page“ neben einer verknüpften Seite und zweimal nacheinander, ⌘Z räumt jede neue Seite weg", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  const menu = page.getByTestId("board-lasso-menu"), live = board.locator(".wb-live");
  const circle = (x: number, y: number, w: number, h: number) => stroke(page, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
  const undo = () => page.keyboard.press("ControlOrMeta+z"), redo = () => page.keyboard.press("ControlOrMeta+Shift+z");
  const note = async (dx: number, text: string) => {
    await page.keyboard.press("n");
    await page.mouse.click(c.x + dx, c.y);
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
  };
  const toPage = async (dx: number, title: string) => {
    await page.keyboard.press("l");
    await circle(c.x + dx - 130, c.y - 150, 260, 300);
    await expect(board).toHaveAttribute("data-selected", "1");
    await menu.getByRole("button", { name: "Turn into page" }).click();
    await expect(live).toHaveText(`Turned into the page “${title}”`);
  };
  await board.focus();
  await note(-220, "First");
  await note(220, "Second");
  await page.keyboard.press("a");
  await stroke(page, [[c.x - 220, c.y], [c.x, c.y + 10], [c.x + 220, c.y]]);
  await expect(board).toHaveAttribute("data-objects", "3");
  await toPage(-220, "First");
  await toPage(220, "Second");
  for (let i = 0; i < 2; i++) {
    await undo();
    await expect.poll(() => trashed(page)).toBe(1);
    await undo();
    await expect.poll(() => trashed(page)).toBe(2);
    await redo();
    await expect.poll(() => trashed(page)).toBe(1);
    await redo();
    await expect.poll(() => trashed(page)).toBe(0);
  }
  await undo();
  await undo();
  await expect.poll(() => trashed(page)).toBe(2);

  // Eine vorhandene Seite als Gegenstück.
  await page.keyboard.press("l");
  await circle(c.x - 350, c.y - 150, 260, 300);
  await menu.getByRole("button", { name: "Link a page" }).click();
  const search = page.getByRole("dialog", { name: "Quick Find" });
  await page.keyboard.type("Welcome");
  await search.getByRole("option", { name: /Welcome to Based/ }).first().click();
  await expect(board).toHaveAttribute("data-objects", "5");
  await board.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await circle(c.x - 350, c.y - 150, 260, 300);
  await expect(board).toHaveAttribute("data-selected", "1");
  await menu.getByRole("button", { name: "Turn into page" }).click();
  await expect(live).toHaveText("Turned into the page “First”");
  for (let i = 0; i < 2; i++) {
    await undo();
    await expect.poll(() => trashed(page)).toBe(3);
    await redo();
    await expect.poll(() => trashed(page)).toBe(2);
  }
  await expect(page.getByTestId("board-notice")).toHaveCount(0);
});

// Elija 17.11.: Text-Werkzeug – klicken und tippen; Auswahl umfärben; Rechtsklick nur mit Board-Einträgen.
test("Text-Werkzeug: klicken und tippen legt Text an; T und einfach lostippen auch", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await page.getByTestId("board-tool-text").click();
  await page.mouse.click(c.x - 200, c.y - 100);
  await expect(page.getByTestId("board-edit")).toBeFocused();
  await page.keyboard.type("Hello board");
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-objects", "1");
  await board.focus();
  await page.keyboard.press("t");
  await page.mouse.move(c.x + 100, c.y + 80);
  await page.keyboard.type("Second");
  await expect(page.getByTestId("board-edit")).toBeFocused();
  await expect(page.getByTestId("board-edit")).toHaveValue("Second");
  await page.keyboard.press("Escape");
  await expect(board).toHaveAttribute("data-objects", "2");
});

test("Auswahl umfärben über die Farbleiste; Rechtsklick zeigt nur Board-Einträge", async ({ page, browserName }) => {
  await fresh(page);
  const board = await newBoard(page);
  const c = await center(page);
  await board.focus();
  await page.keyboard.press("p");
  await stroke(page, curve(c.x - 260, c.y - 60));
  await page.keyboard.press("v");
  await page.keyboard.press("ControlOrMeta+a");
  const bar = page.getByTestId("board-selbar");
  await expect(bar).toBeVisible();
  await page.getByTestId("board-sel-stroke-red").click();
  await expect(page.getByTestId("board-sel-stroke-red")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(0, 0);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-selbar-light.png` });
  await page.mouse.click(c.x + 250, c.y + 150, { button: "right" });
  const ctx = page.getByRole("menu").last();
  await expect(ctx.getByRole("menuitem", { name: "Select all" })).toBeVisible();
  await expect(ctx.getByRole("menuitem", { name: "Settings" })).toHaveCount(0);
  await expect(ctx.getByRole("menuitem", { name: /^Background/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("Whiteboard in einer Seite: /whiteboard legt ein Board an, das in der Seite als Fläche erscheint", async ({ page, browserName }) => {
  await fresh(page);
  const id = await page.evaluate(async () => {
    const b = (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based;
    return b.client.command({ op: "createPage", title: "Notes with a board" });
  });
  await page.goto(`/#page-${id}`);
  const editor = page.getByTestId("block-editor");
  await expect(editor).toBeVisible();
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("/whiteboard");
  await page.keyboard.press("Enter");
  const block = page.getByTestId("board-block");
  await expect(block).toBeVisible();
  await expect(page).toHaveURL(new RegExp(id)); // in der Seite geblieben
  await expect(block.getByTestId("board")).toBeVisible();
  // Auf der eingebetteten Fläche zeichnen
  const b = (await block.getByTestId("board").boundingBox())!;
  await block.getByTestId("board").focus();
  await page.keyboard.press("n");
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.type("inside");
  await page.keyboard.press("Escape");
  await expect(block.getByTestId("board")).toHaveAttribute("data-objects", "1");
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-in-page-light.png` });
});

// BSD-269: Der Block heißt im Menü auch „drawing“; „Open as board“ steht ohne Überfahren da und öffnet ihn als volles Board.
test("/drawing legt den Zeichenblock an, „Open as board“ öffnet ihn als volles Board, Zurück führt in die Seite", async ({ page }) => {
  await fresh(page);
  const id = await page.evaluate(async () => {
    const b = (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based;
    return b.client.command({ op: "createPage", title: "Notes with a drawing" });
  });
  await page.goto(`/#page-${id}`);
  const editor = page.getByTestId("block-editor");
  await expect(editor).toBeVisible();
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("/drawing");
  await page.keyboard.press("Enter");
  const block = page.getByTestId("board-block");
  const b = (await block.getByTestId("board").boundingBox())!;
  await block.getByTestId("board").focus();
  await page.keyboard.press("p");
  await stroke(page, curve(b.x + b.width / 2 - 60, b.y + b.height / 2, 8));
  await expect(block.getByTestId("board")).toHaveAttribute("data-objects", "1");
  await page.mouse.move(0, 0);
  const open = block.getByRole("button", { name: "Open as board" });
  await expect(open).toBeVisible();
  await open.click();
  await expect(page.getByTestId("board-block")).toHaveCount(0);
  await expect(page).not.toHaveURL(new RegExp(id));
  await expect(page.getByTestId("board")).toHaveAttribute("data-objects", "1");
  await page.goBack();
  await expect(page.getByTestId("board-block").getByTestId("board")).toHaveAttribute("data-objects", "1");
});

// Elija 18.11.: eine Unterseite, die in der Seitenleiste unter einem Board angelegt wird, liegt als Karte auf dem Board.
test("Unterseite über die Seitenleiste: erscheint als Karte auf dem Board", async ({ page }) => {
  await fresh(page);
  const board = await newBoard(page);
  await expect(board).toHaveAttribute("data-objects", "0");
  const item = page.getByRole("treeitem", { name: "Untitled board" });
  await item.hover();
  await page.getByRole("button", { name: "Add a page inside Untitled board" }).click();
  await expect(page.getByTestId("block-editor")).toBeVisible(); // die neue Seite ist offen
  await item.click();
  await expect(page.getByTestId("board")).toHaveAttribute("data-objects", "1");
});

// Elija 18.11.: Board in der Seite – Kopf wie eine Seite (Icon änderbar), Ausschnitt sperren, Doppelklick betritt.
test("Board in der Seite: Icon ändern, Ausschnitt sperren, Doppelklick zum Betreten, Esc verlässt", async ({ page, browserName }) => {
  await fresh(page);
  const id = await page.evaluate(async () => {
    const b = (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based;
    return b.client.command({ op: "createPage", title: "Notes with a locked board" });
  });
  await page.goto(`/#page-${id}`);
  const editor = page.getByTestId("block-editor");
  await expect(editor).toBeVisible();
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("/whiteboard");
  await page.keyboard.press("Enter");
  const block = page.getByTestId("board-block");
  await expect(block.getByTestId("board")).toBeVisible();

  // Icon: Standard ist das Board-Icon, ein Klick öffnet den Picker
  await block.getByRole("button", { name: "Change icon" }).click();
  await expect(page.locator(".bx-callout-picker")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".bx-callout-picker")).toHaveCount(0);

  // Sperren: danach liegt eine Fläche darüber, das Board nimmt keine Bedienung an
  await block.hover();
  await block.getByTestId("board-lock").click();
  await expect(block).toHaveAttribute("data-locked", "");
  const shield = block.getByTestId("board-shield");
  await expect(shield).toBeVisible();
  const zoomBefore = await block.getByTestId("board").getAttribute("data-zoom");

  // Doppelklick betritt: Fläche weg, Board bedienbar; Esc verlässt
  await shield.dblclick();
  await expect(block).toHaveAttribute("data-entered", "");
  await expect(shield).toHaveCount(0);
  await block.getByTestId("board").focus();
  await page.keyboard.press("Escape");
  await expect(block).not.toHaveAttribute("data-entered", "");
  await expect(block.getByTestId("board-shield")).toBeVisible();
  if (zoomBefore !== null) await expect(block.getByTestId("board")).toHaveAttribute("data-zoom", zoomBefore);

  // Betreten und daneben klicken verlässt auch
  await block.getByTestId("board-shield").dblclick();
  await expect(block).toHaveAttribute("data-entered", "");
  await page.getByLabel("Page title").click();
  await expect(block.getByTestId("board-shield")).toBeVisible();

  // Entsperren
  await block.getByTestId("board-lock").click();
  await expect(block).not.toHaveAttribute("data-locked", "");
  await expect(block.getByTestId("board-shield")).toHaveCount(0);
  await page.mouse.move(0, 0);
  expect(await overflows(page)).toEqual([]);
  if (PHOTOS && browserName === "chromium") await page.screenshot({ path: `${SHOTS}board-in-page-header-light.png` });
});

// BSD-267: Form der Verbindung im Kontextmenü – gebogen (Standard), gerade, gewinkelt; Häkchen an der Form.
for (const theme of ["light", "dark"] as const) {
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Verbindung ${w} × ${h} ${theme}: Form im Rechtsklick-Menü wählen, Häkchen folgt, Undo holt die alte Form zurück`, async ({ page, browserName }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/");
      await page.evaluate(() => { const a = localStorage.getItem("based.appearance"); localStorage.clear(); if (a) localStorage.setItem("based.appearance", a); });
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      const board = await newBoard(page);
      // 900 × 600: neben Icon-Leiste und Seitenbaum ist die Fläche schmaler; die Zettel rücken zusammen, damit kein
      // Klick auf der Übersichtskarte unten rechts landet
      const narrow = w < 1000;
      const a = await placeNote(page, narrow ? -180 : -260, -120);
      const b = await placeNote(page, narrow ? 120 : 160, narrow ? 80 : 120);
      await page.keyboard.press("a");
      await stroke(page, [[a.x, a.y], [(a.x + b.x) / 2, (a.y + b.y) / 2], [b.x, b.y]]);
      await expect(board).toHaveAttribute("data-objects", "3");
      await page.keyboard.press("v");
      await page.keyboard.press("ControlOrMeta+a");
      const menu = async () => {
        await page.mouse.click(a.x, b.y, { button: "right" });
        const ctx = page.getByRole("menu").last();
        await expect(ctx.getByRole("menuitem", { name: "Curved line" })).toBeVisible();
        return ctx;
      };
      const checked = (ctx: ReturnType<Page["getByRole"]>, name: string) => ctx.getByRole("menuitem", { name }).locator(".nf-check");
      let ctx = await menu();
      await expect(checked(ctx, "Curved line")).toHaveCount(1);
      await expect(checked(ctx, "Elbow line")).toHaveCount(0);
      await ctx.getByRole("menuitem", { name: "Elbow line" }).click();
      ctx = await menu();
      await expect(checked(ctx, "Elbow line")).toHaveCount(1);
      await expect(checked(ctx, "Curved line")).toHaveCount(0);
      expect(await overflows(page)).toEqual([]);
      await page.waitForTimeout(250); // Menü ganz eingeblendet
      expect(await overlaps(page)).toEqual([]);
      if (PHOTOS && browserName === "chromium" && w === 1280) await page.screenshot({ path: `${SHOTS}board-line-shape-${theme}.png` });
      await page.keyboard.press("Escape");
      await board.focus();
      await page.keyboard.press("ControlOrMeta+z");
      ctx = await menu();
      await expect(checked(ctx, "Curved line")).toHaveCount(1);
      await page.keyboard.press("Escape");
      // Nur Zettel gewählt: keine Linien-Einträge.
      await page.mouse.click(a.x, a.y);
      await page.mouse.click(a.x, b.y, { button: "right" });
      await expect(page.getByRole("menu").last().getByRole("menuitem", { name: "Select all" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Curved line" })).toHaveCount(0);
      await page.keyboard.press("Escape");
    });
  }
}
