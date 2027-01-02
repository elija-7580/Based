// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zweite Spalte (Elijá 26.12.2026): Name des Bereichs als Kopf, Leiste eine Farbe bis zum Fensterrand, bei Agents nur die
// täglichen Orte und der Rest unter „More“, eine Zeile je Chat nach Tagen, Suche als Zeichen. Skills: team-skills.spec.ts.
import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, hash: string, width = 1280, height = 820) {
  await page.setViewportSize({ width, height });
  await page.goto("/" + hash);
  await expect(page.getByTestId("area-column")).toBeVisible();
}

async function chats(page: Page, titles: readonly string[]) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  for (const [i, title] of titles.entries()) {
    if (i) await page.getByTestId("chat-page").getByRole("button", { name: "New chat", exact: true }).click();
    await page.evaluate((t) => {
      const chat = (globalThis as unknown as { __basedChat: { useScript(s: unknown): void; controller: { send(t: string): void } } }).__basedChat;
      chat.useScript([{ text: "Done." }]);
      chat.controller.send(t);
    }, title);
    await expect(page.getByTestId("chat-side").getByRole("listitem").filter({ hasText: title })).toBeVisible();
    await expect(page.getByTestId("answer-text").first()).toContainText("Done.");
  }
}

for (const theme of ["light", "dark"] as const) test(`Mac: Leiste eine Farbe bis zum Rand, Kopf der Spalte auf Höhe des Seitenkopfs (${theme})`, async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await open(page, "#tasks");
  await page.evaluate(() => { document.documentElement.dataset.shell = "desktop"; });
  const look = () => page.evaluate(() => {
    // die erste gefüllte Fläche unter einem Punkt; die Leiste malt Farbe und Trennlinie als einen Verlauf
    const fill = (x: number, y: number) => document.elementsFromPoint(x, y).map((e) => getComputedStyle(e)).map((s) => s.backgroundImage.match(/rgba?\([^)]*\)/g)?.at(-1) ?? s.backgroundColor).find((c) => c !== "rgba(0, 0, 0, 0)");
    const side = document.querySelector(".sidebar")!.getBoundingClientRect();
    return { top: side.top, strip: fill(side.right - 6, 3), body: fill(side.right - 6, side.bottom - 90) };
  });
  await expect.poll(async () => { const l = await look(); return l.top === 0 && l.strip === l.body; }).toBe(true);
  // Erst messen, wenn der Bereich steht: vorher gibt es den Kopf der Fläche kurz noch nicht (wacklig in WebKit, 01.01.2027)
  await expect(page.getByTestId("tasks-tracker")).toBeVisible({ timeout: 15_000 });
  const head = (await page.getByTestId("area-column-head").boundingBox())!;
  const bar = (await page.getByTestId("area-topbar").boundingBox())!;
  expect(Math.abs(head.y - bar.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(head.height - bar.height)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("area-column-head")).toHaveText("Tasks");
});

test("Chat und Agents zeigen jeweils ihre eigenen Orte, der Pfad nennt den Bereich nicht doppelt", async ({ page }) => {
  await open(page, "#chat");
  await expect(page.getByTestId("area-column-head")).toHaveText("Chat");
  await expect(page.getByTestId("team-tab-runs")).toHaveCount(0);
  await page.getByTestId("rail").getByRole("button", { name: "Agents", exact: true }).click();
  await expect(page.getByTestId("area-column-head")).toHaveText("Agents");
  const at = () => page.getByTestId("team-tab-runs").boundingBox();
  const back = () => page.getByRole("button", { name: "Back", exact: true }).first().boundingBox();
  const [row, button] = [await at(), (await back())!];
  await page.getByTestId("team-tab-skills").click();
  await expect(page.getByTestId("team-skills-empty")).toBeVisible();
  expect(await at()).toEqual(row);
  const now = (await back())!;
  expect(Math.abs(now.x - button.x) + Math.abs(now.y - button.y)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("area-topbar").getByRole("link", { name: "Agents", exact: true })).toHaveCount(0);
  // Schmal ohne Spalte steht der Bereich wieder im Pfad.
  await page.setViewportSize({ width: 800, height: 700 });
  await expect(page.getByTestId("area-column")).toBeHidden();
  await expect(page.getByTestId("area-topbar").getByRole("link", { name: "Agents", exact: true })).toBeVisible();
});

