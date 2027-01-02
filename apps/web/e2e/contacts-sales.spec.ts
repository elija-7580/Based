// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { installMailFake } from "./mail-fake.js";
import { areaMore } from "./area-more.js";
import { expect, test, type Page } from "@playwright/test";

// Kontakte und Vertrieb in „Customers“ (Elija 11.12.2026): Beziehungen zwischen Personen (ein Record, beide Seiten
// lesen ihn), Rolle, In Kontakt bleiben, Verlauf, Dubletten zusammenführen; „Sales“ mit Prognose, nächsten Schritten
// und fälligen Kontakten. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-contacts-<zustand>-<theme>-<breite>.png.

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
    await page.screenshot({ path: `test-results/screens/web-contacts-${name}-${theme}-${size.width}.png` });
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

    // leer: nur die eine Aktion
    const relations = page.getByTestId("customer-relations");
    await expect(relations.locator("li, p")).toHaveCount(0);

    // Beziehung zu einer bekannten Person: der Satz steht vor dem Speichern da
    await relations.getByRole("button", { name: "Add relationship" }).click();
    const form = page.getByTestId("customers-add-relation");
    await form.getByTestId("customers-relation-type").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Reports to" }).click();
    await form.getByLabel("Person").fill("Jane Doe");
    await expect(form.getByRole("button", { name: "Add relationship" })).toBeDisabled();
    await form.getByLabel("Person").fill("lena haddad");
    await expect(form.getByTestId("customers-relation-plan")).toHaveText("Jane Doe: reports to Lena Haddad.");
    await form.getByLabel("Note").fill("Since 2025");
    await shots(page, "relation-dialog", theme, browserName);
    await form.getByRole("button", { name: "Add relationship" }).click();
    await expect(page.getByTestId("customers-add-relation")).toHaveCount(0);
    await expect(relations.locator("li")).toHaveCount(1);
    await expect(relations.locator("li")).toContainText("Lena Haddad");
    await expect(relations.locator("li")).toContainText("Reports to · Acme · Since 2025");

    // eine unbekannte Person wird angelegt; dieselbe Beziehung entsteht kein zweites Mal
    await relations.getByRole("button", { name: "Add relationship" }).click();
    await page.getByTestId("customers-add-relation").getByLabel("Person").fill("Newt Scamander");
    await expect(page.getByTestId("customers-relation-plan")).toContainText("isn't in People yet and will be added");
    await page.getByTestId("customers-add-relation").getByLabel("Person").press("Enter");
    await expect(page.getByTestId("customers-add-relation")).toHaveCount(0);
    await expect(relations.locator("li")).toHaveCount(2);
    await relations.getByRole("button", { name: "Add relationship" }).click();
    await page.getByTestId("customers-add-relation").getByLabel("Person").fill("Newt Scamander");
    await page.getByTestId("customers-add-relation").getByLabel("Person").press("Enter");
    await expect(page.getByTestId("customer-notice")).toContainText("already there");
    await expect(relations.locator("li")).toHaveCount(2);

    // Rolle und In Kontakt bleiben
    const details = page.getByTestId("customer-details");
    const add = async (name: string) => { await details.getByRole("button", { name: "Add detail" }).click(); await page.getByRole("menuitem", { name }).click(); };
    await add("Job title");
    await details.getByRole("textbox", { name: "Job title" }).fill("Head of Sales");
    await page.keyboard.press("Enter");
    // Abnahme 22.12.2026: die Nummer steht oben bei Rolle, Firma und Adresse, ohne zu rollen.
    for (const [id, text] of [["title", "Head of Sales"], ["company", "Acme"], ["email", "jane.doe@acme.com"], ["phone", "+43 660 1000000"]] as const) await expect(page.getByTestId("customer-" + id)).toContainText(text);
    await expect(page.getByTestId("customer-phone")).toBeInViewport({ ratio: 1 });
    await expect(record(page).getByRole("button", { name: "Call Jane Doe" })).toBeVisible();
    await add("Stay in touch");
    await details.getByTestId("customer-rhythm").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Every week" }).click();
    await expect(page.getByTestId("customer-due")).toContainText("in 7 days");
    await record(page).getByRole("button", { name: /^Log contact/ }).click();
    await expect(page.getByTestId("customer-notice")).toContainText("Contact logged");
    await fits(page, "customer-screen");
    await shots(page, "person", theme, browserName);

    // Verlauf: zusammengesetzt, neuestes zuerst; Einträge führen zum Ziel
    const timeline = page.getByTestId("customer-timeline");
    await expect(timeline.locator("li").first()).toContainText("In contact");
    await expect(timeline).toContainText("Reports to Lena Haddad");
    await expect(timeline.locator("li").last()).toContainText("Added to People");
    await fits(page, "customer-screen");
    await shots(page, "timeline", theme, browserName);
    await timeline.getByRole("link", { name: "Reports to Lena Haddad" }).click();

    // die andere Seite liest dieselbe Beziehung andersherum; entfernen
    await expect(page.getByTestId("customer-name")).toHaveText("Lena Haddad");
    await expect(page.getByTestId("customer-relations").locator("li")).toContainText("Manages · Acme · Since 2025");
    await page.getByTestId("customer-relations").getByRole("button", { name: "Remove relationship with Jane Doe" }).click();
    await expect(page.getByTestId("customer-relations").locator("li")).toHaveCount(0);

    // Dublette: gleicher Name → Hinweis, zusammenführen mit Rückfrage
    await customers(page, { op: "createContact", name: "Jane Doe" });
    await page.getByTestId("area-topbar").getByRole("link", { name: "People" }).click();
    await open(page, "customer-" + seeded.personID);
    const dup = page.getByTestId("customer-duplicates");
    await expect(dup.locator("li")).toHaveCount(1);
    await shots(page, "duplicate", theme, browserName);
    await dup.getByRole("button", { name: /^Merge Jane Doe/ }).click();
    const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await expect(confirm).toContainText("Merge these people?");
    await confirm.getByRole("button", { name: "Merge" }).click();
    await expect(page.getByTestId("trash-toast")).toContainText("Merged Jane Doe");
    await expect(page.getByTestId("customer-duplicates")).toHaveCount(0);
    await expect(page.getByTestId("customer-relations").locator("li")).toHaveCount(1);
  });

  test(`Adressbuch: vCard aus iCloud oder Google importieren (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, "customers");
    const vcf = ["BEGIN:VCARD", "VERSION:3.0", "N:Doe;Jane;;;", "FN:Jane Doe", "ORG:Acme;", "TITLE:Head of Sales", "item1.EMAIL;type=INTERNET:jane@acme.com", "TEL;type=CELL:+43 660 1234567", "END:VCARD",
      "BEGIN:VCARD", "VERSION:3.0", "FN:Omar Haddad", "ORG:Initech", "END:VCARD", "BEGIN:VCARD", "VERSION:3.0", "NOTE:empty", "END:VCARD"].join("\r\n");
    await areaMore(page);
    await expect(page.getByRole("menuitem", { name: /^Import people/ })).toContainText("vCard, LinkedIn export or CSV");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: /^Import people/ }).click();
    await (await chooser).setFiles({ name: "contacts.vcf", mimeType: "text/vcard", buffer: Buffer.from(vcf) });
    const preview = page.getByTestId("customers-import-review");
    await expect(preview).toContainText("2 rows recognized · 1 skipped");
    await expect(preview).toContainText("Jane Doe");
    expect(await customers(page, { op: "overview" })).toMatchObject({ people: [], companies: [] });
    await preview.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByTestId("trash-toast")).toContainText("2 contacts added, 1 skipped");
    await expect(page.getByTestId("customers-people").locator("li")).toHaveCount(2);
    const after = await customers<{ people: { name: string; title?: string; companyName?: string }[] }>(page, { op: "overview" });
    expect(after.people.map((p) => [p.name, p.title, p.companyName]).sort()).toEqual([["Jane Doe", "Head of Sales", "Acme"], ["Omar Haddad", undefined, "Initech"]]);
    // Die falsche Datei erwischt: ein Klick nimmt den ganzen Import zurück.
    await page.getByTestId("trash-toast").getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await customers<{ people: unknown[]; companies: unknown[] }>(page, { op: "overview" })).people.length).toBe(0);
  });

  test(`Kalender: Teilnehmer als Kontakte vorschlagen, nächster Termin an der Person (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#prefs-my-connections");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.evaluate(() => {
      const pad = (n: number) => String(n).padStart(2, "0");
      const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
      const me = "ORGANIZER;CN=Me:mailto:me@mycompany.com";
      const ev = (uid: string, title: string, offset: number, lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, `DTSTART:${day(offset)}T100000`, `DTEND:${day(offset)}T110000`, me, ...lines, "END:VEVENT"].join("\r\n");
      const work = ["BEGIN:VCALENDAR", "X-WR-CALNAME:Work",
        ev("1", "Kickoff with Acme", 1, ["ATTENDEE;CN=Jane Doe:mailto:jane@acme.com", "ATTENDEE;CN=Omar Haddad:mailto:omar@acme.com", "ATTENDEE;CUTYPE=ROOM;CN=Room 4:mailto:room4@resource.calendar.google.com"]),
        ev("2", "Pricing review", 2, ["ATTENDEE;CN=Omar Haddad:mailto:omar@acme.com"]),
        ev("3", "Lunch", 3, ["ATTENDEE:mailto:mei.chen@gmail.com"]),
        "END:VCALENDAR"].join("\r\n");
      (globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } }).__based.calendarICS = async () => work;
    });
    const settings = page.getByTestId("settings-page");
    await settings.getByRole("button", { name: "Connect Google calendar link" }).click();
    const dialog = page.getByTestId("connection-dialog");
    await dialog.getByLabel("Calendar link").fill("https://calendar.test/work.ics");
    await dialog.getByRole("button", { name: "Connect calendar" }).click();
    await expect(page.getByTestId("connections-message")).toContainText("Connected Work");
    await customers(page, { op: "createContact", name: "Jane Doe", email: "jane@acme.com" });
    await page.evaluate(() => { location.hash = "customers-sales"; });
    await expect(list(page)).toHaveAttribute("data-loaded", "");

    // wer schon da ist (Jane), man selbst und der Raum fehlen; wer öfter vorkommt, steht oben
    const suggested = page.getByTestId("sales-suggested");
    await expect(suggested.locator("li")).toHaveCount(2);
    await expect(suggested.locator("li").first()).toContainText("Omar Haddad");
    await expect(suggested.locator("li").first()).toContainText("omar@acme.com · Acme · Kickoff with Acme and 1 more");
    await expect(suggested.locator("li").nth(1)).toContainText("Mei Chen");
    await fits(page, "customers-screen");
    await shots(page, "suggested", theme, browserName);
    await suggested.getByRole("button", { name: "Review Omar Haddad" }).click();
    const sources = suggested.getByRole("list", { name: "Sources" });
    await expect(sources.getByRole("link", { name: "Kickoff with Acme" })).toHaveAttribute("href", /^#calendar\//);
    await expect(sources.getByRole("link")).toHaveCount(2);
    await expect(sources).toContainText("Calendar ·");
    const form = page.getByTestId("customers-new-contact");
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(suggested.locator("li")).toHaveCount(2);
    await suggested.getByRole("button", { name: "Review Omar Haddad" }).click();
    const company = form.getByRole("checkbox", { name: /Link to Acme/ });
    await expect(company).not.toBeChecked();
    await company.click();
    await expect(company).toBeChecked();
    await form.getByRole("button", { name: "Create person" }).click();
    await expect(page.getByTestId("customer-name")).toHaveText("Omar Haddad");

    // an der Person steht der nächste Termin
    const people = (await customers<{ people: { id: string; name: string; companyName?: string }[] }>(page, { op: "overview" })).people;
    const omar = people.find((p) => p.name === "Omar Haddad")!;
    expect(omar.companyName).toBe("Acme");
    await page.evaluate((id) => { location.hash = "customer-" + id; }, omar.id);
    await expect(page.getByTestId("customer-next-event")).toContainText("Kickoff with Acme");
  });

  test(`Netz einer Person: Mitte, Ring, außen; Personen sind Links (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, "customers");
    const seeded = await customers<{ personID: string }>(page, { op: "seed", companies: 3, long: true });
    const all = (await customers<{ people: { id: string; name: string }[] }>(page, { op: "overview" })).people;
    const id = (name: string) => all.find((p) => p.name === name)!.id;
    const me = seeded.personID;
    for (const [from, to, type] of [[me, id("Lena Haddad"), "Reports to"], [me, id("Omar Chen"), "Knows"], [me, id("Tariq Bauer"), "Friend of"], [me, id("Mei Okafor"), "Introduced by"],
      [id("Lena Haddad"), id("Sofia Rossi"), "Manages"], [id("Lena Haddad"), id("Sam Private"), "Knows"], [id("Omar Chen"), id("Tariq Bauer"), "Colleague of"]] as const) {
      expect(await customers(page, { op: "link", fromID: from, toID: to, type })).toMatchObject({ existed: false });
    }
    await open(page, "customer-" + me);
    const net = page.getByTestId("customer-network");
    await expect(net.locator(".cust-node")).toHaveCount(7);
    await expect(net.locator('.cust-node[data-ring="0"]')).toContainText("Dr. Jane");
    await expect(net.getByRole("link", { name: "Lena Haddad: Reports to" })).toBeVisible();
    await expect(net.getByRole("link", { name: /^Sofia Rossi: Manages Lena Haddad$/ })).toBeVisible();
    await expect(net.locator("line")).toHaveCount(7);

    // in allen drei Größen: jede Pille liegt ganz in der Fläche, keine zwei überdecken sich
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      // Das Netz legt sich nach der neuen Breite neu aus (WebKit braucht dafür mitunter länger als einen Frame).
      await expect.poll(() => net.evaluate((el) => {
        const area = el.getBoundingClientRect();
        const boxes = [...el.querySelectorAll(".cust-node")].map((n) => n.getBoundingClientRect());
        const outside = boxes.filter((b) => b.left < area.left - 1 || b.right > area.right + 1 || b.top < area.top - 1 || b.bottom > area.bottom + 1).length;
        let over = 0;
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!, b = boxes[j]!;
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) over += 1;
        }
        return { outside, over };
      }), { message: `Netz bei ${size.width}`, timeout: 3000 }).toEqual({ outside: 0, over: 0 });
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    await fits(page, "customer-screen");
    await shots(page, "network", theme, browserName);

    // Tastatur: der Link bekommt den Fokus, Enter öffnet die Person; dort ist sie die Mitte
    await net.getByRole("link", { name: "Lena Haddad: Reports to" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("customer-name")).toHaveText("Lena Haddad");
    await expect(page.getByTestId("customer-network").locator('.cust-node[data-ring="0"]')).toHaveText("Lena Haddad");
    await expect(page.getByTestId("customer-network").getByRole("link", { name: /^Dr\. Jane.*: Manages$/ })).toBeVisible();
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

    await page.getByTestId("customers-nav-people").click();
    await page.getByTestId("customers-nav-sales").click();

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
    await expect(pipeline).toContainText("100%");
    await expect(pipeline.locator("div").filter({ has: page.getByText("Overdue steps", { exact: true }) }).locator("dd")).toHaveText("1");
    await expect(pipeline).toContainText("1 deal");
    const stages = await pipeline.locator("ul.group li").evaluateAll((items) => items.map((li) => [...li.querySelectorAll("strong, .cust-num")].map((e) => e.textContent)));
    expect(stages.map((s) => s[0])).toEqual(["Lead", "Qualified", "Demo", "Trial", "Negotiation"]);
    const numbers = (s: string | null | undefined) => Number((s ?? "").replace(/[^0-9.]/g, ""));
    const weighted = stages.reduce((sum, s) => sum + numbers(s[3]), 0);
    expect(Math.abs(numbers(await pipeline.getByTestId("sales-forecast").textContent()) - weighted)).toBeLessThanOrEqual(stages.length);
    await fits(page, "customers-screen");
    await shots(page, "sales", theme, browserName);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(() => pipeline.locator(".row.cust-static").first().evaluate(row => {
      const area = row.getBoundingClientRect();
      return row.querySelector("strong")!.getBoundingClientRect().width > 0 &&
        [...row.querySelectorAll(".cust-num")].every(n => n.getBoundingClientRect().right <= area.right + 1);
    })).toBe(true);
    await page.setViewportSize({ width: 1280, height: 820 });

    // Tastatur: j/k durch die Zeilen, Enter öffnet; „Open board“ führt zur Pipeline
    await page.keyboard.press("j");
    await expect(steps.locator("li a.row").first()).toBeFocused();
    await page.keyboard.press("j");
    await expect(steps.locator("li a.row").nth(1)).toBeFocused();
    await pipeline.getByTestId("sales-sources").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Overdue", exact: true }).click();
    await expect(pipeline.getByTestId("sales-source-deals").getByRole("link")).toHaveAttribute("href", "#page-" + first.rowID);
    await pipeline.getByRole("button", { name: "Open the Sales board" }).click();
    await expect(page.getByTestId("customers-pipeline")).toBeVisible();
    await expect(page.getByTestId("area-sidebar").getByRole("button", { name: /^Sales/ })).toHaveAttribute("aria-current", "page");
  });
}

test("Customers hat seine eigene Leiste: Listen, Follow-ups, Pipelines; auch auf der Seite einer Person", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page, "customers");
  const person = await customers<{ id: string }>(page, { op: "createContact", name: "Jane Doe", email: "jane@acme.com" });
  await customers(page, { op: "createPipeline", name: "Sales" });
  const area = page.getByTestId("area-sidebar");
  await expect(area).toHaveAttribute("aria-label", "People");
  // Elija 24.12.2026: Die Leiste bleibt, wie sie ist; die Listen stehen in der Spalte des Bereichs daneben
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
  // People öffnet mit den Personen (13.12.2026); Companies steht darunter
  await expect(area.getByRole("button", { name: /^All people/ })).toHaveAttribute("aria-current", "page");
  await area.getByRole("button", { name: /^Companies/ }).click();
  await expect(area.getByRole("button", { name: /^Companies/ })).toHaveAttribute("aria-current", "page");
  // Zeilen sind 32 px hoch (Standardgröße md)
  expect((await area.getByRole("button", { name: /^All people/ }).boundingBox())!.height).toBe(32);
  await area.getByRole("button", { name: /^All people/ }).click();
  await expect(page).toHaveURL(/#customers-people$/);
  await expect(area.getByRole("button", { name: /^All people/ })).toHaveAttribute("aria-current", "page");
  // Zahlen stehen nur, wo etwas zu tun ist
  await expect(area.getByRole("button", { name: /^All people/ })).toHaveText("All people");
  await area.getByRole("button", { name: "Follow-ups" }).click();
  await expect(page).toHaveURL(/#customers-sales$/);
  await area.getByRole("button", { name: "Sales", exact: true }).click();
  await expect(page.getByTestId("customers-pipeline")).toBeVisible();
  await expect(area.getByRole("button", { name: "Sales", exact: true })).toHaveAttribute("aria-current", "page");
  // People gehört zur Library: sie ist in der Leiste markiert; nach rechts geht es direkt zu den Orten des Bereichs.
  const people = page.getByTestId("rail").getByRole("button", { name: "Library", exact: true }).first();
  await expect(people).toHaveAttribute("aria-current", /./);
  await people.focus();
  await page.keyboard.press("ArrowRight");
  // → landet in der Spalte des Bereichs auf dem offenen Ort (People); von dort geht es mit ↓ weiter zu seinen Listen.
  await expect(page.getByTestId("family-customers")).toBeFocused();
  await area.getByRole("button", { name: "Sales", exact: true }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(area.getByRole("button", { name: "New pipeline" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(area.getByRole("button", { name: "Follow-ups" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(area.getByRole("button", { name: /^Companies/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#customers-people$/);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-contacts-area-sidebar-${theme}-${size.width}.png` });
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });
  }
  // die Seite einer Person behält die Leiste, „People“ bleibt markiert
  await open(page, "customer-" + person.id);
  await expect(area.getByRole("button", { name: /^All people/ })).toHaveAttribute("aria-current", "page");
  await area.getByRole("button", { name: /^Companies/ }).click();
  await expect(page).toHaveURL(/#customers-companies$/);
});

