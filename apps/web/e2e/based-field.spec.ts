// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillWorkspace } from "./full-workspace.js";
import { classicHome } from "./classic-home.js";

// Das Eingabefeld an Based auf Home und im Chat daneben (Elijá, 25. 12. 2026): langer Text stand in einer schmalen Spalte neben
// den Knöpfen, Senden links in einer zweiten Zeile, oben war die erste Zeile angeschnitten. Im Panel rechts blieb vom Modell
// „Claude · …“, und breiter gezogen sprang es über den Inhalt und ließ sich nicht mehr schmaler ziehen.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const LONG = ["Plan the spring garden with raised beds and compare three suppliers for soil and wood.",
  "List what the team decided last week, who owns each step, and which questions are still open before the order goes out on Friday.",
  "Then write a short summary for the shared page.",
  "Keep the tone friendly and add the costs per bed, the delivery window and a note about the water connection on the north side."].join("\n\n");
const panel = (page: Page) => page.getByTestId("chat-panel");

/** Voller Workspace auf Home mit einem Abo-Modell, das Denkstufen hat; so stehen alle Auswahlen im Feld. */
async function setup(page: Page, theme = "light") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ agentDetails: true, theme: t })), theme);
  await page.context().route("https://home.example/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/coding/models") ? { agent: "claude", current: "default", at: 1, models: [{ id: "default", name: "Default (recommended)" }, { id: "opus", name: "Opus 5.6", efforts: [{ id: "medium", name: "Medium" }, { id: "high", name: "High" }] }] }
      : path.endsWith("/providers") ? { providers: [{ id: "claude", ready: true, summary: "Test" }], model: { ready: true, ref: "claude/auto", source: "plan" } }
      : path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false } : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 }
      : path.endsWith("/accounts") ? { accounts: [] } : { seq: 0, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("/#prefs-sync");
  await page.locator('[data-testid="based-root"][data-ready]').waitFor();
  await page.getByLabel("Server URL").fill("https://home.example");
  await page.getByLabel("Token", { exact: true }).fill("token-for-test");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  await page.waitForFunction(() => "__based" in globalThis);
  await fillWorkspace(page);
  await page.goto("/#home");
  await page.getByTestId("home-planner").getByRole("button").first().click();
  await page.getByRole("option", { name: /Claude · Opus/ }).first().click();
  await expect(page.getByTestId("home-planner")).toContainText("Opus 5.6");
}

/** Text über die ganze Breite, ganze Zeilen, Knöpfe darunter und im Feld, Senden rechts, keine Auswahl gekürzt oder gerahmt. */
async function wellFormed(field: Locator, height: number, message: string) {
  const at = () => field.evaluate((f, limit) => {
    const area = f.querySelector("textarea")!, a = area.getBoundingClientRect(), box = f.getBoundingClientRect();
    const buttons = [...f.querySelectorAll<HTMLElement>(".composer-bar button")].filter((b) => b.getClientRects().length);
    const send = f.querySelector(".send")!.getBoundingClientRect(), lines = a.height / parseFloat(getComputedStyle(area).lineHeight);
    return {
      narrow: a.width < box.width * 0.9,
      cut: Math.abs(lines - Math.round(lines)) > 0.1 || (area.scrollHeight > area.clientHeight + 1 && lines < 3),
      tall: box.height > limit,
      beside: buttons.filter((b) => b.getBoundingClientRect().top < a.bottom - 1).length,
      outside: buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.left < box.left || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5; }).length,
      rows: new Set(buttons.map((b) => { const r = b.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / 8); })).size > 2 ? "more than two rows" : "",
      sendRight: box.right - send.right < 16 && box.bottom - send.bottom < 16,
      shortened: buttons.filter((b) => [b, ...b.querySelectorAll<HTMLElement>("span")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === "ellipsis")).map((b) => b.innerText),
      framed: buttons.filter((b) => b.closest(".based-picker, .based-quick")).filter((b) => { const s = getComputedStyle(b); return s.boxShadow !== "none" || (s.borderTopWidth !== "0px" && s.borderTopColor !== "rgba(0, 0, 0, 0)"); }).map((b) => b.innerText),
    };
  }, height * 0.45);
  await expect.poll(at, { message }).toEqual({ narrow: false, cut: false, tall: false, beside: 0, outside: 0, rows: "", sendRight: true, shortened: [], framed: [] });
}

