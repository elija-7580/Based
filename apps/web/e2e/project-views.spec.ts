// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { inWorkspace } from "./persistent-workspace.js";

test("Saved project filters and board moves survive a trip to project details", async ({ page, browserName }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based;
    for (const name of ["Garden", "Client", "Website"]) await client.agents({ op: "createProject", name });
    location.hash = "team-projects";
  });
  const projects = page.getByTestId("projects");
  const rows = projects.getByTestId("project-row");
  const search = projects.getByRole("searchbox");
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true }).click();
  const views = () => projects.getByRole("button", { name: "Views" }).click();
  await expect(rows).toHaveCount(3);
  await projects.getByRole("button", { name: /Layout/ }).click();
  await item("Board");
  await search.fill("Garden");
  await views();
  await item("Properties…");
  await projects.getByRole("checkbox", { name: "People", exact: true }).uncheck();
  await views();
  await item("Save view…");
  await projects.getByLabel("View name").fill("Personal");
  await projects.getByLabel("View name").press("Enter");
  await expect(projects.getByLabel("View name")).toHaveCount(0);
  // Der Fokus kehrt zum Menü zurück, und derselbe Tastendruck öffnet es nicht gleich wieder.
  await expect(projects.getByRole("button", { name: "Views" })).toBeFocused();
  await expect(page.getByRole("menuitem", { name: "Save view…", exact: true })).toBeHidden();
  await rows.getByRole("button", { name: "More for Garden" }).click();
  await item("Move to Paused");
  await expect(projects.getByRole("region", { name: "Paused" })).toContainText("Garden");
  await rows.getByText("Garden", { exact: true }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
  await page.evaluate(() => { location.hash = "team-projects"; });
  await expect(search).toHaveValue("Garden");
  await search.clear();
  await projects.getByRole("button", { name: /Layout/ }).click();
  await item("Table");
  await expect(rows.filter({ hasText: "Garden" })).toContainText("Paused");
  // Playwright WebKit uses an in-memory workspace. Reopen the view in the same workspace there.
  if (browserName === "chromium") await page.reload();
  await views();
  await item("Personal");
  await expect(search).toHaveValue("Garden");
  await expect(projects.locator('[data-portfolio="board"][data-people="hide"]')).toBeVisible();
  await expect(rows).toHaveCount(1);
  if (process.env.BASED_SCREENSHOTS === "1") await projects.screenshot({ path: test.info().outputPath("projects.png") });
});

test("Pinned projects follow status on Home and saved board filters survive a browser restart", async ({ playwright, browserName, baseURL }) => {
  await inWorkspace(playwright[browserName], baseURL!, async page => {
    await page.goto("/#team-projects");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.evaluate(async () => {
      const { client } = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based;
      for (const name of ["Garden", "Client", "Website"]) await client.agents({ op: "createProject", name });
    });
    const projects = page.getByTestId("projects");
    const pin = async (name: string) => {
      await projects.getByRole("button", { name: "More for " + name }).click();
      await page.getByRole("menuitem", { name: "Pin to Home" }).click();
    };
    await pin("Client");
    await pin("Garden");
    await page.goto("/#home");
    const active = page.getByTestId("home-active-projects");
    await expect(active).toContainText("Garden");
    await expect(active).toContainText("Client");
    await page.goto("/#team-projects");
    await projects.getByRole("button", { name: /Layout/ }).click();
    await page.getByRole("menuitem", { name: "Board", exact: true }).click();
    await projects.getByRole("searchbox").fill("Garden");
    await projects.getByRole("button", { name: "Views" }).click();
    await page.getByRole("menuitem", { name: "Save view…" }).click();
    await projects.getByLabel("View name").fill("Garden board");
    await projects.getByLabel("View name").press("Enter");
    await projects.getByRole("button", { name: "More for Garden" }).click();
    await page.getByRole("menuitem", { name: "Move to Paused" }).click();
    await expect(projects.getByRole("region", { name: "Paused" })).toContainText("Garden");
    await projects.getByRole("searchbox").clear();
    await page.goto("/#home");
    await expect(active).toContainText("Client");
    await expect(active).not.toContainText("Garden");
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { settled(): Promise<void> } } }).__based.client.settled());
  }, async page => {
    await page.goto("/#team-projects");
    const projects = page.getByTestId("projects");
    await projects.getByRole("button", { name: "Views" }).click();
    await page.getByRole("menuitem", { name: "Garden board" }).click();
    await expect(projects.getByRole("searchbox")).toHaveValue("Garden");
    await expect(projects.getByRole("region", { name: "Paused" })).toContainText("Garden");
    await expect(projects.getByTestId("project-row")).toHaveCount(1);
  });
});

