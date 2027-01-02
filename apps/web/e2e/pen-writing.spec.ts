// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: mit dem Stift in Textblöcke schreiben. Playwright kennt keinen Stift, deshalb nachgestellte Zeigerereignisse.
import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

test.use({ hasTouch: true });

const portOf = (s: Server) => (s.address() as AddressInfo).port;
const PHOTOS = process.env.BASED_SCREENSHOTS === "1";
const shot = (page: Page, name: string) => (PHOTOS ? page.screenshot({ path: `test-results/screens/${name}.png` }) : Promise.resolve());
const pictures = (page: Page) => page.evaluate(() => (globalThis as unknown as { __basedPictures?: unknown[] }).__basedPictures?.length ?? 0);

/** Striche mit dem Stift, versetzt zu (x, y). */
async function write(page: Page, x: number, y: number, strokes: number[][][] = [[[0, 0], [20, 0]], [[10, 0], [9, 22]], [[26, 14], [36, 12], [30, 8], [24, 16], [36, 21]]]) {
  await page.evaluate(({ x, y, strokes }) => {
    const fire = (type: string, [dx, dy]: number[]) => {
      const at = { clientX: x + dx!, clientY: y + dy! }, to = document.elementFromPoint(at.clientX, at.clientY) ?? document.body;
      to.dispatchEvent(new PointerEvent(type, { ...at, pointerId: 77, pointerType: "pen", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.6, bubbles: true, cancelable: true }));
    };
    for (const s of strokes) { fire("pointerdown", s[0]!); for (const p of s.slice(1)) fire("pointermove", p); fire("pointerup", s.at(-1)!); }
  }, { x, y, strokes });
}

async function notes(page: Page, pen: boolean) {
  // Safari auf dem iPad meldet fünf Berührungspunkte, Playwrights WebKit trotz hasTouch keinen.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5, configurable: true }));
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  if (pen) {
    await page.evaluate(() => { location.hash = "#prefs-editor"; });
    const toggle = page.getByRole("switch", { name: "Write with a pen" });
    await expect(toggle).not.toBeChecked(); // Standard aus
    await toggle.click();
    await expect(toggle).toBeChecked();
  }
  return sheet(page);
}
/** Neue Seite mit einer Zeile, die Schreibmarke steht darin. */
async function sheet(page: Page) {
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Shopping" }));
  await page.goto(`/#page-${id}`);
  await page.getByTestId("block-editor-tail").click();
  await page.keyboard.type("Today");
  const line = page.locator("[data-editable-id]", { hasText: "Today" });
  await expect(line).toBeVisible();
  const box = (await line.boundingBox())!;
  return { line, id, x: box.x + 90, y: box.y + 4 };
}
const answer = async (page: Page, script: unknown) => {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((s) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number, images: boolean): void } }).__basedChat.useScript(s, 0, true), script);
};

test("Abgelaufene Tinte verschwindet nach dem Start, auch wenn niemand eine Seite öffnet", async ({ page }) => {
  const key = "based.pen.ink:one:p1:x.1";
  await page.addInitScript((k) => localStorage.setItem(k, JSON.stringify({ at: 0, b: [{ s: [{ w: 2, m: 0, p: [0, 0, 50] }] }] })), key);
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
});

test("Ausgeschaltet schreibt der Stift keine Tinte und sendet nichts", async ({ page }) => {
  const { x, y } = await notes(page, false);
  await write(page, x, y);
  await expect(page.getByTestId("pen-ink")).toHaveCount(0);
  expect(await pictures(page)).toBe(0);
});