test("Der Kopf nennt, was offen ist: den Bereich nennt schon die Spalte (Elija 01.01.2027)", async ({ page }) => {
  await open(page, "#tasks");
  const column = page.getByTestId("area-column-head"), title = page.getByTestId("area-topbar").getByRole("heading", { level: 1 });
  const at = async (area: string, place: string | RegExp) => { await expect(column).toHaveText(area); await expect(title).toHaveText(place); };
  await at("Tasks", "Task list");
  await page.getByTestId("tasks-nav-requests").click();
  await at("Tasks", "Requests");
  await expect(page.getByTestId("area-topbar").getByText("Requests", { exact: true })).toHaveCount(1);
  const area = (name: string) => page.getByTestId("rail").getByRole("button", { name, exact: true }).click();
  await area("Library");
  await at("Library", "Pages");
  await page.getByTestId("family-drive").click();
  await at("Library", "Drive");
  // Kalender: der Zeitraum steht im Kopf und nur dort, auch beim Blättern; Meetings nennt sich selbst
  await area("Calendar");
  await at("Calendar", /\d.*\d{4}$/);
  const range = await title.textContent();
  await expect(page.locator(".cal-toolbar h2")).toHaveCount(0);
  // Dadurch steht die Bedienung in einer Zeile
  const middle = async (name: RegExp) => { const b = (await page.getByTestId("calendar-screen").getByRole("button", { name }).first().boundingBox())!; return b.y + b.height / 2; };
  expect(Math.abs((await middle(/^Today/)) - (await middle(/^Search events/)))).toBeLessThanOrEqual(1);
  await page.getByTestId("calendar-screen").getByRole("button", { name: "Next week" }).click();
  await expect(title).not.toHaveText(range!);
  await expect(title).toHaveText((await page.locator(".cal-period").textContent())!);
  await page.getByTestId("calls-view-meetings").click();
  await at("Calendar", "Meetings");
  // Zurück nimmt den Ort mit
  await page.getByTestId("area-topbar").getByRole("button", { name: "Back", exact: true }).click();
  await at("Calendar", /\d.*\d{4}$/);
  // Was in der Zeile steht, ist ganz zu lesen, auch in der schmalsten Breite mit einer Zeile
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect.poll(() => page.locator(".cal-summary > *").evaluateAll((els) => {
    const box = document.querySelector(".cal-toolbar")!.getBoundingClientRect();
    return els.filter((e) => getComputedStyle(e).position !== "absolute" && e.getBoundingClientRect().width > 0)
      .every((e) => e.getBoundingClientRect().right <= box.right + 1 && [e, ...e.querySelectorAll("*")].every((x) => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).display === "inline"));
  })).toBe(true);
  // Ohne Spalte (schmal) nennt der Kopf wieder den Bereich, der Zeitraum steht über dem Kalender.
  await area("Calendar");
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(page.getByTestId("area-column")).toBeHidden();
  await expect(title).toHaveText("Calendar");
  await expect(page.locator(".cal-toolbar h2")).toBeVisible();
});

test("Agents: „More“ klappt auf, bleibt nach dem Neuladen und ist offen, wenn man dort ist", async ({ page }) => {
  await open(page, "#team");
  const more = page.getByTestId("team-more");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("team-tab-analytics")).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(page.getByTestId("team-tab-analytics")).toBeVisible();
  await more.click();
  await expect(page.getByTestId("team-tab-analytics")).toHaveCount(0);
  await expect(page.getByTestId("team-all")).toBeVisible();
  await page.keyboard.press("8");
  await expect(page.getByTestId("team-tab-analytics")).toHaveAttribute("aria-current", "page");
  // Die Zeile „Less“ bleibt stehen: wer dahinter wechselt, dem rückt keine Zeile unter der Maus weg
  await expect(more).toHaveText("Less");
  const rows = () => Promise.all(["team-more", "team-tab-plans", "team-tab-analytics", "team-tab-runtimes"].map(async (id) => (await page.getByTestId(id).boundingBox())!.y));
  const before = await rows();
  for (const id of ["team-tab-plans", "team-tab-runtimes"]) {
    await page.getByTestId(id).click();
    await expect(page.getByTestId(id)).toHaveAttribute("aria-current", "page");
    expect(await rows()).toEqual(before);
  }
});

test("Chats: eine Zeile je Chat unter ihrem Tag, „…“ erst beim Überfahren, Suche als Zeichen", async ({ page }) => {
  await open(page, "#chat");
  await chats(page, ["Compare three tents", "Plan the garden party for twenty four people"]);
  const side = page.getByTestId("chat-side");
  await expect(side.getByText("Today", { exact: true })).toBeVisible();
  const rows = side.getByRole("listitem");
  // Erst wenn kein Chat mehr „Working…“ zeigt, ist jede Zeile einzeilig.
  await expect(side.getByText("Working…")).toHaveCount(0);
  const [a, b] = [(await rows.nth(0).boundingBox())!, (await rows.nth(1).boundingBox())!];
  expect(a.height).toBeLessThanOrEqual(36);
  expect(b.height).toBe(a.height);
  const menu = side.getByTestId("chat-row-menu").nth(1);
  const opacity = () => menu.evaluate((e) => getComputedStyle(e.closest(".chat-row-menu")!).opacity);
  await page.getByLabel("Ask Based").hover();
  expect(await opacity()).toBe("0");
  await rows.nth(1).hover();
  expect(await opacity()).toBe("1");
  await menu.focus();
  await page.getByLabel("Ask Based").hover();
  expect(await opacity()).toBe("1");

  await expect(side.getByRole("searchbox")).toHaveCount(0);
  await side.getByRole("button", { name: "Search chats", exact: true }).click();
  const field = side.getByRole("searchbox", { name: "Search chats" });
  await expect(field).toBeFocused();
  await field.fill("tents");
  await expect(side.locator("mark").first()).toBeVisible();
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(side.getByRole("button", { name: "Search chats", exact: true })).toBeFocused();
});
