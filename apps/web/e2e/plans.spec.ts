// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Agents → Plans (Agenten-Graph, 11.12.2026): ein Plan als Graph – Wellen als Spalten, Schritte als Kacheln, Pfeile
// für Abhängigkeiten; Start, blockierter Schritt nach einem Fehler, Retry, alles per Tastatur mit sichtbaren
// Tastenkappen. Ohne Netz: Pläne über den Store-Client, Läufe mit Scripted-Engine.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-team-plans-<zustand>-<theme>-<breite>.png.

const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => void> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const agents = <T,>(page: Page, action: Record<string, unknown>) =>
  page.evaluate((a) => (globalThis as unknown as { __based: { client: { agents: (x: unknown) => Promise<unknown> } } }).__based.client.agents(a), action) as Promise<T>;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/screens/web-team-plans-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

/** Nichts läuft waagrecht über die Seite; der Graph rollt in seiner Fläche. */
async function fits(page: Page) {
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const col = (await page.getByTestId("team-screen").locator(".column").boundingBox())!;
    for (const part of [page.getByTestId("team-plan-list"), page.locator(".plan-graph-scroll"), page.locator(".plan-head")]) {
      const b = (await part.boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(col.x + col.width + 1);
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Plans: Graph mit Wellen, Start, blockiert, Retry, Tasten (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.getByTestId("team-screen")).toBeVisible();
    await page.waitForFunction(() => "__basedTasks" in globalThis && "__based" in globalThis);

    // Taste 7 öffnet den Reiter; leer erklärt er, woher Pläne kommen
    await page.locator("body").press("7");
    await expect(page.getByTestId("team-tab-plans")).toHaveAttribute("aria-current", /.+/);
    await expect(page.getByTestId("team-plans-empty")).toContainText("A plan splits a goal into steps");
    await expect(page.getByTestId("team-keys")).toContainText("switch tab");
    await shots(page, "empty", theme, browserName);

    // zwei Pläne: einer mit vier Schritten in drei Wellen, ein kleiner Entwurf
    const researcher = await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Researcher", role: "finds sources" } });
    await agents(page, { op: "createPlan", input: { name: "Small idea", nodes: [{ id: "x", title: "Think it through" }] } });
    const plan = await agents<{ id: string }>(page, { op: "createPlan", input: {
      name: "Launch post", goal: "Publish the launch post on Friday", budgetEUR: 5,
      nodes: [
        { id: "a", title: "Find sources", role: "researcher", agentID: researcher.id },
        { id: "b", title: "Outline the post" },
        { id: "c", title: "Write the draft", dependsOn: ["a", "b"] },
        { id: "d", title: "Review the draft", role: "reviewer", dependsOn: ["c"] },
      ] } });

    const list = page.getByTestId("team-plan-list");
    await expect(list.getByRole("option")).toHaveCount(2);
    // Neueste oben; die Auswahl bleibt beim zuerst gewählten Plan, auch wenn ein neuer darüber erscheint. j/k wechseln
    await list.focus();
    await expect(list.getByRole("option").first()).toContainText("Launch post");
    await expect(list.getByRole("option", { selected: true })).toContainText("Small idea");
    await page.keyboard.press("k");
    await expect(list.getByRole("option", { selected: true })).toContainText("Launch post");
    await page.keyboard.press("j");
    await expect(list.getByRole("option", { selected: true })).toContainText("Small idea");
    await page.keyboard.press("k");
    await expect(list.getByRole("option", { selected: true })).toContainText("Launch post");

    const graph = page.getByTestId("team-plan-graph");
    await expect(page.getByTestId("team-plan-wave")).toHaveCount(3);
    await expect(page.getByTestId("team-plan-wave").first()).toContainText("Wave 1");
    await expect(graph.locator(".plan-tile")).toHaveCount(4);
    // Rolle gleich dem Namen des Agenten steht nur einmal
    await expect(graph.locator('.plan-tile[data-tile="a"] .plan-tile-who')).toHaveText("Researcher");
    await expect(graph.locator('.plan-tile[data-tile="d"]')).toContainText("Reviewer");
    // Im Entwurf ist jeder Schritt offen: sichtbar steht es nur im Stand des Plans, die Kachel nennt es beim Vorlesen
    await expect(graph.locator(".plan-tile").first()).not.toContainText("Not started");
    await expect(graph.locator(".plan-tile").first()).toHaveAccessibleName(/Not started/);
    await expect(page.getByTestId("team-plan-edges").locator(".plan-edge")).toHaveCount(3);
    await expect(page.getByTestId("team-plan-status")).toContainText("Draft · 0 of 4 done · €0.00 of €5.00");
    // Pfeile beginnen am rechten Rand des Vorgängers und enden am linken Rand des Schritts
    // Endpunkte aus der Geometrie des Pfads (getPointAtLength + Bildschirm-Matrix), nicht aus boundingBox(): WebKit
    // rechnet in die Box eines SVG-Pfads Strich und Rundung ein, Chromium nicht.
    const ends = await page.locator('[data-edge="a>c"] path').first().evaluate((el) => {
      const p = el as SVGPathElement, m = p.getScreenCTM()!, len = p.getTotalLength();
      const at = (l: number) => { const q = p.getPointAtLength(l); return { x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f }; };
      return { start: at(0), end: at(len) };
    });
    const a = await graph.locator('.plan-tile[data-tile="a"]').boundingBox();
    const c = await graph.locator('.plan-tile[data-tile="c"]').boundingBox();
    expect(Math.abs(ends.start.x - (a!.x + a!.width))).toBeLessThan(2);
    expect(Math.abs(ends.end.x - c!.x)).toBeLessThan(2);
    expect(Math.abs(ends.end.y - (c!.y + c!.height / 2))).toBeLessThan(2);

    // Tastenkappen: Start trägt ⌘↵/Ctrl+Enter, die Leiste nennt die Tasten des Graphen
    const startButton = page.getByRole("button", { name: /^Start( |$)/ });
    await expect(startButton.locator(".based-button-keys")).toBeAttached();
    await expect(page.getByTestId("team-keys")).toContainText("start");
    await expect(page.getByTestId("team-keys")).toContainText("new plan");
    await expect(page.getByTestId("team-keys").locator(".keycaps")).toHaveCount(6);
    await shots(page, "draft", theme, browserName);
    await fits(page);

    // Start per Tastatur: Welle 1 arbeitet (Skript mit langer Pause), Welle 2 und 3 warten auf ihre Vorgänger
    await hook(page, "useAgentScript", [{ text: "Done." }], 120_000);
    await list.focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("team-plan-status")).toContainText("Running · 0 of 4 done");
    await expect(startButton).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancel plan" }).locator(".based-button-keys")).toBeAttached();
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toHaveAttribute("data-tone", "waiting");
    await expect(graph.locator('.plan-tile[data-tile="a"]')).toHaveAttribute("data-tone", "running");
    await shots(page, "running", theme, browserName);

    // Schritt a ist fertig, b schlägt fehl: c ist blockiert, der Pfeil von b rot, Retry mit ⇧R erscheint
    const snap = await agents<{ plans: { id: string; data: { nodes: { id: string; runID: string }[] } }[] }>(page, { op: "snapshot" });
    const runOf = (n: string) => snap.plans.find((p) => p.id === plan.id)!.data.nodes.find((x) => x.id === n)!.runID;
    // die laufenden Skripte anhalten (der Runner setzt sie auf „Stopped“), dann den Stand von Hand setzen
    await page.evaluate((ids) => { for (const id of ids) (globalThis as unknown as { __basedTasks: { runtime: { agents: { cancel: (x: string) => void } } } }).__basedTasks.runtime.agents.cancel(id); }, [runOf("a"), runOf("b")]);
    await expect(graph.locator('.plan-tile[data-tile="a"]')).toHaveAttribute("data-tone", "cancelled");
    // b teilt sich das Budget des Plans mit a und startet manchmal erst, wenn a steht: so lange anhalten, bis auch b steht
    await expect.poll(async () => {
      await page.evaluate((id) => (globalThis as unknown as { __basedTasks: { runtime: { agents: { cancel: (x: string) => void } } } }).__basedTasks.runtime.agents.cancel(id), runOf("b"));
      return graph.locator('.plan-tile[data-tile="b"]').getAttribute("data-tone");
    }, { timeout: 30_000 }).toBe("cancelled");
    await agents(page, { op: "updateRun", id: runOf("a"), patch: { status: "done", result: "Three sources.", addUsage: { inputTokens: 1000, outputTokens: 500, costUSD: 0.13 } } });
    await agents(page, { op: "updateRun", id: runOf("b"), patch: { status: "failed", result: "The model gave up." } });
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toHaveAttribute("data-tone", "blocked");
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toContainText("Blocked · Outline the post failed");
    await expect(page.locator('[data-edge="b>c"]')).toHaveAttribute("data-tone", "blocked");
    await expect(page.locator('[data-edge="a>c"]')).toHaveAttribute("data-tone", "done");
    await expect(page.getByTestId("team-plan-wave").first()).toContainText(/1 of 2 · €0\.1\d/);
    await expect(list.getByRole("option", { selected: true })).toContainText("1 needs you");
    const retry = page.getByRole("button", { name: /^Retry/ });
    await expect(retry.locator(".based-button-keys")).toBeAttached();
    await expect(page.getByTestId("team-keys")).toContainText("retry");
    await expect(page.getByTestId("team-keys")).not.toContainText("start");
    await shots(page, "blocked", theme, browserName);

    // Graph per Tastatur: Enter springt hinein (auf den Schritt, der Aufmerksamkeit braucht), l/h wechseln die Welle, Esc zurück
    await list.focus();
    await page.keyboard.press("Enter");
    await expect(graph.locator('.plan-tile[data-tile="b"]')).toBeFocused();
    // im Graphen nennt die Leiste seine Tasten
    await expect(page.getByTestId("team-keys")).toContainText("waves");
    await expect(page.getByTestId("team-keys")).toContainText("back to plans");
    await page.keyboard.press("l");
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toBeFocused();
    await page.keyboard.press("h");
    await page.keyboard.press("k");
    await expect(graph.locator('.plan-tile[data-tile="a"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(list).toBeFocused();

    // ⇧R reiht b wieder ein; mit einem Skript laufen b, c und d durch
    await hook(page, "useAgentScript", [{ text: "Done." }], 50);
    await page.keyboard.press("Shift+R");
    // der Runner prüft wartende Läufe in Abständen; hier sofort anstoßen, bis der Plan fertig ist
    await expect.poll(async () => {
      await hook(page, "flushRoutines");
      return page.getByTestId("team-plan-status").textContent();
    }, { timeout: 30_000, intervals: [500] }).toContain("Done · 4 of 4 done");
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancel plan" })).toHaveCount(0);
    await expect(page.getByTestId("team-plan-edges").locator('.plan-edge[data-tone="done"]')).toHaveCount(3);
    await shots(page, "done", theme, browserName);

    // Klick auf eine Kachel öffnet den Lauf; dort führt „Open plan“ zurück zum Plan
    await graph.locator('.plan-tile[data-tile="d"]').click();
    await expect(page).toHaveURL(/#page-/);
    await page.getByTestId("run-row").getByRole("button", { name: "Open plan" }).click();
    await expect(page).toHaveURL(new RegExp(`#team-plan-${plan.id}$`));
    await expect(page.getByTestId("team-plan-list").getByRole("option", { selected: true })).toContainText("Launch post");

    // Ein zweiter Plan wird abgebrochen, während er arbeitet (⇧⌫ fragt nach)
    await hook(page, "useAgentScript", [{ text: "Done." }], 120_000);
    await page.getByTestId("team-plan-list").getByRole("option", { name: /Small idea/ }).click();
    await expect(page.getByTestId("team-plan-list").getByRole("option", { selected: true })).toContainText("Small idea");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("team-plan-status")).toContainText("Running");
    await page.getByTestId("team-plan-list").focus();
    await page.keyboard.press("Shift+Backspace");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel plan" }).click();
    await expect(page.getByTestId("team-plan-status")).toContainText("Cancelled");
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Plans: neuer Plan aus Vorlage, Budget, Budget-Hinweise, Löschen – per Tastatur (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/#team");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.getByTestId("team-screen")).toBeVisible();
    await page.waitForFunction(() => "__basedTasks" in globalThis && "__based" in globalThis);
    // ein Projekt mit einer Seite im Kontext-Paket
    const pageID = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: "Brand voice" }));
    const project = await agents<{ id: string }>(page, { op: "createProject", name: "Launch" });
    await agents(page, { op: "updateProject", id: project.id, patch: { contextPages: [pageID] } });

    await page.locator("body").press("7");
    await expect(page.getByTestId("team-plans-empty")).toBeVisible();
    // eine Taste, eine Kappe: N steht am Knopf im Kopf, nicht noch einmal im Leerzustand
    await expect(page.locator("main .panel .based-button-keys", { hasText: /^N$/ })).toHaveCount(1);
    await expect(page.getByTestId("team-keys")).toContainText("new plan");

    // N öffnet „New plan“; das Ziel hat den Fokus, ⇧Tab führt zur Vorlage, → wählt die nächste
    await page.locator("body").press("n");
    const dialog = page.getByTestId("team-plan-form");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Create plan/ }).locator(".based-button-keys")).toBeAttached();
    await expect(page.getByTestId("team-plan-template-desc")).toContainText("Build a feature · 6 steps");
    // ohne Ziel kein Plan
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(dialog).toContainText("Say what the plan should achieve.");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("team-plan-template-desc")).toContainText("Research · 4 steps");
    await dialog.getByLabel("Goal").fill("Compare offline-first sync engines");
    await expect(dialog.getByLabel("Name")).toHaveAttribute("placeholder", "Compare offline-first sync engines");
    await dialog.getByLabel("Budget (€)").fill("2");
    await page.getByTestId("team-plan-project").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Launch" }).click();
    await dialog.getByLabel("Goal").focus();
    await shots(page, "new", theme, browserName);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(dialog).toHaveCount(0);

    // der Entwurf ist gewählt, die Liste hat den Fokus; Kopf mit Budget, Kontext des Projekts als Zeile
    const list = page.getByTestId("team-plan-list");
    await expect(list.getByRole("option", { selected: true })).toContainText("Compare offline-first sync engines");
    await expect(list).toBeFocused();
    await expect(page.getByTestId("team-plan-status")).toContainText("Draft · 0 of 4 done · €0.00 of €2.00");
    await expect(page.getByTestId("team-plan-graph").locator(".plan-tile")).toHaveCount(4);
    await expect(page.getByTestId("team-plan-context")).toHaveText("Project Launch · Context: Brand voice");
    for (const name of ["Delete plan", "Set budget", "Start"]) await expect(page.getByRole("button", { name, exact: false }).first().locator(".based-button-keys")).toBeAttached();

    // B: Budget ändern, Enter speichert
    await page.keyboard.press("b");
    const budgetDialog = page.getByTestId("team-plan-budget-form");
    await expect(budgetDialog.getByLabel("Budget (€)")).toHaveValue("2");
    await budgetDialog.getByLabel("Budget (€)").fill("3,50");
    await page.keyboard.press("Enter");
    await expect(budgetDialog).toHaveCount(0);
    await expect(page.getByTestId("team-plan-status")).toContainText("€0.00 of €3.50");
    await expect(list).toBeFocused();

    // Start; drei Recherchen arbeiten (Skript mit langer Pause), die Zusammenfassung wartet
    await hook(page, "useAgentScript", [{ text: "Done." }], 120_000);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("team-plan-status")).toContainText("Running");
    await expect(page.getByRole("button", { name: /Delete plan/ })).toHaveCount(0);
    const snap = await agents<{ plans: { id: string; name: string; data: { nodes: { id: string; runID: string }[] } }[] }>(page, { op: "snapshot" });
    const plan = snap.plans.find((p) => p.name === "Compare offline-first sync engines")!;
    const runOf = (n: string) => plan.data.nodes.find((x) => x.id === n)!.runID;
    // der Runner arbeitet höchstens zwei Schritte zugleich: anhalten, bis keiner der drei mehr läuft oder wartet
    await expect.poll(async () => {
      await hook(page, "flushRoutines");
      await page.evaluate((ids) => { for (const id of ids) (globalThis as unknown as { __basedTasks: { runtime: { agents: { cancel: (x: string) => void } } } }).__basedTasks.runtime.agents.cancel(id); }, [runOf("r1"), runOf("r2"), runOf("r3")]);
      return page.getByTestId("team-plan-graph").locator('.plan-tile[data-tile^="r"][data-tone="cancelled"]').count();
    }, { timeout: 20_000, intervals: [300] }).toBe(3);

    // Ab 80 % des Budgets: Hinweis auf das Low-Modell
    await agents(page, { op: "updateRun", id: runOf("r1"), patch: { status: "done", result: "Sources.", addUsage: { inputTokens: 1000, outputTokens: 500, costUSD: 3 } } });
    const run1 = (await agents<{ runs: { id: string; data: { costEUR?: number } }[] }>(page, { op: "snapshot" })).runs.find((r) => r.id === runOf("r1"))!;
    const spent = run1.data.costEUR ?? 0;
    expect(spent).toBeGreaterThan(1);
    await agents(page, { op: "updatePlan", id: plan.id, patch: { budgetEUR: Math.round(spent * 110) / 100 } });
    await expect(page.getByTestId("team-plan-budget-notice")).toHaveAttribute("data-level", "low");
    await expect(page.getByTestId("team-plan-budget-notice")).toContainText("The next steps run on the low model.");
    await shots(page, "budget-low", theme, browserName);

    // Budget aufgebraucht: die Zusammenfassung wartet, der Hinweis sagt es und bietet „Raise budget“ (B)
    await agents(page, { op: "updatePlan", id: plan.id, patch: { budgetEUR: 1 } });
    await agents(page, { op: "updateRun", id: runOf("r2"), patch: { status: "done", result: "Options." } });
    await agents(page, { op: "updateRun", id: runOf("r3"), patch: { status: "done", result: "Changes." } });
    const notice = page.getByTestId("team-plan-budget-notice");
    await expect(notice).toHaveAttribute("data-level", "stop");
    await expect(notice).toContainText("Budget used up – 1 step waits.");
    await expect(notice.getByRole("button", { name: /Raise budget/ }).locator(".based-button-keys")).toBeAttached();
    await expect(page.getByTestId("team-keys")).toContainText("raise budget");
    // eine Taste, eine Kappe: „Set budget“ weicht „Raise budget“; der wartende Schritt sagt, worauf er wartet
    await expect(page.getByRole("button", { name: /Set budget/ })).toHaveCount(0);
    await expect(page.getByTestId("team-plan-graph").locator('.plan-tile[data-tile="sum"]')).toContainText("Waits for budget");
    await expect(list.getByRole("option", { selected: true })).toContainText("Needs you");
    await shots(page, "budget-stop", theme, browserName);
    await fits(page);

    // B schlägt ein höheres Budget vor; zu wenig wird abgewiesen
    await list.focus();
    await page.keyboard.press("b");
    await expect(budgetDialog.getByLabel("Budget (€)")).toHaveValue(String(Math.ceil(Math.max(2, spent + 1))));
    await budgetDialog.getByLabel("Budget (€)").fill("1");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(budgetDialog).toContainText("is already spent");
    await budgetDialog.getByLabel("Budget (€)").fill(String(Math.ceil(spent + 5)));
    await hook(page, "useAgentScript", [{ text: "Done." }], 50);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(budgetDialog).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect.poll(async () => {
      await hook(page, "flushRoutines");
      return page.getByTestId("team-plan-status").textContent();
    }, { timeout: 30_000, intervals: [500] }).toContain("Done · 4 of 4 done");

    // ⌘⌫ löscht den fertigen Plan nach Rückfrage
    await expect(page.getByTestId("team-keys")).toContainText("delete");
    await list.focus();
    await page.keyboard.press("ControlOrMeta+Backspace");
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Its runs and their results stay");
    await confirm.getByRole("button", { name: "Delete plan" }).click();
    await expect(page.getByTestId("team-plans-empty")).toBeVisible();
  });
}
