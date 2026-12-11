// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Bereich „Team“ (Elija 11.12.2026): eigene Agenten anlegen und ändern, Squad mit Leitung und Mitgliedern, Aufgabe an
// einen Agenten und an einen Squad (die Leitung gibt mit delegate_task weiter) – mit Scripted-Engines, ohne Netz.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-team-<zustand>-<theme>-<breite>.png.

const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => void> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);

async function open(page: Page) {
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `../../docs/design/screens/web-team-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; Zeilen bleiben in ihrer Liste. */
async function fits(page: Page) {
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const bad = await page.getByTestId("team-screen").locator(".group .row").evaluateAll((rows) => rows.filter((r) => {
      const box = r.getBoundingClientRect(), list = r.parentElement!.getBoundingClientRect();
      return box.right > list.right + 1 || [...r.querySelectorAll("button")].some((b) => b.getBoundingClientRect().right > box.right + 1);
    }).length);
    expect(bad).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Team: Agenten, Squad, Aufgaben zuweisen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);

    // frischer Workspace: nur der Hauptagent, kein Modell → Hinweis; die Seitenleiste führt hierher
    await page.goto("/#home");
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Agents", exact: true }).click();
    await expect(page.getByTestId("team-screen")).toBeVisible();
    await expect(page.getByTestId("team-count")).toHaveText("1 agent · 0 squads");
    await expect(page.getByTestId("team-agents").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("team-no-model")).toBeVisible();
    await expect(page.getByTestId("team-work-empty")).toBeVisible();
    await shots(page, "empty", theme, browserName);

    // Agent anlegen: leerer Name wird abgelehnt, dann mit Rolle und Anweisungen
    await page.getByRole("button", { name: "New agent" }).click();
    const agentDialog = page.getByRole("dialog");
    await agentDialog.getByRole("button", { name: "Create agent" }).click();
    await expect(agentDialog).toContainText("Give the agent a name.");
    await agentDialog.getByLabel("Name").fill("Researcher");
    await agentDialog.getByLabel("Role").fill("finds and checks sources");
    await agentDialog.getByLabel("Instructions").fill("Cite every source.");
    if (theme === "light") await shots(page, "agent-dialog", theme, browserName);
    await agentDialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const agents = page.getByTestId("team-agents");
    await expect(agents.getByRole("listitem", { name: "Researcher" })).toContainText("finds and checks sources");

    // zweiter Agent mit sehr langem Namen und langer Rolle: kürzt, läuft nicht heraus
    await page.getByRole("button", { name: "New agent" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("Writer with a very long name that keeps going and going on");
    await page.getByRole("dialog").getByLabel("Role").fill("writes the page in my own tone, short sentences, no filler words, and always ends with next steps for me");
    await page.getByRole("dialog").getByRole("button", { name: "Create agent" }).click();
    await expect(agents.getByRole("listitem")).toHaveCount(3);
    await fits(page);

    // Ändern: Name kürzen
    await agents.getByRole("button", { name: /^Edit Writer/ }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("Writer");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(agents.getByRole("listitem", { name: "Writer", exact: true })).toBeVisible();
    await expect(page.getByTestId("team-count")).toHaveText("3 agents · 0 squads");
    await shots(page, "agents", theme, browserName);

    // Squad: Leitung Researcher, Mitglied Writer
    await page.getByRole("radio", { name: "Squads" }).or(page.getByRole("tab", { name: "Squads" })).or(page.getByRole("button", { name: "Squads", exact: true })).first().click();
    await expect(page.getByTestId("team-squads-empty")).toBeVisible();
    await page.getByRole("button", { name: "New squad" }).click();
    const squadDialog = page.getByRole("dialog");
    await squadDialog.getByLabel("Name").fill("Launch");
    await squadDialog.getByTestId("team-squad-lead").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Researcher" }).click();
    await squadDialog.getByTestId("team-squad-members").getByLabel("Writer").check();
    await expect(squadDialog.getByTestId("team-squad-members").getByLabel("Researcher")).toHaveCount(0);
    if (theme === "light") await shots(page, "squad-dialog", theme, browserName);
    await squadDialog.getByRole("button", { name: "Create squad" }).click();
    await expect(page.getByTestId("team-squads").getByRole("listitem", { name: "Launch" })).toContainText("Lead: Researcher · Writer");
    await expect(page.getByTestId("team-count")).toHaveText("3 agents · 1 squad");

    // Aufgabe an den Squad: die Leitung gibt an Writer weiter, beide Läufe werden fertig
    await hook(page, "useSquadScript", [{ tool: "delegate_task", input: { agent: "Writer", task: "Draft the launch post from the notes." } }, { text: "Writer drafts the post." }], [{ text: "Draft is on the page." }]);
    await page.getByTestId("team-squads").getByRole("button", { name: "Assign a task to Launch" }).click();
    const assign = page.getByRole("dialog");
    await assign.getByRole("button", { name: "Assign task" }).click();
    await expect(assign).toContainText("Say what should be done.");
    await assign.getByLabel("Task").fill("Write a launch post for Based");
    await assign.getByRole("button", { name: "Assign task" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const work = page.getByTestId("team-work");
    const lead = work.getByRole("listitem", { name: "Write a launch post for Based" });
    await expect(lead).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await expect(lead).toContainText("Researcher · Launch · Done · Writer drafts the post.");
    const part = work.getByRole("listitem", { name: "Draft the launch post from the notes." });
    await expect(part).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await expect(part).toContainText("Writer · Launch · Done · Draft is on the page.");
    await expect(work.getByRole("listitem")).toHaveCount(2);
    await fits(page);
    await shots(page, "squads", theme, browserName);

    // „Open“ führt zum Lauf; zurück in den Bereich
    await part.getByRole("button", { name: /^Open/ }).click();
    await expect(page).toHaveURL(/#agent-/);
    await page.goBack();
    await expect(page.getByTestId("team-screen")).toBeVisible();

    // Agent entfernen: fällt aus dem Squad, seine Aufgaben bleiben
    await agents.or(page.getByTestId("team-squads")).first().waitFor();
    await page.getByTestId("team-screen").getByRole("radio", { name: "Agents" }).or(page.getByTestId("team-screen").getByRole("tab", { name: "Agents" })).or(page.getByTestId("team-screen").getByRole("button", { name: "Agents", exact: true })).first().click();
    await agents.getByRole("button", { name: "Edit Writer" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove agent" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove agent" }).click();
    await expect(agents.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByTestId("team-work").getByRole("listitem", { name: "Draft the launch post from the notes." })).toContainText("Removed agent");

    // Neuladen: alles ist noch da (WebKit behält den Workspace nur in einem dauerhaften Profil, siehe home.spec.ts)
    if (browserName !== "webkit") {
      await page.reload();
      await expect(page.getByTestId("team-count")).toHaveText("2 agents · 1 squad", { timeout: 10_000 });
    }
  });
}

// Routines und Analytics (Elija 11.12.2026): Zeitpläne des Hauptagenten als Liste mit Vorlagen (Morgen-Briefing),
// und was die Agenten in 14 Tagen getan haben. Fotos: web-team-routines-… und web-team-analytics-….
const tab = (page: Page, name: string) => {
  const screen = page.getByTestId("team-screen"); // „Agents“ heißt auch der Knopf in der Icon-Leiste
  return screen.getByRole("radio", { name }).or(screen.getByRole("tab", { name })).or(screen.getByRole("button", { name, exact: true })).first();
};

for (const theme of ["light", "dark"] as const) {
  test(`Team: Routinen aus Vorlage, pausieren, ändern, entfernen; Analytics (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    await tab(page, "Routines").click();
    const routines = page.getByTestId("team-routines");
    const presets = page.getByTestId("team-routine-presets");
    await expect(presets.getByRole("listitem")).toHaveCount(3);

    // Vorlage: der Dialog ist ausgefüllt, ein Klick legt an
    await presets.getByRole("button", { name: "Add Morning briefing" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Name")).toHaveValue("Morning briefing");
    await expect(dialog.getByLabel("When")).toHaveValue("daily 07:00");
    await expect(dialog.getByLabel("What to do")).toHaveValue(/calendar_events/);
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const row = routines.getByRole("listitem", { name: "Morning briefing" }).first();
    await expect(row).toContainText(/daily 07:00 · next (\w{3} )?07:00/);
    await expect(presets.getByRole("listitem")).toHaveCount(2);

    // Eigene Routine: unlesbare Zeit wird am Feld abgelehnt
    await page.getByRole("button", { name: "New routine" }).click();
    await dialog.getByLabel("Name").fill("Inbox sweep with a very long name that keeps going and going and going on and on");
    await dialog.getByLabel("When").fill("sometimes");
    await dialog.getByLabel("What to do").fill("Sort the new pages into their projects.");
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(dialog).toContainText("Use for example");
    await dialog.getByLabel("When").fill("weekdays 18:00");
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(routines.getByRole("list", { name: "Your routines" }).getByRole("listitem")).toHaveCount(2);
    await fits(page);
    await shots(page, "routines", theme, browserName);

    // Pausieren und fortsetzen
    await row.getByRole("button", { name: "Pause Morning briefing" }).click();
    await expect(row).toContainText("daily 07:00 · off");
    await row.getByRole("button", { name: "Resume Morning briefing" }).click();
    await expect(row).toContainText(/next (\w{3} )?07:00/);

    // Ändern und entfernen
    await row.getByRole("button", { name: "Edit Morning briefing" }).click();
    await dialog.getByLabel("When").fill("daily 06:30");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText(/daily 06:30 · next (\w{3} )?06:30/);
    await row.getByRole("button", { name: "Edit Morning briefing" }).click();
    await dialog.getByRole("button", { name: "Remove routine" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove routine" }).click();
    await expect(routines.getByRole("list", { name: "Your routines" }).getByRole("listitem")).toHaveCount(1);
    await expect(presets.getByRole("listitem")).toHaveCount(3);

    // Analytics: leer, dann mit einem erledigten Lauf
    await tab(page, "Analytics").click();
    const stats = page.getByTestId("team-analytics");
    await expect(page.getByTestId("team-analytics-empty")).toBeVisible();
    await expect(stats.locator(".team-tile")).toHaveCount(6);
    await expect(page.getByTestId("team-chart").locator(".team-chart-day")).toHaveCount(14);
    await hook(page, "useAgentScript", [{ text: "Found three sources." }], 100);
    await tab(page, "Agents").click();
    await page.getByTestId("team-agents").getByRole("button", { name: "Assign a task to Main agent" }).click();
    await page.getByRole("dialog").getByLabel("Task").fill("Find sources for the launch post");
    await page.getByRole("dialog").getByRole("button", { name: "Assign task" }).click();
    await expect(page.getByTestId("team-work").getByRole("listitem").first()).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await tab(page, "Analytics").click();
    await expect(page.getByTestId("team-analytics-empty")).toHaveCount(0);
    await expect(stats.locator(".team-tile").first()).toContainText("1");
    await expect(page.getByTestId("team-by-agent").getByRole("row", { name: /Main agent/ })).toBeVisible();
    await expect(page.getByTestId("team-chart")).toHaveAttribute("aria-label", /1$/);
    // Tabellen und Kacheln bleiben in der Spalte
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const col = (await page.getByTestId("team-screen").locator(".column").boundingBox())!;
      for (const part of [stats.locator(".team-tiles"), page.getByTestId("team-chart"), page.getByTestId("team-by-agent")]) {
        const b = (await part.boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(col.x + col.width + 1);
      }
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    await shots(page, "analytics", theme, browserName);
  });
}