// #825: sichtbare Angaben und beide Stufen der Reihenfolge gehören zur benannten Ansicht, auch nach einem Neustart.
test("A named view keeps its properties and both sort levels across a browser restart", async ({ playwright, browserName, baseURL }) => {
  const order = [/Atelier/, /Bakery/, /Client/];
  await inWorkspace(playwright[browserName], baseURL!, async page => {
    await page.goto("/#team-projects");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.evaluate(async () => {
      const { client } = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based;
      await client.agents({ op: "createProject", name: "Client" });
      for (const name of ["Atelier", "Bakery"]) {
        const { id } = await client.agents({ op: "createProject", name, goal: "Launch in spring" }) as { id: string };
        await client.agents({ op: "updateProject", id, patch: { priority: "high" } });
        // „Recently changed“ zählt Millisekunden: die beiden Änderungen dürfen nicht in dieselbe fallen.
        await new Promise(done => setTimeout(done, 20));
      }
    });
    const projects = page.getByTestId("projects"), rows = projects.getByTestId("project-row");
    const item = (name: string) => page.getByRole("menuitem", { name, exact: true }).click();
    const views = () => projects.getByRole("button", { name: "Views" }).click();
    const property = (name: string) => projects.getByRole("checkbox", { name, exact: true });
    // Gleiche Priorität: ohne Wahl steht das zuletzt Geänderte oben, mit „Then by Name“ entscheidet der Name.
    await expect(rows).toHaveText([/Bakery/, /Atelier/, /Client/]);
    await projects.getByRole("button", { name: "Sort" }).click();
    await item("Then by Name A–Z");
    await expect(rows).toHaveText(order);
    await expect(projects.getByText("Launch in spring")).toHaveCount(2);
    await views();
    await item("Properties…");
    await expect(property("Goal")).toBeFocused();
    await property("Goal").uncheck();
    await property("Next step").uncheck();
    await expect(projects.getByText("Launch in spring")).toHaveCount(0);
    if (process.env.BASED_SCREENSHOTS === "1") await projects.screenshot({ path: test.info().outputPath("projects-properties.png") });
    await views();
    await item("Save view…");
    await projects.getByLabel("View name").fill("Plan");
    await projects.getByRole("button", { name: "Save view", exact: true }).click();
    await expect(projects.getByLabel("View name")).toHaveCount(0);
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { settled(): Promise<void> } } }).__based.client.settled());
  }, async page => {
    await page.goto("/#team-projects");
    const projects = page.getByTestId("projects"), rows = projects.getByTestId("project-row");
    // Ein neuer Start beginnt mit allen Angaben; erst die Ansicht blendet aus.
    await expect(projects.getByText("Launch in spring")).toHaveCount(2);
    await projects.getByRole("button", { name: "Views" }).click();
    await page.getByRole("menuitem", { name: "Plan", exact: true }).click();
    await expect(rows).toHaveText(order);
    await expect(projects.getByText("Launch in spring")).toHaveCount(0);
    await expect(projects.locator('[data-portfolio="table"][data-next="hide"]')).toBeVisible();
    await projects.getByRole("button", { name: "Views" }).click();
    await page.getByRole("menuitem", { name: "Properties…", exact: true }).click();
    await expect(projects.getByRole("checkbox", { name: "Goal", exact: true })).not.toBeChecked();
    await expect(projects.getByRole("checkbox", { name: "Priority", exact: true })).toBeChecked();
  });
});

// #825: ein eigenes Projekt ohne Repository trägt Priorität und Zieltag, und die Übersicht ordnet danach.
test("A project without a repository gets a priority and a target date, and the overview sorts by them", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based;
    await client.agents({ op: "createProject", name: "Atelier" });
    return (await client.agents({ op: "createProject", name: "Website" }) as { id: string }).id;
  });
  await page.goto(`/#project-${id}`);
  const properties = page.getByTestId("project-detail").getByRole("region", { name: "Properties" });
  const add = async (name: string) => {
    await properties.getByRole("button", { name: "Add property" }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  // „Priority“ öffnet gleich seine Auswahl, „Target date“ gleich sein Feld.
  await add("Priority");
  await page.getByRole("menuitem", { name: "High", exact: true }).click();
  await expect(properties.getByTestId("project-priority")).toContainText("High");
  await add("Target date");
  const day = properties.getByTestId("project-target").getByRole("textbox");
  await expect(day).toBeFocused();
  await day.fill("2999-02-30");
  await day.press("Enter");
  await expect(properties.getByTestId("project-target")).toContainText("Enter a date like 2027-01-31.");
  await day.fill("2999-01-31");
  await day.press("Enter");
  await expect(properties.getByTestId("project-target-text")).toContainText("Jan 31, 2999");
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: test.info().outputPath("project-plan.png") });

  await page.evaluate(() => { location.hash = "team-projects"; });
  const projects = page.getByTestId("projects"), rows = projects.getByTestId("project-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Website");
  await expect(rows.first()).toContainText("High priority");
  await expect(rows.first()).toContainText("Target Jan 31, 2999");
  await projects.getByRole("button", { name: "Sort" }).click();
  await page.getByRole("menuitem", { name: "Name A–Z", exact: true }).click();
  await expect(rows.first()).toContainText("Atelier");
  if (process.env.BASED_SCREENSHOTS === "1") await projects.screenshot({ path: test.info().outputPath("projects-plan.png") });
});
