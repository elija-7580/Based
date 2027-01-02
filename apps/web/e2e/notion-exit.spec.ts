// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page, type Route } from "@playwright/test";
import { IDS, type World } from "../../../packages/core/test/fixtures/hybrid-world.js";
import { exitWorld } from "../../../packages/core/test/fixtures/notion-exit.js";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" };
const BASE = "http://notion.test/v1";

interface Fake { world: World }

async function fakeNotion(page: Page, fake: Fake) {
  const transport = fake.world.transport();
  await page.route("http://notion.test/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const json = (status: number, body: string) => route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body });
    if (req.headers()["authorization"] !== "Bearer ntn_test_token") return json(401, JSON.stringify({ code: "unauthorized", message: "API token is invalid." }));
    const u = new URL(req.url());
    if (u.pathname === "/v1/users/me") return json(200, JSON.stringify({ object: "user", name: "Based import", bot: { workspace_name: "Elija" } }));
    const r = await transport.send(req.method(), req.url(), {}, req.postData() ?? undefined);
    return json(r.status, Buffer.from(r.body).toString("utf8"));
  });
}

async function ready(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate((base) => { (globalThis as unknown as { __based: { notionBaseURL?: string } }).__based.notionBaseURL = base; }, BASE);
}

async function openNotionImport(page: Page) {
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").getByRole("option", { name: /Import/ }).click();
  await page.getByRole("button", { name: /Connect Notion directly/ }).click();
  return page.getByRole("dialog", { name: "Import from Notion" });
}

const zipFile = (w: World) => ({ name: "Export-elija.zip", mimeType: "application/zip", buffer: Buffer.from(w.zip()) });

test("ZIP und API liefern die verknüpfte Summe an den lokalen Based-Server", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const world = exitWorld(false);
  await fakeNotion(page, { world });
  await page.route("https://example.org/**", route => route.abort());
  const child = fork("test/notion-browser.ts", [baseURL!], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  try {
    const data = await new Promise<{ url: string }>((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Testserver beendet " + code)));
    });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(data.url);
    await page.getByLabel("Token").fill("test-token-0123456789");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20000 });
    await page.keyboard.press("Escape");
    await ready(page);
    const dialog = await openNotionImport(page);
    await dialog.getByLabel("Integration token").fill("ntn_test_token");
    await dialog.getByTestId("hybrid-zip").setInputFiles(zipFile(world));
    await dialog.getByRole("button", { name: "Import with export" }).click();
    await page.getByTestId("notion-preview").getByRole("button", { name: "Start import" }).click({ timeout: 60_000 });
    await expect(page.getByTestId("hybrid-summary")).toContainText("Imported 6 pages, 4 rows, 2 databases.", { timeout: 60000 });
    const report = page.getByTestId("hybrid-report");
    await expect(report).toContainText("Formula imported as values only");
    await expect(report).toContainText("Button actions ignored");
    await expect(report).not.toContainText("ntn_test_token");
    await expect.poll(() => new Promise<string>(resolve => {
      child.once("message", (r: { value: string }) => resolve(r.value));
      child.send({ ds: IDS.TASKS_DS, id: IDS.T1 });
    }), { timeout: 25000 }).toBe("17");
  } finally { child.kill(); }
});
