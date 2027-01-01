// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Untergruppen einer Tabelle: einstellen, einklappen, Zeile in einer Untergruppe anlegen, neu laden.
// Fotos in vier Breiten mit BASED_SCREENSHOTS=1 in Chromium; „before“ entsteht auch auf einem Stand ohne die Funktion.

const shots = process.env.BASED_SCREENSHOTS === "1";

/** Datenbank mit Beispielzeilen, schon nach „Stage“ gruppiert. */
async function seed(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(async () => {
    interface Tx { put(r: unknown): void; remove(k: string): void }
    interface Store {
      blocks: Map<string, { props: { databaseID: string } }>; databases: Map<string, Record<string, unknown>>; views: Map<string, { databaseID: string }>;
      children(parent: string): string[]; transact(name: string, f: (tx: Tx) => void): void;
    }
    const b = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const blockID = await b.client.command({ op: "createDatabase", rows: 1, title: "Website relaunch" });
    const { store } = await b.client.openPage(blockID);
    const dbID = store.blocks.get(blockID)!.props.databaseID;
    const now = (Date.now() - 978_307_200_000) / 1000;
    const rows: [string, string, string | null][] = [
      ["Draft the start page", "doing", "design"], ["Choose the photos", "doing", "design"], ["Rewrite the imprint", "doing", "text"],
      ["Collect references", "todo", "design"], ["Write the newsletter", "todo", "text"], ["Launch party", "todo", null],
    ];
    store.transact("Seed", (tx) => {
      for (const row of [...store.children("d:" + dbID)]) tx.remove("block:" + row);
      tx.put({ kind: "database", data: { ...store.databases.get(dbID)!, properties: [
        { id: "title", name: "Name", type: "title" },
        { id: "stage", name: "Stage", type: "select", options: [{ id: "doing", name: "In progress", color: "blue" }, { id: "todo", name: "To do", color: "gray" }] },
        { id: "team", name: "Team", type: "select", options: [{ id: "design", name: "Design", color: "purple" }, { id: "text", name: "Text", color: "green" }] },
      ] } });
      const view = [...store.views.values()].find((v) => v.databaseID === dbID)!;
      tx.put({ kind: "view", data: { ...view, groupBy: { propertyID: "stage" } } });
      rows.forEach(([text, stage, team], i) => tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + dbID, sk: "c" + i, text, createdAt: now, updatedAt: now,
        values: { stage: { select: { _0: stage } }, ...(team ? { team: { select: { _0: team } } } : {}) } } }));
    });
    return blockID;
  });
  await page.goto(`/#page-${id}`);
  await expect(page.getByText("Launch party", { exact: true })).toBeVisible();
}

/** Köpfe und Zeilen in Reihenfolge: „# Gruppe“, „## Untergruppe“, „Zeile“. */
const outline = (page: Page) => page.locator("[data-group-head], .dbui-vrow[data-row-id]").evaluateAll((els) => els.map((el) => {
  const text = (q: string) => el.querySelector(q)?.textContent?.replace("Open", "").trim();
  return el.hasAttribute("data-row-id") ? text(".dbui-cell.title") : `${el.getAttribute("data-level") === "1" ? "##" : "#"} ${text(".dbui-pill") ?? text(".dbui-group-title")}`;
}));

async function openGroup(page: Page): Promise<void> {
  await page.getByRole("button", { name: "View settings" }).first().click();
  await page.getByRole("menuitem", { name: /^Group/ }).click();
}
async function close(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "View settings" })).toHaveCount(0);
}

const SPLIT = ["# No Stage", "# In progress", "## Design", "Draft the start page", "Choose the photos", "## Text", "Rewrite the imprint",
  "# To do", "## No Team", "Launch party", "## Design", "Collect references", "## Text", "Write the newsletter"];
const sorted = (x: (string | undefined)[]) => [...x].sort();

test("Untergruppen: einstellen, einklappen, Zeile anlegen, neu laden", async ({ page }, info) => {
  await seed(page, "light");
  await expect(page.locator("[data-level]")).toHaveCount(0);
  await openGroup(page);
  await page.getByLabel("Sub-group by").selectOption({ label: "Team" });
  await close(page);
  await expect.poll(async () => sorted(await outline(page))).toEqual(sorted(SPLIT));

  // Die Untergruppe steht sichtbar eine Stufe tiefer als ihre Gruppe.
  const left = async (level: string) => (await page.locator(`[data-group-head]${level} .dbui-pill`).first().boundingBox())!.x;
  expect(await left("[data-level]")).toBeGreaterThan(await left(":not([data-level])") + 16);

  await page.getByRole("button", { name: "Collapse Text in In progress" }).click();
  await expect.poll(() => outline(page)).not.toContain("Rewrite the imprint");
  expect(await outline(page)).toContain("Write the newsletter");
  await page.getByRole("button", { name: "Expand Text in In progress" }).click();

  // „New“ unter „Text“ in „To do“: die Zeile bekommt beide Werte und bleibt auch nach dem Neuladen dort.
  const row = page.locator(".dbui-vrow[data-row-id]", { hasText: "Write the newsletter" });
  const index = Number(await row.getAttribute("data-index"));
  await page.locator(`.dbui-vrow.new[data-index="${index + 1}"] .dbui-new-row`).click();
  await page.keyboard.type("Proofread");
  await page.keyboard.press("Enter");
  const made = page.locator(".dbui-vrow[data-row-id]", { hasText: "Proofread" });
  await expect(made).toContainText("To do");
  await expect(made).toContainText("Text");
  const now = await outline(page);
  expect(now.indexOf("Proofread")).toBe(now.indexOf("Write the newsletter") + 1);
  // Neuladen nur in Chromium: WebKit speichert im Standard-Kontext nur im Speicher, und dauerhafte Profile teilen sich auf
  // macOS den Dateispeicher, parallele Läufe stören sich dann.
  if (info.project.name !== "chromium") return;
  await page.reload();
  await expect.poll(() => outline(page)).toEqual(now);
});

for (const theme of ["light", "dark"] as const) {
  test(`Untergruppen: Bilder in vier Breiten (${theme})`, async ({ page }, info) => {
    test.skip(!shots || info.project.name !== "chromium", "Nur für Bilder");
    const shoot = async (step: string) => {
      for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [375, 812]] as const) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/web-sub-groups-${step}-${theme}-${width}.png`, animations: "disabled" });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    await seed(page, theme);
    await shoot("before");
    await openGroup(page);
    await expect(page.getByLabel("Sub-group by")).toBeVisible();
    await shoot("setting");
    await page.getByLabel("Sub-group by").selectOption({ label: "Team" });
    await close(page);
    await expect(page.locator("[data-level]")).toHaveCount(5);
    await shoot("after");
  });
}
