// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Unterzeilen einer Tabelle: einschalten, einklappen, mit der Tastatur gehen, eine anlegen, neu laden.
// Fotos in vier Breiten mit BASED_SCREENSHOTS=1 in Chromium; „before“ entsteht auch auf einem Stand ohne die Funktion.

const shots = process.env.BASED_SCREENSHOTS === "1";

/** Datenbank mit Beispielzeilen. Die Relationen gibt es schon, der Schalter der Ansicht ist noch aus. */
async function seed(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(async () => {
    interface Tx { put(r: unknown): void; remove(k: string): void }
    interface Store {
      blocks: Map<string, { props: { databaseID: string } }>; databases: Map<string, Record<string, unknown>>;
      children(parent: string): string[]; transact(name: string, f: (tx: Tx) => void): void;
    }
    const b = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const blockID = await b.client.command({ op: "createDatabase", rows: 1, title: "Website relaunch" });
    const { store } = await b.client.openPage(blockID);
    const dbID = store.blocks.get(blockID)!.props.databaseID;
    const now = (Date.now() - 978_307_200_000) / 1000;
    const names: [string, number | null, string][] = [
      ["Design", null, "doing"], ["Collect references", 0, "done"], ["Draft the start page", 0, "doing"], ["Choose the photos", 2, "todo"],
      ["Content", null, "todo"], ["Rewrite the imprint", 4, "todo"], ["Launch party", null, "todo"],
    ];
    const ids = names.map(() => crypto.randomUUID());
    const relation = (list: string[]) => ({ relation: { _0: list } });
    store.transact("Seed", (tx) => {
      for (const row of [...store.children("d:" + dbID)]) tx.remove("block:" + row);
      tx.put({ kind: "database", data: { ...store.databases.get(dbID)!, properties: [
        { id: "title", name: "Name", type: "title" },
        { id: "stage", name: "Stage", type: "select", options: [{ id: "todo", name: "To do", color: "gray" }, { id: "doing", name: "In progress", color: "blue" }, { id: "done", name: "Done", color: "green" }] },
        { id: "parent", name: "Parent item", type: "relation", relation: { databaseID: dbID, syncedPropertyID: "subs", limitOne: true } },
        { id: "subs", name: "Sub-items", type: "relation", relation: { databaseID: dbID, syncedPropertyID: "parent" } },
      ] } });
      names.forEach(([text, up, stage], i) => tx.put({ kind: "block", data: { id: ids[i], type: "page", parent: "d:" + dbID, sk: "c" + i, text, createdAt: now, updatedAt: now, values: {
        stage: { select: { _0: stage } },
        ...(up === null ? {} : { parent: relation([ids[up]!]) }),
        ...(names.some((n) => n[1] === i) ? { subs: relation(ids.filter((_, k) => names[k]![1] === i)) } : {}),
      } } }));
    });
    return blockID;
  });
  await page.goto(`/#page-${id}`);
  await expect(page.getByText("Launch party", { exact: true })).toBeVisible();
}

/** Zeilen der Tabelle als „Tiefe Name“, in Reihenfolge. */
const outline = (page: Page) => page.locator("[data-row-id][data-depth]").evaluateAll((rows) =>
  rows.map((r) => `${r.getAttribute("data-depth")} ${r.querySelector(".dbui-cell.title")?.textContent?.replace("Open", "").trim()}`));

async function openLayout(page: Page): Promise<void> {
  await page.getByRole("button", { name: "View settings" }).first().click();
  await page.getByRole("menuitem", { name: /^Layout/ }).click();
}

const NESTED = ["0 Design", "1 Collect references", "1 Draft the start page", "2 Choose the photos", "0 Content", "1 Rewrite the imprint", "0 Launch party"];

test("Unterzeilen: einschalten, einklappen, per Tastatur, anlegen, neu laden", async ({ page }, info) => {
  await seed(page, "light");
  await expect(page.locator("[data-depth]")).toHaveCount(0);
  await openLayout(page);
  await page.getByLabel("Show sub-items").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(() => outline(page)).toEqual(NESTED);
  await expect(page.getByRole("treegrid")).toHaveCount(1);
  await expect(page.getByRole("row", { name: /Choose the photos/, level: 3 })).toHaveCount(1);

  // Eingeklapptes fällt aus der Auswahl, die Leiste zählt nur Gezeigtes.
  for (const name of ["Collect references", "Launch party"]) {
    const row = page.locator("[data-row-id]").filter({ has: page.locator(".dbui-cell.title", { hasText: name }) });
    await row.hover();
    await row.locator(".dbui-row-check").click();
  }
  await expect(page.getByTestId("selection-bar")).toContainText("2 selected");
  await page.getByRole("button", { name: "Collapse Design" }).click();
  await expect(page.getByTestId("selection-bar")).toContainText("1 selected");
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect.poll(() => outline(page)).toEqual(["0 Design", "0 Content", "1 Rewrite the imprint", "0 Launch party"]);
  await expect(page.getByRole("button", { name: "Expand Design" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("row", { name: /Design/, expanded: false })).toHaveCount(1);
  await page.getByRole("button", { name: "Expand Design" }).click();
  await expect.poll(() => outline(page)).toEqual(NESTED);

  // ⌥← geht zur Oberzeile und klappt sie beim nächsten Mal ein, ⌥→ öffnet sie wieder.
  await page.locator("[data-row-id]", { hasText: "Rewrite the imprint" }).getByRole("gridcell").nth(2).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+ArrowLeft");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => outline(page)).toEqual(NESTED.filter((r) => !r.includes("imprint")));
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(() => outline(page)).toEqual(NESTED);

  await page.locator("[data-row-id]", { hasText: "Launch party" }).click({ button: "right", position: { x: 160, y: 10 } });
  await page.getByTestId("row-add-sub-item").click();
  await page.keyboard.type("Book the room");
  await page.keyboard.press("Enter");
  await expect.poll(() => outline(page)).toContain("1 Book the room");

  // Neuladen nur in Chromium: WebKit speichert im Standard-Kontext nur im Speicher, und dauerhafte Profile teilen sich auf
  // macOS den Dateispeicher, parallele Läufe stören sich dann.
  if (info.project.name !== "chromium") return;
  await page.reload();
  await expect.poll(() => outline(page)).toEqual([...NESTED, "1 Book the room"]);
});

for (const theme of ["light", "dark"] as const) {
  test(`Unterzeilen: Bilder in vier Breiten (${theme})`, async ({ page }, info) => {
    test.skip(!shots || info.project.name !== "chromium", "Nur für Bilder");
    const shoot = async (step: string) => {
      for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [375, 812]] as const) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/web-sub-items-${step}-${theme}-${width}.png`, animations: "disabled" });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    await seed(page, theme);
    await shoot("before");
    await openLayout(page);
    await expect(page.getByLabel("Show sub-items")).toBeVisible();
    await shoot("setting");
    await page.getByLabel("Show sub-items").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect.poll(() => outline(page)).toEqual(NESTED);
    await page.getByRole("button", { name: "Collapse Content" }).click();
    await shoot("after");
  });
}
