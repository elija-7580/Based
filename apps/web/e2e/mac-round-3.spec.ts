// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";
import { focusEditorEnd } from "./editor-helpers.js";
import { command, ready, test } from "./replay/fixture.js";

// Zweite Durchsicht am 27. 12. 2026: was dabei neu zu sehen ist, passt in jede Größe, hell und dunkel.
// Bilder mit BASED_SCREENSHOTS=1: test-results/screens/web-runde-3-*.png

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
async function shots(page: Page, name: string, check: () => Promise<void>) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await check();
    if (process.env.BASED_SCREENSHOTS !== "1" || test.info().project.name !== "chromium") continue;
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; document.documentElement.style.colorScheme = t; }, theme);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `test-results/screens/web-runde-3-${name}-${size.width}-${theme}.png` });
    }
  }
}

const pv = (kind: string, value: unknown) => ({ [kind]: { _0: value } });
const KINDS = ["Rent", "Tickets", "Workshops", "Repairs"];
async function seed(page: Page, view: Record<string, unknown>, rows: { id: string; title: string; values: Record<string, unknown> }[]) {
  const id = await page.evaluate(async ({ view, rows, KINDS }) => {
    interface Store { blocks: Map<string, { props: Record<string, unknown> }>; databases: Map<string, Record<string, unknown> & { properties: { type: string }[] }>; views: Map<string, { id: string; blockID: string }>; children(p: string): string[]; transact(n: string, f: (tx: { put(r: unknown): void; remove(k: string): void }) => void): void }
    const b = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const id = await b.client.command({ op: "createDatabase", rows: 1, title: "Garden budget" });
    const { store } = await b.client.openPage(id);
    const dbID = store.blocks.get(id)!.props.databaseID as string, db = store.databases.get(dbID)!, now = Date.now() / 1000 - 978_307_200;
    store.transact("Seed", (tx) => {
      for (const r of store.children("d:" + dbID)) tx.remove("block:" + r);
      tx.put({ kind: "database", data: { ...db, properties: [db.properties.find((p) => p.type === "title"),
        { id: "s", name: "Kind", type: "select", options: KINDS.map((name, i) => ({ id: "k" + i, name, color: ["gray", "blue", "green", "orange"][i] })) },
        { id: "n", name: "Amount", type: "number" }, { id: "waits", name: "Waits for", type: "relation", relation: { databaseID: dbID } }] } });
      const v = [...store.views.values()].find((x) => x.blockID === id)!;
      tx.put({ kind: "view", data: { ...v, ...view } });
      rows.forEach((r, i) => tx.put({ kind: "block", data: { id: r.id, type: "page", parent: "d:" + dbID, sk: "c" + String.fromCharCode(97 + i), text: r.title, values: r.values, createdAt: now, updatedAt: now } }));
    });
    return id;
  }, { view, rows, KINDS });
  await page.goto("/#page-" + id);
  await expect(page.getByTestId("database-view")).toBeVisible();
}

test("Diagramme gruppieren positive und negative Werte in Beschriftung, Tooltip und Number", async ({ page }) => {
  await ready(page);
  const chart = { xPropertyID: "s", yPropertyID: "n", aggregate: "sum", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false };
  const rows = [-12345, 34567].map((n, i) => ({ id: crypto.randomUUID(), title: KINDS[i]!, values: { s: pv("select", "k" + i), n: pv("number", n) } }));
  await seed(page, { type: "chart", name: "Balance", chart: { ...chart, kind: "bar" } }, rows);
  const bars = page.getByTestId("chart-bar");
  await expect(bars.locator(".value")).toHaveText(["-12,345", "34,567"]);
  await expect(bars.locator("title")).toHaveText(["Rent: -12,345", "Tickets: 34,567"]);
  await expect(bars.first()).toHaveAccessibleName("Rent: -12,345. Show rows");
  await seed(page, { type: "chart", name: "Total", chart: { ...chart, kind: "number" } }, rows.map(r => ({ ...r, id: crypto.randomUUID() })));
  await expect(page.locator(".dbui-chart-big")).toHaveText("22,222");
});

