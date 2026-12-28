// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeOptions } from "./mail-fake.js";

// People als Werkzeug (28.12.2026): mehrere wählen und auf einmal bearbeiten, filtern, zusammenführen; die Abschnitte
// Emails, Tasks und Files auf der Seite einer Person. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-people-<zustand>-<theme>-<breite>.png.

type Client = { customers: (q: unknown) => Promise<unknown>; command: (c: unknown) => Promise<unknown> };
const customers = <T,>(page: Page, q: unknown) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: Client } }).__based.client.customers(query), q) as Promise<T>;

const SIZES = [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }];

/** In allen drei Größen: nichts rollt quer, die Leiste über der Liste und die Zeilen bleiben in ihrer Spalte. */
async function fits(page: Page, name: string, theme: string, browserName: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `kein Querrollen bei ${size.width}`).toBe(true);
    const out = await page.locator(".column").first().evaluate((c) => {
      // Auf der Seite einer Person ragt die Fläche einer Zeile um ihren Innenabstand über die Spalte, ihr Text nicht.
      const right = c.getBoundingClientRect().right + 1 + (c.classList.contains("cust-page") ? 12 : 0);
      return [...c.querySelectorAll(".cust-picked > *, .cust-bar > *, .cust-head, .cust-list .row, .cust-section-head")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > right).length;
    });
    expect(out, `alles in der Spalte bei ${size.width}`).toBe(0);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-people-${name}-${theme}-${size.width}.png` });
  }
}

async function ready(page: Page, hash: string, testID = "customers-screen") {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId(testID)).toHaveAttribute("data-loaded", "");
}

for (const theme of ["light", "dark"] as const) {
  test(`People: mehrere wählen, filtern, zusammenführen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await ready(page, "customers");
    const seeded = await customers<{ personID: string }>(page, { op: "seed", companies: 6 });
    await customers(page, { op: "update", id: seeded.personID, patch: { title: "Head of Sales" } });
    // Kein Neuladen: WebKit hat im flüchtigen Testprofil kein OPFS, die Daten wären weg. Nur den Bereich neu öffnen.
    await page.goto("/#home");
    await expect(page.getByTestId("customers-screen")).toHaveCount(0);
    await ready(page, "customers");
    const list = page.getByTestId("customers-people");
    const rows = list.locator("a.row");
    const count = page.getByTestId("customers-count");
    const bar = page.getByTestId("people-selected");
    await expect(list.locator(".cust-col-role").filter({ hasText: "Head of Sales" })).toBeVisible();
    const all = await rows.count();
    expect(all).toBeGreaterThan(5);

    // X, ⇧X, ⌘A, Esc; ein Klick auf das Kästchen öffnet die Person nicht, nichts verrutscht
    const top = async () => (await rows.nth(1).boundingBox())!.y;
    const before = await top();
    await rows.nth(1).focus();
    await page.keyboard.press("x");
    await expect(bar).toContainText("1 selected");
    expect(Math.abs(await top() - before), "die Liste bleibt stehen").toBeLessThanOrEqual(1);
    await rows.nth(3).focus();
    await page.keyboard.press("Shift+X");
    await expect(bar).toContainText("3 selected");
    await fits(page, "selected", theme, browserName);
    await page.setViewportSize({ width: 900, height: 600 });
    expect((await bar.boundingBox())!.height, "eine Zeile auch bei 900").toBeLessThan(48);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.keyboard.press("ControlOrMeta+a");
    await expect(bar).toContainText(`${all} selected`);
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);
    await rows.nth(0).hover();
    await list.getByRole("checkbox").nth(0).click();
    await rows.nth(2).click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("3 selected");
    await expect(page.getByTestId("customers-screen")).toBeVisible();

    // E archiviert alle in einem Schritt, ⌘Z holt sie zusammen zurück
    await page.keyboard.press("e");
    await expect(count).toHaveText(`${all - 3} people`);
    await expect(bar).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(count).toHaveText(`${all} people`);

    // In eine Pipeline aufnehmen
    await rows.nth(0).focus();
    await page.keyboard.press("x");
    await page.keyboard.press("p");
    await page.getByRole("menuitem", { name: "Hiring" }).click();
    await expect(page.getByText(/^1 person added to Hiring|^Already in Hiring/)).toBeVisible();
    await page.keyboard.press("Escape");

    // Löschen geht in den Papierkorb, mit Undo
    await rows.nth(0).focus();
    await page.keyboard.press("x");
    await rows.nth(1).focus();
    await page.keyboard.press("x");
    await bar.getByRole("button", { name: /^Delete/ }).click();
    await expect(count).toHaveText(`${all - 2} people`);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(count).toHaveText(`${all} people`);

    // Zusammenführen: vorher sieht man, was bleibt
    await customers(page, { op: "createContact", name: "Zed One", email: "zed@one.example" });
    const two = await customers<{ id: string }>(page, { op: "createContact", name: "Zed Two" });
    await customers(page, { op: "update", id: two.id, patch: { phone: "+43 660 7654321" } });
    await expect(count).toHaveText(`${all + 2} people`);
    const search = page.getByRole("searchbox", { name: "Search people" });
    await search.fill("Zed");
    await expect(rows).toHaveCount(2);
    await rows.nth(0).focus();
    await page.keyboard.press("ControlOrMeta+a");
    await bar.getByRole("button", { name: /^Merge/ }).click();
    const merge = page.getByTestId("people-merge");
    await expect(page.getByTestId("people-merge-result")).toContainText("zed@one.example");
    await expect(page.getByTestId("people-merge-result")).toContainText("+43 660 7654321");
    await expect(page.getByTestId("people-merge-notes")).toContainText(/Name: Zed (One|Two)/);
    await fits(page, "merge", theme, browserName);
    await merge.getByRole("button", { name: /^Merge/ }).click();
    await expect(merge).toHaveCount(0);
    await expect(rows).toHaveCount(1);

    // Suche nach der Nummer, Filter nach dem letzten Kontakt
    await search.fill("660 765");
    await expect(rows).toHaveCount(1);
    await search.fill("");
    await page.getByTestId("customers-contacted").click();
    await page.getByRole("menuitem", { name: "Never" }).click();
    await expect(rows.filter({ hasText: "Zed" })).toHaveCount(1);
    expect(await rows.count()).toBeLessThan(all);
    await fits(page, "filter", theme, browserName);
  });

  test(`Person: Emails, Tasks und Files auf ihrer Seite (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.addInitScript(installMailFake, { accounts: 2 } as MailFakeOptions);
    await page.setViewportSize({ width: 1280, height: 820 });
    await ready(page, "customers");
    const lena = await customers<{ id: string }>(page, { op: "createContact", name: "Lena Hoffmann", email: "lena@northwind.example" });
    await ready(page, `customer-${lena.id}`, "customer-screen");

    const mails = page.getByTestId("customer-emails-list");
    await expect(mails).toContainText("Quarterly numbers are in");
    await fits(page, "emails", theme, browserName);

    // Leer erklärt sich nichts: Aufgaben zeigen nur ihre Aktionen, Dateien fehlen. Die Ziffern springen zum Abschnitt.
    const tasks = page.getByTestId("customer-tasks");
    await expect(tasks.locator("p")).toHaveCount(0);
    await expect(page.getByTestId("customer-files")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.keyboard.press("2");
    await expect.poll(async () => (await tasks.boundingBox())!.y, "Tasks steht oben").toBeLessThan(200);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.keyboard.press("n");
    await page.getByLabel("Task title").fill("Send the offer");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const row = page.getByTestId("customer-tasks-list").getByRole("link", { name: "Send the offer" });
    await expect(row).toBeVisible();
    await fits(page, "tasks", theme, browserName);
    // Lösen und zurückholen
    await page.getByRole("button", { name: "Unlink Send the offer" }).click();
    await expect(row).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row).toBeVisible();

    // Verbunden wird unter „Connected“: ein Ordner steht danach unter Files, eine Seite bleibt dort
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { drive: (q: unknown) => Promise<unknown> } } }).__based.client.drive({ op: "createFolder", name: "Offers" }));
    const connected = page.getByTestId("connected"), search = page.getByTestId("connected-link-dialog").getByRole("searchbox");
    await connected.getByRole("button", { name: /^Link…/ }).click();
    await search.fill("Welcome");
    await page.getByTestId("object-picker-hit").first().click();
    await expect(connected.getByRole("group", { name: "Pages" })).toContainText("Welcome");
    await connected.getByRole("button", { name: /^Link…/ }).click();
    await search.fill("Offers");
    await page.getByTestId("object-picker-hit").first().click();
    await expect(page.getByTestId("customer-files-list")).toContainText("Offers");
    await fits(page, "files", theme, browserName);

    // Eine Mail öffnet sich in Mail, „Zurück“ landet wieder am Abschnitt
    await mails.getByRole("link", { name: "Quarterly numbers are in" }).click();
    await expect(page).toHaveURL(/#mail/);
    await page.goBack();
    await expect(page).toHaveURL(/\/emails$/);
    await expect(page.getByTestId("customer-emails")).toBeInViewport();
  });

  test(`Person: ein Agent schreibt den Verlauf, er steht lesbar im Text der Seite und in der Timeline (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await ready(page, "customers");
    const mia = await customers<{ id: string }>(page, { op: "createContact", name: "Mia Brandt", email: "mia@northwind.example" });
    const text = "Asked for a fixed price for twelve months and wants an answer before the board meets in January. Friendly, but in a hurry, and comparing us with one other offer.";
    const note = (t: string, source: string) => page.evaluate(([id, words, from]) =>
      (globalThis as unknown as { __based: { client: { chatTool: (n: string, a: unknown) => Promise<{ text: string; isError: boolean }> } } }).__based.client.chatTool("crm_note", { id, text: words, source: from }), [mia.id, t, source]);
    expect((await note(text, "based://mail/t1")).isError).toBe(false);
    expect((await note(text, "based://mail/t1")).text).toContain("Already in the history");
    await ready(page, "customer-" + mia.id, "customer-screen");
    const line = page.getByTestId("customer-timeline-list").getByText(text);
    await expect(line).toBeVisible();
    expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "der ganze Satz ist zu lesen").toBe(true);
    await fits(page, "history", theme, browserName);
    await expect(page.getByTestId("customer-notes").getByText("Asked for a fixed price")).toBeVisible();
    await fits(page, "history-notes", theme, browserName);
  });
}
