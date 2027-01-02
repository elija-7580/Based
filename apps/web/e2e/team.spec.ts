// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";

// Bereich „Team“ (Elija 11.12.2026): eigene Agenten anlegen und ändern, Squad mit Leitung und Mitgliedern, Aufgabe an
// einen Agenten und an einen Squad (die Leitung gibt mit delegate_task weiter) – mit Scripted-Engines, ohne Netz.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-team-<zustand>-<theme>-<breite>.png.

const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => void> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);

/** Aktionen einer Zeile blenden beim Überfahren ein (BasedListRow). */
const press = async (b: Locator) => { await b.hover({ force: true }); await b.click(); };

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
    await page.screenshot({ path: `test-results/screens/web-team-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; Zeilen bleiben in ihrer Liste. */
async function fits(page: Page) {
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const bad = await page.getByTestId("team-screen").locator(".group .row, .team-rows .based-row").evaluateAll((rows) => rows.filter((r) => {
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
    await expect(page.getByTestId("team-agents").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("team-no-model")).toBeVisible();
    await expect(page.getByTestId("team-assignment")).toBeVisible();
    await shots(page, "empty", theme, browserName);

    // Agent anlegen: leerer Name wird abgelehnt, dann mit Rolle und Anweisungen
    await page.getByRole("button", { name: "New agent" }).click();
    const agentDialog = page.getByRole("form");
    await agentDialog.getByRole("button", { name: "Create agent" }).click();
    await expect(agentDialog).toContainText("Give the agent a name.");
    await agentDialog.getByLabel("Name").fill("Researcher");
    await agentDialog.getByLabel("Role").fill("finds and checks sources");
    await agentDialog.getByLabel("Instructions").fill("Cite every source.");
    if (theme === "light") await shots(page, "agent-dialog", theme, browserName);
    await agentDialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    const agents = page.getByTestId("team-agents");
    await expect(agents.getByRole("listitem", { name: "Researcher" })).toContainText("finds and checks sources");

    // zweiter Agent mit sehr langem Namen und langer Rolle: kürzt, läuft nicht heraus
    await page.getByRole("button", { name: "New agent" }).click();
    await page.getByRole("form").getByLabel("Name").fill("Writer with a very long name that keeps going and going on");
    await page.getByRole("form").getByLabel("Role").fill("writes the page in my own tone, short sentences, no filler words, and always ends with next steps for me");
    await page.getByRole("form").getByRole("button", { name: "Create agent" }).click();
    await expect(agents.getByRole("listitem")).toHaveCount(3);
    await fits(page);

    // Ändern: Name kürzen
    await agents.getByRole("button", { name: /^Writer/ }).click();
    await page.getByRole("button", { name: /^Edit Writer/ }).click();
    await page.getByRole("form").getByLabel("Name").fill("Writer");
    await page.getByRole("form").getByRole("button", { name: "Save" }).click();
    await expect(agents.getByRole("listitem", { name: "Writer", exact: true })).toBeVisible();
    await expect(page.getByTestId("team-tab-agents")).toHaveText("Agents");
    await shots(page, "agents", theme, browserName);

    // Squad: Leitung Researcher, Mitglied Writer
    await page.getByTestId("team-tab-squads").click();
    await expect(page.getByTestId("team-squads-empty")).toBeVisible();
    await page.getByTestId("team-squads-empty").getByRole("button", { name: /^New squad/ }).click();
    const squadDialog = page.getByTestId("team-squad-editor");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await squadDialog.getByLabel("Name").fill("Launch");
    await squadDialog.getByRole("button", { name: "Add Researcher" }).click();
    await squadDialog.getByRole("button", { name: "More for Researcher" }).click();
    await page.getByRole("menuitem", { name: "Make lead" }).click();
    await expect(squadDialog.getByRole("group", { name: "Researcher, lead" })).toBeVisible();
    await squadDialog.getByRole("button", { name: "Add Writer" }).click();
    await expect(squadDialog.getByTestId("squad-seat")).toHaveCount(2);
    if (theme === "light") await shots(page, "squad-dialog", theme, browserName);
    await squadDialog.getByRole("button", { name: "Create squad" }).click();
    await expect(page.getByTestId("team-squads").getByRole("region", { name: "Launch at work" })).toContainText(/Researcher.*Writer/);
    await expect(page.getByTestId("team-tab-squads")).toHaveText("Squads");

    // Aufgabe an den Squad: die Leitung gibt an Writer weiter, beide Läufe werden fertig
    await hook(page, "useSquadScript", [{ tool: "delegate_task", input: { agent: "Writer", task: "Draft the launch post from the notes." } }, { text: "Writer drafts the post." }], [{ text: "Draft is on the page." }]);
    await page.getByTestId("team-squads").getByRole("button", { name: "Assign a task to Launch" }).click();
    const assign = page.getByTestId("team-assignment");
    await expect(assign.getByTestId("team-assign-to")).toContainText("Launch");
    await assign.getByRole("button", { name: "Assign task" }).click();
    await expect(assign).toContainText("Say what should be done.");
    await assign.getByRole("textbox", { name: /^Task/ }).fill("Write a launch post for Based");
    await assign.getByRole("button", { name: "Assign task" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    const work = page.getByTestId("team-work");
    const lead = work.getByRole("listitem", { name: "Write a launch post for Based" });
    await expect(lead).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await expect(lead).toContainText("Researcher · Launch · Writer drafts the post.");
    const part = work.getByRole("listitem", { name: "Draft the launch post from the notes." });
    await expect(part).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await expect(part).toContainText("Writer · Launch · Draft is on the page.");
    await expect(work.getByRole("listitem")).toHaveCount(2);
    // Squad als Bild: Leitung oben, Writer darunter mit einer Übergabe; ein Klick öffnet seinen Lauf
    const map = page.getByTestId("squad-map");
    await expect(map.getByRole("heading", { name: "Launch" })).toBeVisible();
    const writer = map.getByTestId("squad-member");
    await expect(writer).toHaveCount(1);
    await expect(writer.getByTestId("squad-handoffs")).toHaveText("1 handoff");
    await expect(writer.getByRole("button", { name: /^Writer: / })).toBeVisible();
    await fits(page);
    await shots(page, "squads", theme, browserName);

    // „Open“ führt zum Lauf (blendet beim Überfahren ein, BasedListRow); zurück in den Bereich
    await part.hover();
    await part.getByRole("button", { name: /^Open/ }).click();
    await expect(page).toHaveURL(/#page-/);
    await page.goBack();
    await expect(page.getByTestId("team-screen")).toBeVisible();

    // Agent entfernen: fällt aus dem Squad, seine Aufgaben bleiben
    await agents.or(page.getByTestId("team-squads")).first().waitFor();
    await page.getByTestId("team-tab-agents").click();
    await agents.getByRole("button", { name: /^Writer/ }).click();
    await page.getByRole("button", { name: "Edit Writer" }).click();
    await page.getByRole("form").getByRole("button", { name: "Remove agent" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove agent" }).click();
    await expect(agents.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByTestId("team-work").getByRole("option", { name: "Draft the launch post from the notes." })).toContainText("Removed agent");

    // Neuladen: alles ist noch da (WebKit behält den Workspace nur in einem dauerhaften Profil, siehe home.spec.ts)
    if (browserName !== "webkit") {
      await page.reload();
      await expect(page.getByTestId("team-tab-agents")).toBeVisible({ timeout: 10_000 });
      await expect(agents.getByRole("listitem")).toHaveCount(2);
    }
  });
}

// Routines und Analytics (Elija 11.12.2026): Zeitpläne des Hauptagenten als Liste mit Vorlagen (Morgen-Briefing),
// und was die Agenten in 14 Tagen getan haben. Fotos: web-team-routines-… und web-team-analytics-….
// Die Reiter stehen in der Leiste des Bereichs (shell/areaSidebar.tsx), nicht mehr im Screen.
const tab = (page: Page, name: string) => page.getByTestId(`team-tab-${name.toLowerCase()}`);

for (const theme of ["light", "dark"] as const) {
  test(`Team: Routinen aus Vorlage, pausieren, ändern, entfernen; Analytics (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    await tab(page, "Routines").click();
    const routines = page.getByTestId("team-routines");
    const presets = page.getByTestId("team-routine-presets");
    await expect(presets.getByRole("listitem")).toHaveCount(10);
    await expect(presets.getByRole("button", { name: "Add Review changed files" })).toBeVisible();

    // Vorlage: der Dialog ist ausgefüllt, ein Klick legt an
    await press(presets.getByRole("button", { name: "Add Morning briefing" }));
    const dialog = page.getByRole("form");
    await expect(dialog.getByLabel("Name")).toHaveValue("Morning briefing");
    await expect(dialog.getByLabel("When")).toHaveValue("daily 07:00");
    await expect(dialog.getByLabel("What to do")).toHaveValue(/calendar_events/);
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    const row = routines.getByRole("listitem", { name: "Morning briefing" }).first();
    await expect(row).toContainText("Daily at 07:00");
    await expect(row.locator("[data-tip*='Next run']")).toHaveAttribute("data-tip", /Next run (\w{3} )?07:00/);
    await expect(presets.getByRole("listitem")).toHaveCount(9);

    // Eigene Routine: unlesbare Zeit wird am Feld abgelehnt
    await page.getByRole("button", { name: "New routine" }).click();
    await dialog.getByLabel("Name").fill("Inbox sweep with a very long name that keeps going and going and going on and on");
    await dialog.getByLabel("When").fill("sometimes");
    await dialog.getByLabel("What to do").fill("Sort the new pages into their projects.");
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(dialog).toContainText("Use for example");
    await dialog.getByLabel("When").fill("weekdays 18:00");
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    await expect(routines.getByRole("list", { name: "Your routines" }).getByRole("listitem")).toHaveCount(2);
    await fits(page);
    await shots(page, "routines", theme, browserName);

    // Pausieren und fortsetzen
    await press(row.getByRole("button", { name: "Pause Morning briefing" }));
    await expect(row).toContainText("Daily at 07:00 · off");
    await press(row.getByRole("button", { name: "Resume Morning briefing" }));
    await expect(row).not.toHaveAttribute("data-off");

    // Ändern und entfernen
    await press(row.getByRole("button", { name: "Edit Morning briefing" }));
    await dialog.getByLabel("When").fill("daily 06:30");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText("Daily at 06:30");
    await press(row.getByRole("button", { name: "Edit Morning briefing" }));
    await dialog.getByRole("button", { name: "Remove routine" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove routine" }).click();
    await expect(routines.getByRole("list", { name: "Your routines" }).getByRole("listitem")).toHaveCount(1);
    await expect(presets.getByRole("listitem")).toHaveCount(10);

    // Analytics: leer nur der eine Satz, keine Nullen; dann mit einem erledigten Lauf
    await page.getByTestId("team-more").click();
    await tab(page, "Analytics").click();
    const stats = page.getByTestId("team-analytics");
    await expect(page.getByTestId("team-analytics-empty")).toBeVisible();
    await expect(stats.locator(".team-tile")).toHaveCount(0);
    await expect(page.getByTestId("team-chart")).toHaveCount(0);
    await hook(page, "useAgentScript", [{ text: "Found three sources." }], 100);
    await tab(page, "Agents").click();
    await page.getByTestId("team-agents").getByRole("button", { name: /^Main agent/ }).click();
    await page.locator(".area-topbar").getByRole("button", { name: /^Assign task/ }).click();
    await page.getByTestId("team-assignment").getByRole("textbox", { name: /^Task/ }).fill("Find sources for the launch post");
    await page.getByTestId("team-assignment").getByRole("button", { name: /^Assign task/ }).click();
    await expect(page.getByTestId("team-work").getByRole("option").first()).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await tab(page, "Analytics").click();
    await expect(page.getByTestId("team-analytics-empty")).toHaveCount(0);
    await expect(stats.locator(".team-tile").first()).toContainText("1");
    await expect(page.getByTestId("team-chart").locator(".team-chart-day")).toHaveCount(14);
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
    // Aktivität als Kalender (26 Wochen), der Lauf von heute ist die dunkelste Zelle; Rangliste mit Balken
    await expect(page.getByTestId("team-heat").locator(".team-heat-week")).toHaveCount(26);
    await expect(page.getByTestId("team-heat").locator('.team-heat-cell[data-level="4"]')).toHaveCount(1);
    await expect(page.getByTestId("team-by-agent").locator(".team-rank-bar")).toHaveCount(1);
    // Tasten: M wechselt die Größe, T den Zeitraum (ab 31 Tagen Wochenbalken)
    await page.keyboard.press("m");
    await expect(page.getByTestId("team-chart")).toHaveAttribute("aria-label", /^Run time per day, last 14 days/);
    await page.keyboard.press("t");
    await expect(page.getByTestId("team-chart").locator(".team-chart-day")).toHaveCount(30);
    await page.keyboard.press("t");
    await expect(page.getByTestId("team-chart")).toHaveAttribute("aria-label", /^Run time per week, last 90 days/);
    await expect(page.getByTestId("team-chart").locator(".team-chart-day")).toHaveCount(13);
    await page.getByTestId("team-period").getByRole("radio", { name: "14 days" }).click();
    await page.getByTestId("team-metric").getByRole("radio", { name: "Runs" }).click();
    await expect(page.getByTestId("team-chart").locator(".team-chart-day")).toHaveCount(14);
    await shots(page, "analytics", theme, browserName);
  });
}

// Agenten sichtbar bei der Arbeit (Elija 11.12.2026, „visuelles Arbeiten“): Präsenzpunkt an der Kachel, „N working“ im
// Kopf, was gerade läuft in der Zeile, Taste W öffnet den Lauf, sieben Tage als Balken. Fotos: web-team-working-….
for (const theme of ["light", "dark"] as const) {
  test(`Team: Agent bei der Arbeit sichtbar, Watch, 7-Tage-Balken (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    const agents = page.getByTestId("team-agents");
    const main = agents.getByRole("listitem", { name: "Main agent" });
    await expect(main).toHaveAttribute("data-presence", "idle");
    await expect(page.getByTestId("team-working")).toHaveCount(0);
    await main.getByRole("button").click();
    const bar = page.getByTestId("team-agent-bar");
    await expect(bar.getByTestId("team-spark")).toHaveCount(0);

    await hook(page, "useAgentScript", [{ text: "Found three sources." }], 1500);
    await page.locator(".area-topbar").getByRole("button", { name: /^Assign task/ }).click();
    await page.getByTestId("team-assignment").getByRole("textbox", { name: /^Task/ }).fill("Find sources for the launch post with a very long title that keeps going and going on");
    await page.getByTestId("team-assignment").getByRole("button", { name: /^Assign task/ }).click();
    await expect(main).toHaveAttribute("data-presence", "working", { timeout: 10_000 });
    await expect(main.getByTestId("team-agent-now")).toContainText(/^Working · <1 min · Find sources/);
    await expect(page.getByTestId("team-working")).toHaveText("1 working");
    await expect(page.getByTestId("team-work").getByRole("region", { name: "Working", exact: true }).getByRole("option")).toContainText("Find sources");
    await fits(page);
    await shots(page, "working", theme, browserName);

    // W öffnet den laufenden Lauf des gewählten Agenten
    await page.keyboard.press("w");
    // ein laufender Lauf öffnet sich mit dem Protokoll, in dem man zusieht; fertige Läufe öffnen ihre Seite
    await expect(page).toHaveURL(/#agentlog-/);
    await page.goBack();

    // fertig: ruht wieder, der Lauf steht im Balken von heute
    await expect(main).toHaveAttribute("data-presence", "idle", { timeout: 40_000 });
    await expect(bar.getByRole("button", { name: /^Open what/ })).toHaveCount(0);
    await expect(bar.getByTestId("team-spark")).toHaveAttribute("aria-label", "Last 7 days: 1 run");
    await expect(bar.getByTestId("team-spark").locator(".team-spark-ok")).toHaveCount(1);
  });
}

test("Team: ⌘K gibt einem Agenten eine Aufgabe", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await page.goto("/#home");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill("main agent");
  const cmd = page.getByTestId("qf-command").filter({ hasText: "Assign a task to Main agent" });
  await expect(cmd).toBeVisible();
  await cmd.click();
  await expect(page).toHaveURL(/#team/);
  await expect(page.getByTestId("team-assign-to")).toContainText("Main agent");
  await expect(page.getByRole("textbox", { name: /^Task/ })).toBeFocused();
});

test("Team: Agent mit festen Skills und Verbindungen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await page.getByRole("button", { name: "New agent" }).click();
  const dialog = page.getByTestId("team-agent-form");
  // Ohne Skills und Verbindungen steht kein leerer Abschnitt da
  await expect(dialog.getByRole("textbox", { name: /^Instructions/ })).toBeVisible();
  await expect(dialog).not.toContainText(/No skills yet|None shared/);
  await dialog.getByRole("textbox", { name: /^Name/ }).fill("Writer");
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByTestId("team-agents").getByRole("listitem", { name: "Writer" })).toBeVisible();
});

test("Team: Runtimes zeigt, wo Agenten laufen können", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await page.keyboard.press("9");
  await expect(page.getByTestId("team-tab-runtimes")).toHaveAttribute("aria-current", /page|true/);
  const list = page.getByTestId("team-runtimes");
  await expect(list.or(page.getByTestId("team-runtimes-empty"))).toBeVisible();
  if (await list.count()) await expect(list.getByRole("listitem", { name: "Claude plan" })).toContainText("Your server");
  await expect(page.getByTestId("team-keys")).toContainText("switch tab");
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-team-runtimes-light-1280.png" });
});

test("Team: Auch bei großem Textfeld bleiben beide Squad-Aktionen im Seitenfluss erreichbar", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page);
  // Im schmalen Fenster fehlt die Spalte des Bereichs: die Reiter stehen über dem Inhalt.
  await page.getByTestId("team-tabs").getByRole("tab", { name: "Squads" }).click();
  await page.getByTestId("team-squads-empty").getByRole("button", { name: /^New squad/ }).click();
  const section = page.getByTestId("team-squad-editor");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const area = section.getByRole("textbox", { name: /How this squad works/ });
  await area.evaluate((el) => { (el as HTMLElement).style.height = "900px"; });
  for (const name of ["Cancel", "Create squad"]) {
    const button = section.getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport({ ratio: 1 });
  }
});

// 25.12.2026: Ein gelöschter Agent gibt seine Routinen nicht still an den Hauptagenten (der darf oft mehr) weiter.
for (const theme of ["light", "dark"] as const) {
  test(`Team: Agent entfernen pausiert seine Routinen, bis jemand neu wählt (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    const dialog = page.getByRole("form");
    await page.getByRole("button", { name: "New agent" }).first().click();
    await dialog.getByLabel("Name").fill("Writer");
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(dialog).toHaveCount(0);
    await tab(page, "Routines").click();
    await press(page.getByTestId("team-routine-presets").getByRole("button", { name: "Add Morning briefing" }));
    await page.getByTestId("routine-agent").click();
    await page.getByRole("menuitem", { name: "Writer" }).click();
    await dialog.getByRole("button", { name: "Create routine" }).click();
    const row = page.getByTestId("team-routines").getByRole("listitem", { name: "Morning briefing" }).first();
    await expect(row).toContainText("Writer");

    await tab(page, "Agents").click();
    await page.getByTestId("team-agents").getByRole("button", { name: /^Writer/ }).click();
    await page.getByRole("button", { name: "Edit Writer" }).click();
    await dialog.getByRole("button", { name: "Remove agent" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Its routines are paused until you choose who runs them.");
    await shots(page, "agent-remove", theme, browserName);
    await confirm.getByRole("button", { name: "Remove agent" }).click();
    await expect(confirm).toHaveCount(0);

    await tab(page, "Routines").click();
    await expect(row).toHaveAttribute("data-off", "");
    await expect(row).toContainText("Removed agent");
    await press(row.getByRole("button", { name: "Resume Morning briefing" }));
    await expect(page.getByTestId("routine-error")).toContainText("choose who runs it");
    await fits(page);
    await shots(page, "routine-agent-removed", theme, browserName);

    // Auch ohne weiteren eigenen Agenten steht „Run by“ im Dialog.
    await press(row.getByRole("button", { name: "Edit Morning briefing" }));
    await expect(page.getByTestId("routine-agent")).toContainText("Removed agent");
    await page.getByTestId("routine-agent").click();
    await page.getByRole("menuitem", { name: "Main agent" }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await press(row.getByRole("button", { name: "Resume Morning briefing" }));
    await expect(row).not.toHaveAttribute("data-off");
    await expect(page.getByTestId("routine-error")).toHaveCount(0);
  });
}