test("Companies grouped by the selected board, filtered and restored", async ({ page }) => {
  await open(page, "customers-companies");
  const picker = page.getByTestId("companies-group");
  await expect(picker).toHaveCount(0);
  const add = (name: string) => customers<{ id: string }>(page, { op: "createCompany", name });
  const a = await add("Northstar");
  await add("Missing");
  const hidden = await add("Archived");
  await customers(page, { op: "update", id: hidden.id, patch: { archived: true } });
  const pipeline = (name: string, stages: string[], tracks = "company") =>
    customers<{ id: string; stages: { id: string }[] }>(page, { op: "createPipeline", name, stages, tracks });
  const first = await pipeline("Acquisition", ["Intro", "Demo"]);
  const second = await pipeline("Support", ["Onboarding", "Care"]);
  await pipeline("Hiring", ["Interview"], "contact");
  const entry = (p: typeof first, i: number, recordID = a.id) => customers<{ rowID: string }>(page,
    { op: "addEntry", pipelineID: p.id, recordID, stageID: p.stages[i]!.id });
  const deal = await entry(first, 1);
  await entry(first, 0, hidden.id);
  await entry(second, 0);
  await open(page, "customers-people");
  await open(page, "customers-companies");
  const rows = page.getByTestId("customers-companies");
  const choose = async (name: string) => {
    await picker.getByRole("button").click();
    await expect(page.getByRole("menuitem", { name: "Hiring" })).toHaveCount(0);
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await expect(rows.getByRole("heading")).toHaveCount(0);
  await choose("Acquisition");
  await expect(rows.getByRole("heading")).toHaveText(["Demo", "Unassigned"]);
  await choose("Support");
  await expect(rows.getByRole("heading")).toHaveText(["Onboarding", "Unassigned"]);
  await choose("Acquisition");
  await customers(page, { op: "saveDeal", rowID: deal.rowID, patch: { stage: "Intro" } });
  await expect(rows.getByRole("heading")).toHaveText(["Intro", "Unassigned"]);
  await page.getByPlaceholder("Search companies").fill("north");
  await expect(rows.getByRole("heading")).toHaveText(["Intro"]);
  await rows.getByRole("link", { name: "Northstar" }).click();
  await expect(record(page)).toBeVisible();
  await page.goBack();
  await expect(rows.getByRole("heading")).toHaveText(["Intro"]);
  await expect(page.getByPlaceholder("Search companies")).toHaveValue("north");
  await expect(rows.getByRole("link", { name: "Northstar" })).toBeFocused();
  await choose("No grouping");
  await expect(rows.getByRole("heading")).toHaveCount(0);
});

test("Inbox suggestions use only the selected account and link to the original conversation", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 2 as const });
  await open(page, "customers-sales");
  await page.getByRole("button", { name: "Review inbox senders" }).click();
  await page.getByTestId("sales-inbox").getByRole("button").click();
  await page.getByRole("menuitem", { name: "ann@work.example" }).click();
  const suggestions = page.getByTestId("sales-suggested");
  await suggestions.getByRole("button", { name: "Review Lena Hoffmann" }).click();
  await expect(suggestions).not.toContainText("wort@lang.example");
  await expect(suggestions.getByRole("link", { name: "Quarterly numbers are in" })).toHaveAttribute("href", /t-numbers/);
  await expect(suggestions).toContainText("Mail ·");
  expect(await customers(page, { op: "overview" })).toMatchObject({ people: [], companies: [] });
  await page.getByTestId("customers-new-contact").getByRole("button", { name: "Create person" }).click();
  await expect(page.getByTestId("customer-name")).toHaveText("Lena Hoffmann");
});

