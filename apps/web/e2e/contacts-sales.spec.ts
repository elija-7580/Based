// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Kontakte und Vertrieb in „Customers“ (Elija 11.12.2026): Beziehungen zwischen Personen (ein Record, beide Seiten
// lesen ihn), Rolle, In Kontakt bleiben, Verlauf, Dubletten zusammenführen; „Sales“ mit Prognose, nächsten Schritten
// und fälligen Kontakten. Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-contacts-<zustand>-<theme>-<breite>.png.

type Client = { customers: (q: unknown) => Promise<unknown> };
const customers = <T,>(page: Page, q: unknown) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: Client } }).__based.client.customers(query), q) as Promise<T>;

const record = (page: Page) => page.getByTestId("customer-screen");
const list = (page: Page) => page.getByTestId("customers-screen");

async function open(page: Page, hash: string) {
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
    await page.screenshot({ path: `../../docs/design/screens/web-contacts-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; Zeilen bleiben in ihrer Liste, Text und Zahlen in ihrer Zeile. */
async function fits(page: Page, testID: "customers-screen" | "customer-screen") {
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `kein Querrollen bei ${size.width}`).toBe(true);
    const bad = await page.getByTestId(testID).locator(".group .row").evaluateAll((rows) => rows.filter((r) => {
      const box = r.getBoundingClientRect(), group = r.closest(".group")!.getBoundingClientRect();
      return box.right > group.right + 1 || [...r.querySelectorAll("strong, .t-desc, time, .cust-num")].some((t) => t.getBoundingClientRect().right > box.right + 1);
    }).length);
    expect(bad, `Zeilen bleiben in der Liste bei ${size.width}`).toBe(0);
    const pairs = await page.getByTestId(testID).locator("li.cust-pair").evaluateAll((items) => items.every((li) => {
      const box = li.getBoundingClientRect();
      return [...li.children].every((c) => c.getBoundingClientRect().right <= box.right + 1);
    }));
    expect(pairs, `Zeile und Knopf daneben bleiben in der Liste bei ${size.width}`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Kontakte: Beziehung, Rolle, In Kontakt bleiben, Verlauf, Dublette (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, "customers");
    const seeded = await customers<{ personID: string }>(page, { op: "seed", companies: 4 });
    await open(page, "customer-" + seeded.personID);
    await expect(page.getByTestId("customer-name")).toHaveText("Jane Doe");

    // leer: ein Satz, der sagt, wozu es gut ist
    const relations = page.getByTestId("customer-relations");
    await expect(relations).toContainText("No relationships yet");

    // Beziehung zu einer bekannten Person: der Satz steht vor dem Speichern da
    await relations.getByRole("button", { name: "Add relationship" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("customers-relation-type").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Reports to" }).click();
    await dialog.getByLabel("Person").fill("Jane Doe");
    await expect(dialog.getByRole("button", { name: "Add relationship" })).toBeDisabled();
    await dialog.getByLabel("Person").fill("lena haddad");
    await expect(dialog.getByTestId("customers-relation-plan")).toHaveText("Jane Doe: reports to Lena Haddad.");
    await dialog.getByLabel("Note").fill("Since 2025");
    await shots(page, "relation-dialog", theme, browserName);
    await dialog.getByRole("button", { name: "Add relationship" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(relations.locator("li")).toHaveCount(1);
    await expect(relations.locator("li")).toContainText("Lena Haddad");
    await expect(relations.locator("li")).toContainText("Reports to · Acme · Since 2025");

    // eine unbekannte Person wird angelegt; dieselbe Beziehung entsteht kein zweites Mal
    await relations.getByRole("button", { name: "Add relationship" }).click();
    await page.getByRole("dialog").getByLabel("Person").fill("Newt Scamander");
    await expect(page.getByTestId("customers-relation-plan")).toContainText("isn't in Customers yet and will be added");
    await page.getByRole("dialog").getByLabel("Person").press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(relations.locator("li")).toHaveCount(2);
    await relations.getByRole("button", { name: "Add relationship" }).click();
    await page.getByRole("dialog").getByLabel("Person").fill("Newt Scamander");
    await page.getByRole("dialog").getByLabel("Person").press("Enter");
    await expect(page.getByTestId("customer-notice")).toContainText("already there");
    await expect(relations.locator("li")).toHaveCount(2);

    // Rolle und In Kontakt bleiben
    const details = page.getByTestId("customer-details");
    await details.getByLabel("Job title").fill("Head of Sales");
    await details.getByLabel("Job title").press("Enter");
    await expect(record(page).locator(".cust-record-title")).toContainText("Head of Sales · jane.doe@acme.com · Acme");
    await details.getByTestId("customer-rhythm").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Every week" }).click();
    await expect(page.getByTestId("customer-due")).toContainText("Stay in touch: in 7 days");
    await record(page).getByRole("button", { name: /^Log contact/ }).click();
    await expect(page.getByTestId("customer-notice")).toContainText("Contact logged");
    await fits(page, "customer-screen");
    await shots(page, "person", theme, browserName);

    // Verlauf: zusammengesetzt, neuestes zuerst; Einträge führen zum Ziel
    await page.getByTestId("customer-tabs").getByRole("radio", { name: "Timeline" }).click();
    const timeline = page.getByTestId("customer-timeline");
    await expect(timeline.locator("li").first()).toContainText("In contact");
    await expect(timeline).toContainText("Reports to Lena Haddad");
    await expect(timeline.locator("li").last()).toContainText("Added to Customers");
    await fits(page, "customer-screen");
    await shots(page, "timeline", theme, browserName);
    await timeline.getByRole("link", { name: "Reports to Lena Haddad" }).click();

    // die andere Seite liest dieselbe Beziehung andersherum; entfernen
    await expect(page.getByTestId("customer-name")).toHaveText("Lena Haddad");
    await expect(page.getByTestId("customer-relations").locator("li")).toContainText("Manages · Acme · Since 2025");
    await page.getByTestId("customer-relations").getByRole("button", { name: "Remove relationship with Jane Doe" }).click();
    await expect(page.getByTestId("customer-relations")).toContainText("No relationships yet");

    // Dublette: gleicher Name → Hinweis, zusammenführen mit Rückfrage
    await customers(page, { op: "createContact", name: "Jane Doe" });
    await page.getByRole("button", { name: "Back to Customers" }).click();
    await open(page, "customer-" + seeded.personID);
    const dup = page.getByTestId("customer-duplicates");
    await expect(dup.locator("li")).toHaveCount(1);
    await shots(page, "duplicate", theme, browserName);
    await dup.getByRole("button", { name: /^Merge Jane Doe/ }).click();
    const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await expect(confirm).toContainText("Merge these people?");
    await confirm.getByRole("button", { name: "Merge" }).click();
    await expect(page.getByTestId("customer-notice")).toContainText("Merged Jane Doe");
    await expect(page.getByTestId("customer-duplicates")).toHaveCount(0);
    await expect(page.getByTestId("customer-relations").locator("li")).toHaveCount(1);
  });

  test(`Sales: leer, Prognose, nächste Schritte, fällige Kontakte, Tastatur (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, "customers-sales");
    await expect(page.getByTestId("customers-empty")).toContainText("Nothing to follow up yet");
    await shots(page, "sales-empty", theme, browserName);

    await customers(page, { op: "seed", companies: 30 });
    const overview = await customers<{ people: { id: string; name: string; lastMs?: number }[] }>(page, { op: "overview" });
    const old = overview.people.filter((p) => p.lastMs !== undefined).sort((a, b) => a.lastMs! - b.lastMs!)[0]!;
    await customers(page, { op: "update", id: old.id, patch: { rhythm: "crmEveryWeek" } });
    const sales = await customers<{ attention: { rowID: string; title: string }[] }>(page, { op: "sales" });
    const first = sales.attention[0]!;
    await customers(page, { op: "saveDeal", rowID: first.rowID, patch: { next: "Send the proposal", nextMs: Date.now() - 3 * 86_400_000 } });
    await customers(page, { op: "saveDeal", rowID: sales.attention[1]!.rowID, patch: { outcome: "Won" } });
    await customers(page, { op: "saveDeal", rowID: sales.attention[2]!.rowID, patch: { next: "Call back", nextMs: Date.now() + 5 * 86_400_000 } });

    await list(page).getByTestId("customers-lists").getByRole("radio", { name: "People" }).click();
    await list(page).getByTestId("customers-lists").getByRole("radio", { name: "Sales" }).click();

    // Kopf zählt, was ansteht; überfällige Schritte zuerst
    const steps = page.getByTestId("sales-attention");
    await expect(steps.locator("li")).toHaveCount(10);
    await expect(steps.locator("li").first()).toContainText(first.title);
    await expect(steps.locator("li").first()).toContainText("Send the proposal");
    await expect(steps.locator("li").first()).toContainText("3 days overdue");
    await expect(steps.locator("li").nth(1)).toContainText("No next step");
    await expect(page.getByTestId("customers-count")).toHaveText("11 to follow up");
    await expect(page.getByTestId("sales-reconnects").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("sales-reconnects")).toContainText(old.name);
    await expect(page.getByTestId("sales-reconnects")).toContainText("Every week");

    // Prognose: je Stage Anzahl, Wert und gewichteter Wert; Summe oben
    const pipeline = page.getByTestId("sales-pipeline").first();
    await expect(pipeline.getByRole("heading")).toHaveText("Sales");
    await expect(pipeline).toContainText("11 deals");
    await expect(pipeline).toContainText("1 deal");
    const stages = await pipeline.locator("ul.group li").evaluateAll((items) => items.map((li) => [...li.querySelectorAll("strong, .cust-num")].map((e) => e.textContent)));
    expect(stages.map((s) => s[0])).toEqual(["Lead", "Qualified", "Demo", "Trial", "Negotiation"]);
    const numbers = (s: string | null | undefined) => Number((s ?? "").replace(/[^0-9.]/g, ""));
    const weighted = stages.reduce((sum, s) => sum + numbers(s[3]), 0);
    expect(Math.abs(numbers(await pipeline.getByTestId("sales-forecast").textContent()) - weighted)).toBeLessThanOrEqual(stages.length);
    await fits(page, "customers-screen");
    await shots(page, "sales", theme, browserName);

    // Tastatur: j/k durch die Zeilen, Enter öffnet; „Open board“ führt zur Pipeline
    await page.keyboard.press("j");
    await expect(steps.locator("li a.row").first()).toBeFocused();
    await page.keyboard.press("j");
    await expect(steps.locator("li a.row").nth(1)).toBeFocused();
    await pipeline.getByRole("button", { name: "Open the Sales board" }).click();
    await expect(page.getByTestId("customers-pipeline")).toBeVisible();
    await expect(list(page).getByTestId("customers-lists")).toContainText("Sales");
  });
}
