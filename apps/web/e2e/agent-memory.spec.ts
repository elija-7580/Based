// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { test as stored } from "./replay/fixture.js"; // WebKit braucht für OPFS ein dauerhaftes Profil (BSD-416).
import { reviewShots } from "./reviewShots.js";

// Etappe 7 (Plan „Based benutzbar machen“): Gedächtnis je Agent. Was ein Agent in seinem Lauf mit `remember` ablegt,
// trägt „Saved by:“; Agents → Memory zeigt es je Agent mit Quelle, „Open“ und „Forget“. `remember` gibt es nur in
// Läufen auf dem Server und über MCP (Entscheidung 2); hier steht die Memory deshalb gleich in der Form, die es schreibt.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-agent-memory-<theme>-<breite>.png.

type Client = { command: (c: unknown) => Promise<string>; request: (m: unknown) => Promise<string> };
const MAIN = "00000000-0000-4000-8000-0000000a6e17";

async function remember(page: Page, title: string, kind: string, body: string) {
  await page.evaluate(([t, k, b]) => (globalThis as unknown as { __based: { client: Client } }).__based.client.request({ type: "brain", action: { op: "saveMemory", title: t, kind: k, body: b } }), [title, kind, body] as const);
}
const by = `Saved by: [Main agent](based://agent/${MAIN})`;

for (const theme of ["light", "dark"] as const) {
  test(`Agents → Memory: was jeder Agent sich gemerkt hat (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.getByTestId("team-screen")).toBeVisible();

    await page.getByTestId("team-tab-memory").click();
    await expect(page.getByTestId("team-memory-empty")).toBeVisible();
    await expect(page.getByLabel("Search memories")).toHaveCount(0);
    const matching = page.getByRole("group", { name: "Local memory matching" });
    await expect(matching).toContainText("Uses an index on this device.");
    await matching.getByRole("button", { name: "Allow this session" }).click();
    await expect(matching).toContainText("Revoke deletes the index.");
    await matching.getByRole("button", { name: "Revoke" }).click();
    await expect(matching).not.toContainText("Revoke deletes the index.");

    const source = await page.evaluate(() => (globalThis as unknown as { __based: { client: Client } }).__based.client.command({ op: "createPage", title: "Call with Elena" }));
    await remember(page, "Elena prefers calls in the morning.", "People", `Source: [Call with Elena](based://page/${source})\n\n${by}`);
    await remember(page, "Quarterly report is due on the 5th.", "Work", by);
    await remember(page, "The office closes at six on Fridays.", "Notes", "Saved in Settings."); // selbst gemerkt: nicht hier

    // neu laden holt den Stand (der Reiter lädt bei Änderungen an den Agenten und beim Öffnen)
    await page.getByTestId("team-tab-agents").click();
    await page.getByTestId("team-agents").getByRole("button", { name: /^Main agent/ }).click();
    await page.getByRole("button", { name: "What Main agent remembers" }).click();
    const rows = page.getByTestId("team-memory-row");
    await expect(rows).toHaveCount(2);
    await expect(page.getByTestId("team-memory-group")).toContainText("Main agent");
    await expect(rows.filter({ hasText: "Elena prefers" })).toContainText("from Call with Elena");
    await expect(page.getByTestId("team-screen")).not.toContainText("The office closes");

    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(300);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-agent-memory-${theme}-${size.width}.png` });
      }
      await page.setViewportSize({ width: 1280, height: 820 });
    }

    // Forget legt sie in den Papierkorb
    await page.getByRole("button", { name: "Forget Quarterly report is due on the 5th." }).click();
    await expect(rows).toHaveCount(1);
    // Open öffnet die Memory als Seite
    await page.getByRole("button", { name: "Open memory Elena prefers calls in the morning." }).click();
    await expect(page.getByRole("heading", { name: "Elena prefers calls in the morning." }).first()).toBeVisible();
  });
}

for (const theme of ["light", "dark"]) test(`Memory edit, favorite and restore (${theme})`, async ({ page }) => {
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await remember(page, "Vienna", "Notes", "Übung@📌\n\n" + by);
  await page.getByTestId("team-tab-memory").click();
  await page.getByLabel("Search memories").fill("übung@");
  const row = page.getByTestId("team-memory-row");
  await row.getByText("Edit", { exact: true }).click();
  await page.getByLabel("Memory title").fill("Vienna office");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("Vienna office");
  await row.getByText("Pin", { exact: true }).click();
  await expect(row).toContainText("Unpin");
  await reviewShots(page, "agent-memory", theme);
  await row.getByText("Forget", { exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByTestId("team-screen").getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("Vienna office");
});

stored("Correct a decision in Memory and check the next conversation after reload, undo and forget", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
  await remember(page, "Delivery window", "Decision", "We deliver on Friday.");
  await page.getByTestId("team-tab-memory").click();
  const memory = page.getByTestId("team-memory-row").filter({ hasText: /Delivery window|Edit memory/ });
  const context = () => page.evaluate(() => (globalThis as unknown as { __based: { client: Client } }).__based.client.request({
    type: "brain", action: { op: "chatContext", query: "When do we deliver?" },
  }));
  const edit = async () => {
    await memory.getByRole("button", { name: "Edit", exact: true }).click();
    await memory.getByLabel("Memory text").fill("We deliver on Monday.");
    await memory.getByRole("button", { name: "Save", exact: true }).click();
    await expect(memory).toContainText("We deliver on Monday.");
    await expect.poll(context).toContain("We deliver on Monday.");
    expect(await context()).not.toContain("Friday");
  };
  await expect(memory.locator('[data-tip^="This workspace · Saved by you"]')).toHaveCount(1);
  await edit();
  const undo = page.getByTestId("team-screen").getByRole("button", { name: "Undo" });
  await undo.click();
  await expect(memory).toContainText("We deliver on Friday.");
  await expect.poll(context).toContain("Friday");
  await edit();
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
  await expect(memory).toContainText("We deliver on Monday.");
  expect(await context()).toContain("Monday");
  await memory.getByRole("button", { name: "Forget Delivery window" }).click();
  await expect(memory).toHaveCount(0);
  expect(await context()).not.toContain("Monday");
  await undo.click();
  await expect(memory).toContainText("We deliver on Monday.");
  expect(await context()).toContain("Monday");
});
