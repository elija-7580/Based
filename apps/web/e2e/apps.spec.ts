// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";
// WebKit hat OPFS nur in einem dauerhaften Profil: was ein Neuladen überstehen muss, läuft dort.
import { test as stored } from "./replay/fixture.js";

// Eigene Apps (Elijá 28.12.2026): fertige App „Sales“, alles folgt der gewählten Firma; eine leere App mit Maus und
// Tastatur zusammenbauen; löschen, zurückholen; schmales Fenster.

type Client = { customers: (q: unknown) => Promise<{ id: string }>; command: (c: unknown) => Promise<unknown>; apps: (q: unknown) => Promise<unknown> };
type Win = { __based: { client: Client } };

async function start(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#apps");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("apps")).toHaveAttribute("data-loaded", "");
  return errors;
}

/** Zwei Firmen; nur zu Northwind gehören Lena (mit Mail) und eine Aufgabe. */
const seed = (page: Page) => page.evaluate(async () => {
  const c = (globalThis as unknown as Win).__based.client;
  await c.customers({ op: "createCompany", name: "Acme", domain: "acme.example" });
  const { id } = await c.customers({ op: "createCompany", name: "Northwind", domain: "northwind.example" });
  await c.customers({ op: "createContact", name: "Lena Hoffmann", email: "lena@northwind.example", companyID: id });
  await c.command({ op: "linkedTask", from: id, title: "Send the offer" });
});
const block = (page: Page, name: string) => page.getByTestId("app-page").getByRole("region", { name, exact: true });
const names = (page: Page) => page.locator("[data-block]").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label")));
const row = (page: Page, name: string) => page.getByTestId("app-list").getByRole("option", { name });

test("Sales: Personen, Mail und Aufgaben folgen der gewählten Firma", async ({ page }) => {
  const errors = await start(page);
  await seed(page);
  await page.getByTestId("apps-start").getByRole("button", { name: /^Sales/ }).click();
  await expect(page.getByTestId("app-pages")).toContainText("Pipeline");
  await row(page, "Northwind").click();
  await expect(block(page, "People")).toContainText("Lena Hoffmann");
  await expect(block(page, "Mail")).toContainText("Quarterly numbers are in");
  await expect(block(page, "Tasks")).toContainText("Send the offer");
  // Mit der Tastatur zur anderen Firma: nichts von Northwind bleibt stehen
  await page.getByTestId("app-list").focus();
  const order = await page.getByTestId("app-list").getByRole("option").allInnerTexts();
  await page.keyboard.press(order.indexOf("Acme") < order.indexOf("Northwind") ? "ArrowUp" : "ArrowDown");
  await expect(row(page, "Acme")).toHaveAttribute("aria-selected", "true");
  await expect(block(page, "Mail")).toContainText("Acme has no email address yet.");
  await expect(block(page, "People")).not.toContainText("Lena");
  await expect(block(page, "Tasks")).toContainText("No open tasks for Acme.");
  // Eine Aufgabe hier anlegen gehört zu dieser Firma
  await block(page, "Tasks").getByRole("button", { name: "Add task" }).click();
  await page.keyboard.type("Call Acme");
  await page.keyboard.press("Enter");
  await expect(block(page, "Tasks").getByRole("listitem")).toContainText("Call Acme");
  // Neue Firma mit N; sie ist gleich gewählt
  await page.getByTestId("app-list").focus();
  await page.keyboard.press("n");
  await page.keyboard.type("Initech");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("app-page").getByRole("heading", { name: "Initech" })).toBeVisible();
  // Zahlen: der Kalender steht auf heute (er wuchs einmal auf alle Wochen und stand Jahre zurück); Formular zum Ausfüllen
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#apps"; });
  await page.getByTestId("apps-list").getByRole("button", { name: /^Sales/ }).first().click();
  await page.getByTestId("app-pages").getByText("Numbers").click();
  await expect(block(page, "Close dates")).toContainText(new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" }));
  await page.getByTestId("app-pages").getByText("New lead").click();
  await expect(page.getByTestId("form-view")).toHaveAttribute("data-mode", "fill");
  await expect(page.getByLabel("Revenue")).toBeVisible();
  expect(errors).toEqual([]);
});