test("A sales next step creates a task linked to the deal", async ({ page }) => {
  await open(page, "customers");
  await customers(page, { op: "seed", companies: 4 });
  await open(page, "customers-sales");
  const steps = page.getByTestId("sales-attention");
  await steps.getByRole("button", { name: /^New task for/ }).first().click();
  await steps.getByLabel("Task title").fill("Follow up with buyer");
  await steps.getByRole("button", { name: "Create", exact: true }).click();
  await expect(steps.getByRole("button", { name: "Open task" })).toBeVisible();
  await steps.getByRole("button", { name: "Open task" }).click();
  await expect(page).toHaveURL(/#page-/);
});

test("A won deal becomes one project with a dated follow-up, and the deal leads back to it", async ({ page }) => {
  await open(page, "customers");
  await customers(page, { op: "seed", companies: 4 });
  const sales = await customers<{ attention: { rowID: string; title: string }[] }>(page, { op: "sales" });
  const deal = sales.attention[0]!;
  await customers(page, { op: "saveDeal", rowID: deal.rowID, patch: { outcome: "Won" } });
  await open(page, "customers-sales");
  const sources = page.getByTestId("sales-source-deals");
  const showWon = async () => {
    await page.getByTestId("sales-sources").first().getByRole("button").click();
    await page.getByRole("menuitem", { name: "Won", exact: true }).click();
  };
  await showWon();
  await sources.getByRole("button", { name: "Start project for " + deal.title, exact: true }).click();
  await sources.getByRole("button", { name: /^Project template/ }).click();
  await page.getByRole("menuitem", { name: "Client kickoff" }).click();
  await sources.getByLabel("Follow-up date").fill("2027-02-30");
  await expect(sources).toContainText("Enter a valid date (YYYY-MM-DD).");
  await expect(sources.getByRole("button", { name: "Create project" })).toBeDisabled();
  await sources.getByLabel("Follow-up date").fill("2027-02-28");
  await sources.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
  const project = page.url();

  await open(page, "customers-sales");
  await showWon();
  await expect(sources.getByRole("button", { name: "Start project for " + deal.title, exact: true })).toHaveCount(0);
  await sources.getByRole("button", { name: "Open project for " + deal.title, exact: true }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
  expect(page.url()).toBe(project);
});