test("Balken unter null hängen an der Nulllinie und bleiben im Bild", async ({ page }) => {
  await ready(page);
  await seed(page, { type: "chart", name: "Balance", chart: { kind: "bar", xPropertyID: "s", yPropertyID: "n", aggregate: "sum", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false } },
    [-820, 1240, 360, -145].map((n, i) => ({ id: crypto.randomUUID(), title: KINDS[i]!, values: { s: pv("select", "k" + i), n: pv("number", n) } })));
  const bars = page.getByTestId("chart-bar").locator("rect");
  await shots(page, "diagramm", async () => {
    await expect(bars).toHaveCount(4);
    const b = await Promise.all([0, 1, 2, 3].map(async (i) => (await bars.nth(i).boundingBox())!));
    const zero = b[1]!.y + b[1]!.height;
    for (const up of [b[1]!, b[2]!]) expect(Math.abs(up.y + up.height - zero)).toBeLessThan(2);
    for (const down of [b[0]!, b[3]!]) expect(Math.abs(down.y - zero)).toBeLessThan(2);
    expect(b[0]!.height).toBeGreaterThan(b[3]!.height);
  });
});

test("Viele Vorgänger: eine Zeile im Menü, dahinter die Liste", async ({ page }) => {
  await ready(page);
  const ids = Array.from({ length: 7 }, () => crypto.randomUUID());
  await seed(page, { type: "list", name: "Steps" }, ["Open the garden", "Order soil", "Fix the gate", "Paint the sign", "Call the plumber", "Sort the tools", "Print tickets"]
    .map((title, i) => ({ id: ids[i]!, title, values: i ? {} : { waits: pv("relation", ids.slice(1)) } })));
  const row = page.locator(`[data-row-id="${ids[0]}"]`).first();
  await shots(page, "wartet-auf", async () => {
    await page.keyboard.press("Escape");
    await row.hover();
    await row.locator(".dbui-row-handle").click();
    await page.getByTestId("row-waits").click();
    await expect(page.getByTestId("row-unblock")).toHaveCount(6);
    await expect(page.getByTestId("row-unblock").last()).toBeInViewport({ ratio: 1 });
  });
});

test("Titel eines Meetings woanders geändert: die Frage steht unter dem Feld, mein Text bleibt", async ({ page }) => {
  await ready(page);
  const id = (await command(page, { op: "createPage", title: "Planning" })) as string;
  await page.goto("/#page-" + id);
  await focusEditorEnd(page);
  await page.keyboard.type("/meet");
  await expect(page.getByTestId("slash-menu").getByRole("option", { name: /Meeting notes/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "Meeting title" });
  await field.fill("Spring opening with the volunteers");
  await page.evaluate(async (pageID) => {
    interface Store { children(p: string): string[]; blocks: Map<string, { type: string }>; transact(n: string, f: (tx: { update(id: string, f: (b: { text?: string }) => void): void }) => void): void }
    const { store } = await (globalThis as unknown as { __based: { client: { openPage(id: string): Promise<{ store: Store }> } } }).__based.client.openPage(pageID);
    const m = store.children("b:" + pageID).find((x) => store.blocks.get(x)!.type === "meeting")!;
    store.transact("elsewhere", (tx) => tx.update(m, (b) => { b.text = "Volunteer evening"; }));
  }, id);
  const ask = page.getByTestId("meeting-title-conflict");
  await shots(page, "meeting-titel", async () => {
    await expect(ask).toContainText("Volunteer evening");
    await expect(ask.getByRole("button", { name: "Keep mine" })).toBeInViewport({ ratio: 1 });
    await expect(field).toHaveValue("Spring opening with the volunteers");
    // Beide Antworten stehen nebeneinander, auch wenn der Satz die Zeile füllt
    const [use, keep] = await Promise.all(["Use that title", "Keep mine"].map(async (name) => (await ask.getByRole("button", { name }).boundingBox())!));
    expect(Math.abs(use!.y - keep!.y)).toBeLessThan(2);
  });
  await ask.getByRole("button", { name: "Keep mine" }).click();
  await expect(ask).toHaveCount(0);
  await expect(field).toHaveValue("Spring opening with the volunteers");
});