test("Chat mit sichtbarer Chatliste zeigt „Set up a model“ vollständig", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#chat");
  const chat = page.getByTestId("chat-page");
  for (const width of [900, 700]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(chat.getByTestId("chat-side")).toBeVisible();
    const model = chat.getByTestId("model-setup").getByText("Set up a model", { exact: true });
    await expect(model).toBeVisible();
    await expect.poll(() => model.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await wellFormed(chat.locator(".composer-field"), 600, "Leerer Chat mit Chatliste · " + width);
  }
});

// Eine Kante „none“ in der Liste der Schatten machte die ganze Angabe ungültig: Menüs und Fenster standen ohne Schatten da.
for (const theme of ["light", "dark"]) test(`Die Auswahl am Feld hebt sich mit einem Schatten ab (${theme})`, async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#chat");
  // the material of Apple platforms, also where the test runs on Linux
  await page.evaluate(() => { document.documentElement.dataset.material = "glass"; });
  await page.getByTestId("chat-page").locator("textarea.composer-input").fill("@");
  const list = page.locator(".based-field-list");
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");
});

for (const theme of ["light", "dark"]) {
  test(`Eingabefeld auf Home und im Chat: langer Text, alle Größen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await setup(page, theme);
    const home = page.locator(".home-dock .composer-field"), chat = panel(page).locator(".composer-field");
    const shoot = async (name: string, width: number) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      await page.waitForTimeout(250);
      await page.screenshot({ path: `test-results/screens/web-based-field-${name}-${theme}-${width}.png` });
    };
    for (const [name, text] of [["empty", ""], ["long", LONG]] as const) {
      await page.locator("#home-ask").fill(text);
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await wellFormed(home, size.height, `Home ${name} ${size.width}`);
        await shoot(name, size.width);
      }
    }
    await page.keyboard.press("ControlOrMeta+j");
    await panel(page).getByRole("button", { name: /^Model:/ }).click();
    await page.getByRole("option", { name: /Claude · Opus/ }).first().click();
    await expect(panel(page).getByTestId("chat-model-thinking")).toBeVisible();
    await panel(page).getByLabel("Ask Based").fill(LONG);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await wellFormed(chat, size.height, `Chat ${size.width}`);
      await wellFormed(home, size.height, `Home neben dem Chat ${size.width}`);
      await shoot("chat", size.width);
    }
  });
}

test("Home hinter einem langen Text lässt sich ganz hervorrollen", async ({ page }) => {
  await classicHome(page);
  await page.setViewportSize(SIZES[0]!);
  await setup(page);
  await page.locator("#home-ask").fill(LONG);
  await expect.poll(async () => {
    await page.locator(".home-side").evaluate((e) => { e.scrollTop = e.scrollHeight; });
    const last = (await page.locator(".home-side").getByRole("button", { name: "New project" }).last().boundingBox())!;
    return last.y + last.height - (await page.locator(".home-dock .composer-field").boundingBox())!.y;
  }).toBeLessThanOrEqual(0);
});

test("Chat breiter ziehen: bleibt neben Home, behält den Griff und geht wieder zurück", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setup(page);
  await page.keyboard.press("ControlOrMeta+j");
  const dock = page.getByTestId("chat-dock"), grip = page.getByRole("separator", { name: "Resize chat" });
  const drag = async (to: number) => {
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, 300);
    await page.mouse.down();
    await page.mouse.move(to, 300, { steps: 6 });
    await page.mouse.up();
  };
  await drag(500);
  await expect(dock).not.toHaveAttribute("data-floating");
  const main = (await page.locator("main.main").boundingBox())!, wide = (await dock.boundingBox())!;
  expect(main.width).toBeGreaterThanOrEqual(479);
  expect(main.x + main.width).toBeLessThanOrEqual(wide.x + 1);
  // In der einen Spalte rollt die Agenda hinter dem Feld durch, ihre stehenden Überschriften liegen nicht darüber
  const field = (await page.locator(".home-dock .composer-field").boundingBox())!;
  for (let y = field.y + 4; y < field.y + field.height; y += 8)
    expect(await page.evaluate(([x, top]) => !!document.elementFromPoint(x!, top!)?.closest(".home-dock"), [field.x + 40, y]), `Punkt ${y}`).toBe(true);
  // Ein Klick in die Seite schließt das Panel nicht
  await page.mouse.click(main.x + 200, 76);
  await expect(dock).toBeVisible();
  await drag(1512 - 340);
  await expect.poll(async () => Math.round((await dock.boundingBox())!.width)).toBeLessThanOrEqual(345);
  await wellFormed(panel(page).locator(".composer-field"), 982, "schmales Panel");
  expect(errors, "Messen beim Ziehen meldet keinen Fehler (Safari: „ResizeObserver loop“)").toEqual([]);
});