test("Eingeschaltet: erst fragt das Modell, dann wird Geschriebenes beim Absetzen Text; Unleserliches und Fehler lassen die Tinte stehen", async ({ page }) => {
  const { line, x, y } = await notes(page, true);
  await answer(page, [[{ text: "<transcript>buy tea</transcript>" }], [{ text: "<transcript>call [?]</transcript>" }], [{ fail: "HTTP 529" }], [{ text: "<transcript>- milk\n- bread</transcript>" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink");

  await write(page, x, y);
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(panel).toContainText("Each time you pause, Based sends a picture of what you wrote with the pen to Test model.");
  expect(await pictures(page)).toBe(0);
  await shot(page, "pen-ask-light");
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(line).toHaveText("Today buy tea");
  await expect(ink).toHaveAttribute("data-strokes", "0");

  // Ab jetzt ohne Frage, aber Unleserliches steht erst zur Prüfung da.
  await write(page, x + 120, y);
  await expect(panel.getByRole("document")).toHaveText("call [?]");
  await expect(line).toHaveText("Today buy tea");
  await shot(page, "pen-unclear-light");
  await panel.getByRole("button", { name: "Discard" }).click();
  await expect(ink).toHaveAttribute("data-strokes", "0");

  await write(page, x, y + 60);
  await expect(panel.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator('.bx2-block[data-type="bulletedList"]')).toHaveText([/milk/, /bread/]);
  // Vier verschiedene Antworten der Reihe nach, also vier Anfragen; sichtbar bleibt davon nur die letzte.
  expect(await pictures(page)).toBe(1);
});

for (const [width, height] of [[375, 812], [820, 1100]] as const) test(`Die Frage steht bei ${width} px unter der Schrift und ganz im Bild`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const { x, y } = await notes(page, true);
  await answer(page, [[{ text: "<transcript>call [?]</transcript>" }]]);
  const panel = page.getByTestId("pen-panel");
  for (const at of [x, width - 70]) {
    await write(page, at, y);
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThan(y + 22);
    expect(box.x).toBeLessThan(at + 36);
    expect(box.x + box.width).toBeGreaterThan(at);
    await panel.getByRole("button", { name: "Discard" }).click();
  }
});

test("Ein Tipp mit dem Stift setzt die Schreibmarke, Knöpfe bleiben bedienbar", async ({ page }) => {
  const { line, y } = await notes(page, true);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const box = (await line.boundingBox())!;
  await write(page, box.x + 1, y + 8, [[[0, 0], [1, 0]]]);
  await expect(line).toBeFocused();
  await page.keyboard.type("X");
  await expect(line).toHaveText("XToday");
  await expect(page.getByTestId("pen-ink")).toHaveAttribute("data-strokes", "0");
});

test("Weitertippen erlaubt nichts: Das Fenster nimmt keinen Fokus, F6 führt hinein, Esc zurück", async ({ page }) => {
  const { line, x, y } = await notes(page, true);
  await answer(page, [[{ text: "<transcript>call [?]</transcript>" }], [{ fail: "HTTP 529" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink");
  await write(page, x, y);
  // Länger als die Pause tippen, mit Leertasten und Enter-losem Ende: Das Fenster geht dabei auf.
  await page.keyboard.type(" and then some more words", { delay: 110 });
  await expect(panel.getByRole("button", { name: "Allow" })).toBeVisible();
  await page.keyboard.type(" go on");
  await expect(line).toHaveText("Today and then some more words go on");
  await expect(line).toBeFocused();
  expect(await pictures(page)).toBe(0);
  await page.waitForTimeout(300);
  await expect(panel).toHaveAttribute("data-step", "ask");

  await expect(panel.getByText("moves to these buttons")).toBeVisible();
  await page.keyboard.press("F6");
  await expect(panel.getByRole("button", { name: "Allow" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(line).toBeFocused();
  await expect(panel).toBeVisible();

  // Auch „Use text“ und „Try again“ holen sich nichts.
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(panel).toHaveAttribute("data-step", "unclear");
  await line.click();
  await page.keyboard.type("  ");
  await expect(panel).toHaveAttribute("data-step", "unclear");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel).toHaveAttribute("data-step", "stuck");
  await line.click();
  await page.keyboard.type("  ");
  await expect(panel).toHaveAttribute("data-step", "stuck");
  await expect(ink).toHaveAttribute("data-strokes", "3");
});

test("Seite verlassen und zurück: Was noch kein Text ist, steht wieder da; „Discard“ lässt sich zurücknehmen", async ({ page, browserName }) => {
  const { line, id, x, y } = await notes(page, true);
  await answer(page, [[{ fail: "HTTP 529" }], [{ text: "<transcript>buy tea</transcript>" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink");
  await write(page, x, y);
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(panel).toHaveAttribute("data-step", "stuck");
  await page.evaluate(() => { location.hash = "#home"; });
  await expect(ink).toHaveCount(0);
  await page.evaluate((to) => { location.hash = `#page-${to}`; }, id);
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(panel).toContainText("This handwriting is not text yet.");
  await expect(panel).toBeInViewport({ ratio: 1 });
  await shot(page, "pen-kept-light");

  await panel.getByRole("button", { name: "Discard" }).click();
  await expect(ink).toHaveAttribute("data-strokes", "0");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(ink).toHaveAttribute("data-strokes", "3");

  // Playwrights WebKit hebt den Workspace beim Neuladen nicht auf.
  if (browserName === "chromium") {
    await page.reload();
    await expect(ink).toHaveAttribute("data-strokes", "3");
    await answer(page, [[{ text: "<transcript>buy tea</transcript>" }]]);
  }
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(line).toHaveText("Today buy tea");
  await expect(ink).toHaveAttribute("data-strokes", "0");
});

test("Hängt der Anbieter, halten „Stop“ und Esc an, und die Tinte bleibt", async ({ page }) => {
  const { line, x, y } = await notes(page, true);
  await answer(page, [[{ hold: true }], [{ hold: true }], [{ text: "<transcript>buy tea</transcript>" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink"), note = page.getByTestId("pen-note");
  await write(page, x, y);
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(note).toContainText("is reading…");
  await shot(page, "pen-reading-light");
  await note.getByRole("button", { name: "Stop" }).click();
  await expect(panel).toContainText("Stopped. This handwriting is not text yet.");
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(note).toBeVisible();
  // Ein offenes Menü geht vor: Das erste Esc schließt es, erst das zweite hält an.
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" /");
  await expect(page.getByTestId("slash-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("slash-menu")).toHaveCount(0);
  await expect(note).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(panel).toContainText("Stopped.");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(line).toHaveText("Today buy tea");
});

/** Sperren und entsperren wie ein Mensch, über das Seitenmenü. */
async function lock(page: Page) {
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Lock page/ }).click();
  await page.keyboard.press("Escape");
}
const command = (page: Page, c: object) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command(c: object): Promise<unknown> } } }).__based.client.command(x), c);

test("Gesperrt oder im Papierkorb: Nichts wird gesendet oder eingesetzt, danach steht die Tinte wieder da", async ({ page }) => {
  const { line, id, x, y } = await notes(page, true);
  await answer(page, [[{ text: "<transcript>call [?]</transcript>" }], [{ text: "<transcript>buy tea</transcript>" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink"), text = page.locator("[data-editable-id]").first();
  await write(page, x, y);
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(panel).toHaveAttribute("data-step", "unclear");
  expect(await pictures(page)).toBe(1);

  // Unklar gelesen, dann gesperrt.
  await lock(page);
  await expect(ink).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(text).toHaveText("Today");
  await lock(page);
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(panel.getByRole("document")).toHaveText("call [?]");

  // Ebenso im Papierkorb.
  await command(page, { op: "trash", ids: [id] });
  await expect(page.locator(".trash-banner")).toBeVisible();
  await expect(ink).toHaveCount(0);
  await command(page, { op: "restore", ids: [id] });
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(line).toHaveText("Today");
  await panel.getByRole("button", { name: "Use text" }).click();
  await expect(line).toHaveText("Today call [?]");

  // Innerhalb der Schreibpause gesperrt: gar nicht erst senden.
  const trashed = page.evaluate((i) => new Promise<void>((done) => setTimeout(() => void (globalThis as unknown as { __based: { client: { command(c: object): Promise<unknown> } } }).__based.client.command({ op: "trash", ids: [i] }).then(() => done()), 200)), id);
  await write(page, x + 130, y);
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await trashed;
  await expect(ink).toHaveCount(0);
  await page.waitForTimeout(1500);
  await command(page, { op: "restore", ids: [id] });
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(panel).toContainText("This handwriting is not text yet.");
  await expect(line).toHaveText("Today call [?]");
  // Die zweite Antwort ist noch nicht verbraucht: Es ging nichts hinaus.
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(line).toHaveText("Today call [?] buy tea");
});

test("Beim Lesen verlassen und gleich zurück: Die Tinte steht sofort da und lässt sich noch einmal lesen", async ({ page }) => {
  const { line, id, x, y } = await notes(page, true);
  await answer(page, [[{ hold: true }], [{ text: "<transcript>buy tea</transcript>" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink");
  await write(page, x, y);
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByTestId("pen-note")).toContainText("is reading…");
  await page.evaluate(() => { location.hash = "#home"; });
  await expect(ink).toHaveCount(0);
  await page.evaluate((to) => { location.hash = `#page-${to}`; }, id);
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(panel).toContainText("This handwriting is not text yet.");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(line).toHaveText("Today buy tea");
  await expect(ink).toHaveAttribute("data-strokes", "0");
});

test("Leitet ein erlaubtes lokales Modell um, geht kein Bild an das neue Ziel", async ({ page }) => {
  const got: string[] = [];
  const elsewhere = createServer((req, res) => { got.push(req.method ?? ""); res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" }).end(); });
  const local = createServer((req, res) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Private-Network": "true" };
    if (req.method === "POST") { got.push("asked"); req.resume(); return res.writeHead(307, { ...headers, Location: `http://127.0.0.1:${portOf(elsewhere)}/v1/chat/completions` }).end(); }
    return res.writeHead(200, { ...headers, "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "eyes" }] }));
  });
  await Promise.all([local, elsewhere].map((s) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r))));
  try {
    await page.addInitScript((port) => {
      localStorage.setItem("based.ai", JSON.stringify({ model: "ollama/eyes", providers: { ollama: { baseURL: `http://127.0.0.1:${port}/v1`, models: ["eyes"] } } }));
    }, portOf(local));
    const { x, y } = await notes(page, true), panel = page.getByTestId("pen-panel");
    await write(page, x, y);
    await panel.getByRole("button", { name: "Allow" }).click();
    await expect(panel).toContainText("Based never follows a redirect with a picture.", { timeout: 30_000 });
    await expect(page.getByTestId("pen-ink")).toHaveAttribute("data-strokes", "3");
    expect(new Set(got)).toEqual(new Set(["asked"]));
  } finally {
    local.close();
    elsewhere.close();
  }
});

test("Zeigt die Adresse eines erlaubten lokalen Modells auf einen anderen Rechner, fragt Based neu und sendet nichts", async ({ page }) => {
  const sent: string[] = [];
  const reply = [{ choices: [{ index: 0, delta: { role: "assistant", content: "<transcript>buy tea</transcript>" } }] }, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  await page.context().route(/^https?:\/\/(localhost:11434|models\.example)\//, (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (route.request().method() !== "POST") return route.fulfill({ json: { data: [{ id: "eyes" }] }, headers });
    sent.push(new URL(route.request().url()).host);
    return route.fulfill({ body: reply, contentType: "text/event-stream", headers });
  });
  await page.addInitScript(() => {
    if (!localStorage.getItem("based.ai")) localStorage.setItem("based.ai", JSON.stringify({ model: "ollama/eyes", providers: { ollama: { baseURL: "http://localhost:11434/v1", models: ["eyes"] } } }));
  });
  const first = await notes(page, true), panel = page.getByTestId("pen-panel");
  await write(page, first.x, first.y);
  await expect(panel).toContainText("reads what you write with the pen on this device");
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(first.line).toHaveText("Today buy tea");
  expect(sent).toEqual(["localhost:11434"]);

  await page.evaluate(() => {
    for (const key of ["based.ai", "based.ai.models"]) {
      const raw = localStorage.getItem(key);
      if (raw) localStorage.setItem(key, raw.replaceAll("http://localhost:11434", "https://models.example"));
    }
  });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const next = await sheet(page);
  await write(page, next.x, next.y);
  await expect(panel).toContainText("Based sends a picture of what you wrote with the pen to");
  expect(sent).toEqual(["localhost:11434"]);
});
