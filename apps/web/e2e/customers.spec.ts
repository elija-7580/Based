// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expectAgentClear } from "./agent-geometry.js";
import { areaMain, areaMore } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";
import { openMoreArea } from "./more-areas.js";

// Bereich „Customers“ (Elija 11.12.2026): Firmen, Personen, Pipelines. Leer, anlegen, E-Mail-Regel (Arbeitsadresse →
// Firma), Pipeline mit Board, Seite einer Firma, archivieren, löschen; dann 1 200 Firmen mit sehr langen Namen:
// suchen, sortieren, drei Fenstergrößen. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-customers-<zustand>-<theme>-<breite>.png.

type Client = { customers: (q: unknown) => Promise<unknown> };
const customers = <T,>(page: Page, q: unknown) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: Client } }).__based.client.customers(query), q) as Promise<T>;

const screen = (page: Page) => page.getByTestId("customers-screen");
const record = (page: Page) => page.getByTestId("customer-screen");

async function open(page: Page, hash = "customers") {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId(hash.startsWith("customer-") ? "customer-screen" : "customers-screen")).toHaveAttribute("data-loaded", "");
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/screens/web-customers-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; Zeilen bleiben in ihrer Liste, Text in seiner Zeile. */
async function fits(page: Page, testID: "customers-screen" | "customer-screen") {
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `kein Querrollen bei ${size.width}`).toBe(true);
    const bad = await page.getByTestId(testID).locator(".group .row").evaluateAll((rows) => rows.filter((r) => {
      const box = r.getBoundingClientRect(), list = r.closest(".group")!.getBoundingClientRect();
      return box.right > list.right + 1 || [...r.querySelectorAll("strong, .t-desc, time")].some((t) => t.getBoundingClientRect().right > box.right + 1);
    }).length);
    expect(bad, `Zeilen bleiben in der Liste bei ${size.width}`).toBe(0);
    const column = await page.getByTestId(testID).locator(".column").evaluate((c) => {
      const box = c.getBoundingClientRect();
      return [...c.querySelectorAll("h1, .cust-bar, .cust-actions:not(.cust-section-head *), .cust-head")].every((e) => e.getBoundingClientRect().right <= box.right + 1);
    });
    expect(column, `Kopf und Leisten bleiben in der Spalte bei ${size.width}`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Customers: leer, Firma, Person, Pipeline, archivieren, löschen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);

    // Default navigation leads to the same People list as the direct rail shortcut.
    await page.goto("/#home");
    const rail = page.getByTestId("rail");
    await rail.getByRole("button", { name: "Library" }).click();
    await openMoreArea(page, "people");
    // People gehört zur Library: dort ist die Leiste markiert, People in ihrer Spalte.
    await expect(rail.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("family-customers")).toHaveAttribute("aria-current", "page");
    await expect(screen(page)).toBeVisible();
    await expect(page.getByTestId("customers-empty")).toContainText("No people yet");
    await page.getByTestId("customers-nav-companies").click();
    await expect(page.getByTestId("customers-count")).toHaveText("0 companies");
    await expect(page.getByTestId("customers-empty")).toContainText("No companies yet");
    await expect(page.getByTestId("customers-empty").getByRole("button", { name: /^New company/ })).toBeVisible();
    await shots(page, "empty", theme, browserName);
    await page.getByTestId("customers-nav-people").click();
    await expect(page).toHaveURL(/#customers-people$/);
    await expect(page.getByTestId("customers-empty")).toContainText("No people yet");
    await page.getByTestId("customers-nav-pipelines").click();
    await expect(page.getByTestId("customers-empty")).toContainText("No pipelines yet");
    // Lesen legt nichts an: kein Eintrag im Seitenbaum, nichts in der Datenbank-Liste
    await page.getByTestId("customers-nav-companies").click();

    // Firma anlegen: ungültige Domain wird abgelehnt
    await page.getByTestId("customers-empty").getByRole("button", { name: /^New company/ }).click();
    const dialog = page.getByTestId("customers-new-company");
    await expect(dialog.getByRole("button", { name: "Create company" })).toBeDisabled();
    await dialog.getByLabel("Company name").fill("Acme");
    await dialog.getByLabel("Domain").fill("not a domain");
    await expect(dialog).toContainText("Enter a domain like acme.com.");
    await expect(dialog.getByRole("button", { name: "Create company" })).toBeDisabled();
    await dialog.getByLabel("Domain").fill("https://www.acme.com/pricing");
    if (theme === "light") await shots(page, "new-company", theme, browserName);
    await dialog.getByRole("button", { name: "Create company" }).click();
    await expect(page.getByTestId("customers-new-company")).toHaveCount(0);

    // … öffnet die Seite der Firma
    await expect(record(page)).toHaveAttribute("data-kind", "company");
    await expect(page.getByTestId("customer-name")).toHaveText("Acme");
    await expect(record(page)).toContainText("acme.com");
    await expect(page.getByTestId("customer-pipelines")).toHaveCount(0);
    // Ohne Adresse gibt es den Knopf nicht
    await expect(record(page).getByRole("button", { name: /^Email/ })).toHaveCount(0);

    // Angaben an der Stelle ändern: Enter speichert, ⇧Enter bricht in der Beschreibung um
    const details = page.getByTestId("customer-details");
    await details.getByRole("button", { name: "Add detail" }).click();
    await page.getByRole("menuitem", { name: "Description" }).click();
    await details.getByRole("textbox", { name: "Description" }).fill("Anvils and rockets.");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Ships overnight.");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("customer-description")).toContainText(/Anvils and rockets\.\s+Ships overnight\./);
    await details.getByText("acme.com", { exact: true }).click();
    const website = details.getByRole("textbox", { name: "Website" });
    await website.fill("gmail.com");
    await page.keyboard.press("Enter");
    await expect(details).toContainText("Use a company domain or leave this blank.");
    // Verlassen speichert auch
    await website.fill("acme.com, acme.io");
    await page.getByTestId("customer-name").locator("xpath=..").click({ position: { x: 1, y: 1 } });
    await expect(details).toContainText("acme.com, acme.io");
    await expect(website).toHaveCount(0);

    // Person an der Firma
    await page.getByTestId("customer-people").getByRole("button", { name: "Add person" }).click();
    await page.getByTestId(/^customers-new|^customer-new/).getByLabel("Name").fill("Jane Doe");
    await page.getByTestId(/^customers-new|^customer-new/).getByLabel("Email").fill("jane@acme.com");
    await page.getByTestId(/^customers-new|^customer-new/).getByRole("button", { name: "Create person" }).click();
    await expect(page.getByTestId("customer-people").getByRole("link", { name: "Jane Doe" })).toContainText("jane@acme.com");
    await expect(record(page).getByRole("button", { name: /^Email/ })).toBeEnabled();
    await shots(page, "company-people", theme, browserName);

    // E-Mail-Regel: neue Person mit Arbeitsadresse einer bekannten Domain landet bei der Firma; gmail.com ohne Firma
    await page.goto("/#customers-people");
    await expect(screen(page)).toHaveAttribute("data-loaded", "");
    for (const [name, email] of [["Omar Haddad", "omar@acme.io"], ["Sam Private", "sam@gmail.com"], ["Mei Chen", "mei@globex.com"]]) {
      await areaMain(page, "New person").click();
      await page.getByTestId(/^customers-new|^customer-new/).getByLabel("Name").fill(name!);
      await page.getByTestId(/^customers-new|^customer-new/).getByLabel("Email").fill(email!);
      await page.getByTestId(/^customers-new|^customer-new/).getByRole("button", { name: "Create person" }).click();
      await expect(page.getByTestId("customer-name")).toHaveText(name!);
      await page.goto("/#customers-people");
      await expect(screen(page)).toHaveAttribute("data-loaded", "");
    }
    const people = page.getByTestId("customers-people");
    await expect(people.getByRole("listitem")).toHaveCount(4);
    await expect(people.getByRole("link", { name: "Omar Haddad" })).toContainText("Acme");
    await expect(people.getByRole("link", { name: "Mei Chen" })).toContainText("Globex");
    await expect(people.getByRole("link", { name: "Sam Private" }).locator(".cust-col-side")).toHaveText("");
    await expect(page.getByTestId("customers-count")).toHaveText("4 people");
    await fits(page, "customers-screen");

    // Pipeline: anlegen, Deal hinzufügen (bekannte Firma wird genommen, unbekannte angelegt), Board zeigt die Karten
    await page.getByTestId("customers-nav-pipelines").click();
    await page.getByTestId("customers-empty").getByRole("button", { name: /^New pipeline/ }).click();
    await page.getByTestId(/^customers-new|^customer-new/).getByLabel("Pipeline name").fill("Sales");
    await page.getByTestId(/^customers-new|^customer-new/).getByRole("button", { name: "Create pipeline" }).click();
    await expect(page).toHaveURL(/#customers-pipeline-/);
    const pipeline = page.getByTestId("customers-pipeline");
    await expect(pipeline).toContainText("Lead");
    await expect(pipeline).toContainText("Churned");
    await areaMain(page, "New deal").click();
    const entry = page.getByTestId("customers-add-entry");
    await entry.getByLabel("Company").fill("acme.io");
    await expect(page.getByTestId("customers-entry-plan")).toHaveText("Adds Acme to Sales.");
    await entry.getByRole("button", { name: "Add deal" }).click();
    await expect(page.getByTestId("customers-notice")).toContainText("Added to Sales at Lead");
    await areaMain(page, "New deal").click();
    await page.getByTestId("customers-add-entry").getByLabel("Company").fill("Initech");
    await expect(page.getByTestId("customers-entry-plan")).toContainText("It will be created and added to Sales.");
    await page.getByTestId("customers-add-entry").getByRole("button", { name: "Add deal" }).click();
    await expect(pipeline).toContainText("Acme");
    await expect(pipeline).toContainText("Initech");
    await shots(page, "pipeline-new", theme, browserName);

    // Seite der Firma zeigt den Deal; „Add to pipeline“ fügt einen zweiten hinzu
    await page.goto("/#customers-companies");
    await expect(page.getByTestId("customers-count")).toHaveText("3 companies");
    await page.getByTestId("customers-companies").getByRole("link", { name: "Acme" }).click();
    await expect(page.getByTestId("customer-pipelines").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("customer-pipelines")).toContainText("Lead · Open");
    await record(page).getByRole("button", { name: "Add to pipeline" }).click();
    await page.getByRole("menuitem", { name: /^Sales/ }).click();
    await expect(page.getByTestId("customer-notice")).toContainText("Added to Sales at Lead");
    await expect(page.getByTestId("customer-pipelines").getByRole("listitem")).toHaveCount(2);
    await shots(page, "company", theme, browserName);
    await fits(page, "customer-screen");

    // Ohne Aufnahmen fehlt der Abschnitt; der Text der Seite steht gleich zum Schreiben da
    await expect(page.getByTestId("customer-calls")).toHaveCount(0);
    const notes = page.getByTestId("customer-notes");
    await notes.getByTestId("block-editor-tail").click();
    await page.keyboard.type("Met at the trade fair.");
    await expect(notes).toContainText("Met at the trade fair.");
    await shots(page, "company-notes", theme, browserName);

    // archivieren: aus der Liste, unter „Archived“ zu finden (mit ihren Personen), zurückholen
    await record(page).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Archive company/ }).click();
    await expect(page.getByTestId("customer-details")).toContainText("Archived");
    await page.goto("/#customers-companies");
    await expect(page.getByTestId("customers-count")).toHaveText("2 companies");
    await expect(page.getByTestId("customers-companies").getByRole("link", { name: "Acme" })).toHaveCount(0);
    await areaMore(page, /^Show archived companies/);
    await expect(page.getByTestId("customers-companies").getByRole("link", { name: "Acme" })).toContainText("Archived");
    await page.getByTestId("customers-companies").getByRole("link", { name: "Acme" }).click();
    await record(page).getByRole("button", { name: /^Restore/ }).click();
    await expect(page.getByTestId("customer-details")).not.toContainText("Archived");

    // löschen: Rückfrage, dann zurück in der Liste ohne die Firma
    await record(page).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Delete/ }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();
    await expect(screen(page)).toBeVisible();
    await expect(page.getByTestId("customers-count")).toHaveText("2 companies");
    // eine gelöschte Firma: verständlicher Hinweis statt leerer Seite
    await page.goBack();
    await expect(page.getByTestId("customer-missing")).toContainText("isn't in People anymore");
  });

  test(`Customers: 1 200 Firmen, lange Namen, suchen und sortieren (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    const seeded = await customers<{ companyID: string; personID: string; pipelineID: string }>(page, { op: "seed", companies: 1200, long: true });
    // Kein Neuladen: WebKit hat im flüchtigen Testprofil kein OPFS, die Daten wären weg. Nur den Bereich neu öffnen.
    await page.goto("/#home");
    await open(page, "customers-companies");

    // viele: die ersten 400 stehen sofort da, „Show more“ holt die nächsten; eine archivierte zählt nicht mit
    await expect(page.getByTestId("customers-count")).toHaveText("1,199 companies");
    const list = page.getByTestId("customers-companies");
    await expect(list.getByRole("listitem")).toHaveCount(400);
    await expect(list.getByRole("listitem").first()).toContainText("Acme International Holdings");
    await shots(page, "many", theme, browserName);
    await fits(page, "customers-screen");
    const more = screen(page).getByRole("button", { name: "Show 400 more" });
    await more.scrollIntoViewIfNeeded();
    // Auch am unteren Rand muss der Klick die Liste erreichen. Die Mitte allein kann noch frei sein.
    await expectAgentClear(more);
    await more.click();
    await expect(list.getByRole("listitem")).toHaveCount(800);

    // sortieren: Klick auf „Customer“ = A→Z, noch einmal = Z→A; bleibt beim Wechsel zu People stehen
    await screen(page).getByRole("button", { name: /^Sort by company/ }).click();
    await expect(list.getByRole("listitem").first()).toContainText("Acme 2");
    await screen(page).getByRole("button", { name: "Sort by company, A to Z" }).click();
    await expect(list.getByRole("listitem").first()).toContainText("Zorg 60");
    await page.getByTestId("customers-nav-people").click();
    await expect(screen(page).getByRole("button", { name: "Sort by person, Z to A" })).toBeVisible();
    await expect(page.getByTestId("customers-count")).toHaveText("59 people");
    await shots(page, "people", theme, browserName);
    await fits(page, "customers-screen");
    await screen(page).getByRole("button", { name: /^Sort by last contacted/ }).click();
    await page.getByTestId("customers-nav-companies").click();

    // suchen: Name, eingefügte Adresse, nichts gefunden
    const search = screen(page).getByRole("searchbox", { name: "Search companies" });
    await search.fill("globex");
    await expect(list.getByRole("listitem")).toHaveCount(60);
    await shots(page, "search", theme, browserName);
    await search.fill("https://www.hooli7.com/pricing?ref=mail");
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list.getByRole("listitem")).toContainText("Hooli 7");
    await search.fill("zzzz");
    await expect(page.getByTestId("customers-empty")).toContainText("No companies match “zzzz”");
    await shots(page, "search-empty", theme, browserName);
    await page.getByTestId("customers-empty").getByRole("button", { name: "Clear search" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(400);
    // ⌘F / Strg-F führt ins Suchfeld
    await page.keyboard.press("ControlOrMeta+f");
    await expect(search).toBeFocused();
    // Tastatur: Esc verlässt die Suche, j/k wandern durch die Zeilen, Enter öffnet, Esc führt zurück
    // Audit A18: Esc legt den Fokus auf die erste Zeile (oder die zuletzt gewählte), nie ins Leere
    await page.keyboard.press("Escape");
    await expect(search).not.toBeFocused();
    await expect(list.locator("a.row").first()).toBeFocused();
    await page.keyboard.press("j");
    await expect(list.locator("a.row").nth(1)).toBeFocused();
    await page.keyboard.press("k");
    await expect(list.locator("a.row").first()).toBeFocused();
    expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBe(1);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("customer-screen")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("customers-screen")).toBeVisible();

    // Pipeline-Board mit zwölf Deals in fünf Stufen; zweite Pipeline über die Auswahl
    await page.goto("/#customers-pipeline-" + seeded.pipelineID);
    const pipeline = page.getByTestId("customers-pipeline");
    await expect(pipeline).toContainText("Negotiation");
    await expect(pipeline).toContainText("Globex");
    await shots(page, "pipeline", theme, browserName);
    await fits(page, "customers-screen");
    await page.getByRole("button", { name: "Hiring", exact: true }).click();
    await expect(areaMain(page, "New person")).toBeVisible();

    // Seite der Firma mit sehr langem Namen, zwei Domains, Deal und zwei Personen
    await open(page, "customer-" + seeded.companyID);
    await expect(page.getByTestId("customer-name")).toContainText("Acme International Holdings");
    await expect(page.getByTestId("customer-pipelines")).toContainText("Sales");
    await shots(page, "company-long", theme, browserName);
    await fits(page, "customer-screen");
    await expect(page.getByTestId("customer-people").getByRole("listitem")).toHaveCount(2);
    await fits(page, "customer-screen");

    // Seite einer Person: Firma als Angabe, „Back“ führt in die People-Liste
    await open(page, "customer-" + seeded.personID);
    await expect(record(page)).toHaveAttribute("data-kind", "person");
    await expect(page.getByTestId("customer-company")).toContainText(/Acme International/);
    await shots(page, "person", theme, browserName);
    await fits(page, "customer-screen");
    // zurück über den gemeinsamen Seitenkopf (People / Contact); People öffnet mit den Personen
    await page.getByTestId("area-topbar").getByRole("link", { name: "People" }).click();
    await expect(page).toHaveURL(/#customers$/);
  });
}

test("failed record reads offer retry before showing a genuinely missing customer", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const read = client.customers.bind(client);
    client.customers = async (q) => {
      if ((q as { op: string }).op === "record") throw new Error("offline");
      return read(q);
    };
    (globalThis as unknown as { restoreRead: () => void }).restoreRead = () => { client.customers = read; };
    location.hash = "customer-missing-record";
  });
  const alert = record(page).getByRole("alert");
  await expect(alert).toContainText("Could not load this record");
  await expect(page.getByTestId("customer-missing")).toHaveCount(0);
  await page.evaluate(() => (globalThis as unknown as { restoreRead: () => void }).restoreRead());
  await alert.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(page.getByTestId("customer-missing")).toBeVisible();
});

test("E8-016, E8-019: eine gelöschte Pipeline zeigt keine andere, und Ladefehler stehen als eine Zeile da", async ({ page }) => {
  await open(page);
  await customers(page, { op: "createPipeline", name: "Hiring", tracks: "contact" });
  const { id } = await customers<{ id: string }>(page, { op: "createContact", name: "Anna Lee", email: "anna@gmail.com" });
  await page.evaluate(() => { location.hash = "customers-pipeline-not-there"; });
  await expect(page.getByTestId("customers-pipeline-gone")).toContainText("This pipeline isn't here anymore");
  await expect(page.getByTestId("customers-nav-pipelines")).toContainText("Hiring");
  await expect(page.getByTestId("customers-nav-pipelines")).not.toHaveAttribute("aria-current", /.+/);
  await page.evaluate((person) => {
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const read = client.customers.bind(client);
    client.customers = async (q) => {
      if ((q as { op: string }).op === "note") throw new Error("offline");
      return read(q);
    };
    location.hash = "customer-" + person;
  }, id);
  const alert = record(page).getByRole("alert").filter({ hasText: "your private note" });
  await expect(alert).toBeVisible();
  const line = (await alert.locator("p").boundingBox())!, button = (await alert.getByRole("button", { name: "Try again" }).boundingBox())!;
  expect(button.x).toBeGreaterThan(line.x + line.width);
  expect(button.width).toBeLessThan(200);
});
