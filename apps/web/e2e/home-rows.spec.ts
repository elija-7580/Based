// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 26. 12. 2026: Die Projektzeile auf Home wurde beim Darüberfahren ein blauer Balken mit abgeschnittenem Rest,
// und eine geöffnete Frage leerte die ganze Seite.
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

type Agents = { __based: { client: { agents(a: unknown): Promise<{ id: string }> } }; __basedTasks: { useRules(delay: number): void } };

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__based" in globalThis);
}

test("Projektzeile: der Pfeil löst die Zeit ab, ein Klick öffnet das Projekt", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const c = (globalThis as unknown as Agents).__based.client;
    const project = await c.agents({ op: "createProject", name: "Garden party", goal: "Ready by June" });
    await c.agents({ op: "createRun", data: { kind: "subagent", status: "running", agentID: "00000000-0000-4000-8000-0000000a6e17", title: "Ask for the music", instructions: "Ask", projectID: project.id, startedAt: Date.now() / 1000 - 978307200 } });
  });
  const row = page.getByTestId("home-project").filter({ hasText: "Garden party" }).locator(".based-work-row").first();
  const opacity = (part: string) => row.locator(part).evaluate((e) => getComputedStyle(e).opacity);
  const fill = () => row.evaluate((e) => getComputedStyle(e).backgroundColor);
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 820 });
    await page.mouse.move(2, 2);
    await expect.poll(() => opacity(".based-work-actions")).toBe("0");
    const rest = await fill();
    await row.hover();
    await expect.poll(() => opacity(".based-work-actions")).toBe("1");
    expect(await fill(), "die Zeile zeigt, dass man über ihr steht").not.toBe(rest);
    expect(await row.locator(".based-work-actions").evaluate((e) => getComputedStyle(e).backgroundImage)).toBe("none");
    // Unter dem Pfeil steht nichts Lesbares mehr.
    expect(await row.evaluate((e) => {
      const a = e.querySelector(".based-work-actions")!.getBoundingClientRect();
      return [...e.querySelectorAll(".based-work-time, .based-work-status, .based-work-progress, .based-faces")].filter((x) => {
        const b = x.getBoundingClientRect();
        return b.width > 0 && getComputedStyle(x).opacity !== "0" && b.right > a.left + 1 && b.left < a.right && !!x.textContent;
      }).length;
    }), `${width}`).toBe(0);
  }
  await row.locator(".based-work-main").click();
  // Der Name öffnet das Projekt (#705); für die nächste Nachricht wählt man es im Menü der Zeile.
  await expect(page).toHaveURL(/#project-/);
});

test("Eine Frage klappt in „Needs you“ auf; Projekte und Agenda bleiben stehen", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const g = globalThis as unknown as Agents;
    await g.__based.client.agents({ op: "createProject", name: "Garden party" });
    g.__basedTasks.useRules(0);
  });
  const ask = page.locator("#home-ask");
  await ask.fill("Add this to the project: rent a tent");
  await ask.press("Enter");
  await expect(page.getByTestId("home-task-card")).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
  // Die nächste Anfrage steht als „Your request“ da, die offene Frage damit unter „Needs you“.
  await ask.fill("Write a page about lanterns");
  await ask.press("Enter");
  const needs = page.locator(".home-needs");
  await needs.getByRole("button", { name: /^Answer/ }).click();
  const opened = needs.getByTestId("home-preview");
  await expect(opened.getByRole("heading", { name: "Add this to the project: rent a tent" })).toBeVisible();
  await expect(opened.getByText("Which project?", { exact: true })).toHaveCount(1);
  await expect(needs.getByText("Add this to the project: rent a tent")).toHaveCount(1);
  await expect(page.locator(".home-main").getByText("Add this to the project: rent a tent")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeAttached();
  await expect(page.locator(".home-main").getByRole("heading", { name: "Agenda" })).toBeVisible();
  // Genau eine Antwort ist der kräftige Knopf.
  const fills = await opened.locator(".task-actions button").evaluateAll((all) => all.map((b) => getComputedStyle(b).backgroundColor));
  expect(fills.filter((f) => f === fills[0])).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(opened).toHaveCount(0);
  await needs.getByRole("button", { name: /^Answer/ }).click();
  await opened.getByRole("button", { name: "Garden party" }).click();
  await expect(needs).toHaveCount(0);
});