stored("Leere App: Bausteine hinzufügen, ziehen, mit Tasten ordnen, ⌘Z, Neuladen", async ({ page }) => {
  const errors = await start(page);
  await page.getByRole("button", { name: "New app" }).click();
  await page.getByRole("menuitem", { name: /Blank app/ }).click();
  const add = page.getByTestId("app-add");
  for (const name of ["Mail", "Tasks"]) {
    await add.getByRole("button", { name }).click();
    await expect(page.getByTestId("app-panel").getByLabel("Title")).toBeVisible();
    await page.getByRole("button", { name: "Add another block" }).click();
  }
  await expect.poll(() => names(page)).toEqual(["Mail", "Tasks"]);
  await page.locator("[data-block]").nth(1).locator("header").dragTo(page.locator("[data-block]").nth(0), { targetPosition: { x: 8, y: 30 } });
  await expect.poll(() => names(page)).toEqual(["Tasks", "Mail"]);
  await add.getByRole("button", { name: "Calendar" }).dragTo(page.locator("[data-block]").nth(1), { targetPosition: { x: 8, y: 30 } });
  await expect.poll(() => names(page)).toEqual(["Tasks", "Calendar", "Mail"]);
  // Schnell losgelassen, bevor die Einfügestelle gezeichnet ist: Es zählt der Ort des Loslassens, nicht das Ende.
  await page.evaluate(() => {
    const [first, , last] = [...document.querySelectorAll<HTMLElement>("[data-block]")], data = new DataTransfer(), box = first!.getBoundingClientRect();
    const fire = (el: Element, type: string) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 8, clientY: box.top + 8 }));
    fire(last!.querySelector("header")!, "dragstart");
    fire(first!, "drop");
    fire(last!.querySelector("header")!, "dragend");
  });
  await expect.poll(() => names(page)).toEqual(["Mail", "Tasks", "Calendar"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => names(page)).toEqual(["Tasks", "Calendar", "Mail"]);
  await page.locator("[data-block]").nth(0).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => names(page)).toEqual(["Calendar", "Tasks", "Mail"]);
  await page.locator("[data-block]").nth(1).focus();
  await page.keyboard.press("Backspace");
  await expect.poll(() => names(page)).toEqual(["Calendar", "Mail"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => names(page)).toEqual(["Calendar", "Tasks", "Mail"]);
  // Name der App: gilt sofort in der Leiste
  await page.getByTestId("app-panel").getByText("App", { exact: true }).click();
  await page.getByTestId("app-panel").getByLabel("Name").fill("My desk");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("complementary").getByText("My desk").or(page.locator(".sidebar").getByText("My desk")).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect.poll(() => names(page)).toEqual(["Calendar", "Tasks", "Mail"]);
  await expect(page.getByRole("button", { name: "Edit app" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("App löschen und zurückholen; schmales Fenster zeigt Liste oder Eintrag", async ({ page }) => {
  const errors = await start(page);
  await seed(page);
  await page.getByTestId("apps-start").getByRole("button", { name: /^Sales/ }).click();
  await expect(page.getByTestId("app-screen")).toBeVisible();
  await expect(page.getByTestId("app-list")).toBeVisible();
  await expect(page.getByTestId("app-page")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.getByTestId("app-page")).toHaveCount(0);
  await row(page, "Northwind").click();
  await expect(page.getByTestId("app-page").getByRole("heading", { name: "Northwind" })).toBeVisible();
  await expect(page.getByTestId("app-list")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "Back to Companies" }).click();
  await expect(page.getByTestId("app-list")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 820 });
  // Erst nach dem Wechsel zurück zur geteilten Ansicht das Menü öffnen.
  await expect(page.getByTestId("app-page")).toBeVisible();
  await expect(page.getByTestId("app-list")).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).last().click();
  await page.getByRole("menuitem", { name: /Delete app/ }).click();
  await page.getByTestId("apps-deleted").getByRole("button", { name: /^Sales/ }).first().click();
  await expect(page.getByTestId("apps-list")).toContainText("Sales");
  expect(errors).toEqual([]);
});
