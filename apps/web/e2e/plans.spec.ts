// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Agents → Plans (Agenten-Graph, 11.12.2026): ein Plan als Graph – Wellen als Spalten, Schritte als Kacheln, Pfeile
// für Abhängigkeiten; Start, blockierter Schritt nach einem Fehler, Retry, alles per Tastatur mit sichtbaren
// Tastenkappen. Ohne Netz: Pläne über den Store-Client, Läufe mit Scripted-Engine.
// Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-team-plans-<zustand>-<theme>-<breite>.png.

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
    await page.screenshot({ path: `../../docs/design/screens/web-team-plans-${name}-${theme}-${size.width}.png` });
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

    // Taste 5 öffnet den Reiter; leer erklärt er, woher Pläne kommen
    await page.locator("body").press("5");
    await expect(page.getByTestId("team-tab-plans")).toHaveAttribute("aria-current", /.+/);
    await expect(page.getByTestId("team-plans-empty")).toContainText("create_plan");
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
    await expect(page.getByTestId("team-tab-plans")).toContainText("2");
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
    await expect(graph.locator(".plan-tile").first()).toContainText("Not started");
    await expect(page.getByTestId("team-plan-edges").locator(".plan-edge")).toHaveCount(3);
    await expect(page.getByTestId("team-plan-status")).toContainText("Draft · 0 of 4 done · €0.00 of €5.00");
    // Pfeile beginnen am rechten Rand des Vorgängers und enden am linken Rand des Schritts
    const edge = await page.locator('[data-edge="a>c"] path').first().boundingBox();
    const a = await graph.locator('.plan-tile[data-tile="a"]').boundingBox();
    const c = await graph.locator('.plan-tile[data-tile="c"]').boundingBox();
    expect(Math.abs(edge!.x - (a!.x + a!.width))).toBeLessThan(3);
    expect(Math.abs(edge!.x + edge!.width - c!.x)).toBeLessThan(3);

    // Tastenkappen: Start trägt ⌘↵/Ctrl+Enter, die Leiste nennt die Tasten des Graphen
    const startButton = page.getByRole("button", { name: "Start", exact: true });
    await expect(startButton.locator(".based-button-keys")).toBeVisible();
    await expect(page.getByTestId("team-keys")).toContainText("waves");
    await expect(page.getByTestId("team-keys")).toContainText("start");
    await expect(page.getByTestId("team-keys").locator(".keycaps")).toHaveCount(6);
    await shots(page, "draft", theme, browserName);
    await fits(page);

    // Start per Tastatur: Welle 1 arbeitet (Skript mit langer Pause), Welle 2 und 3 warten auf ihre Vorgänger
    await hook(page, "useAgentScript", [{ text: "Done." }], 120_000);
    await list.focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("team-plan-status")).toContainText("Running · 0 of 4 done");
    await expect(startButton).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancel plan" }).locator(".based-button-keys")).toBeVisible();
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toHaveAttribute("data-tone", "waiting");
    await expect(graph.locator('.plan-tile[data-tile="a"]')).toHaveAttribute("data-tone", "running");
    await shots(page, "running", theme, browserName);

    // Schritt a ist fertig, b schlägt fehl: c ist blockiert, der Pfeil von b rot, Retry mit ⇧R erscheint
    const snap = await agents<{ plans: { id: string; data: { nodes: { id: string; runID: string }[] } }[] }>(page, { op: "snapshot" });
    const runOf = (n: string) => snap.plans.find((p) => p.id === plan.id)!.data.nodes.find((x) => x.id === n)!.runID;
    // die laufenden Skripte anhalten (der Runner setzt sie auf „Stopped“), dann den Stand von Hand setzen
    await page.evaluate((ids) => { for (const id of ids) (globalThis as unknown as { __basedTasks: { runtime: { agents: { cancel: (x: string) => void } } } }).__basedTasks.runtime.agents.cancel(id); }, [runOf("a"), runOf("b")]);
    await expect(graph.locator('.plan-tile[data-tile="a"]')).toHaveAttribute("data-tone", "cancelled");
    await expect(graph.locator('.plan-tile[data-tile="b"]')).toHaveAttribute("data-tone", "cancelled");
    await agents(page, { op: "updateRun", id: runOf("a"), patch: { status: "done", result: "Three sources.", addUsage: { inputTokens: 1000, outputTokens: 500, costUSD: 0.13 } } });
    await agents(page, { op: "updateRun", id: runOf("b"), patch: { status: "failed", result: "The model gave up." } });
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toHaveAttribute("data-tone", "blocked");
    await expect(graph.locator('.plan-tile[data-tile="c"]')).toContainText("Blocked · Outline the post failed");
    await expect(page.locator('[data-edge="b>c"]')).toHaveAttribute("data-tone", "blocked");
    await expect(page.locator('[data-edge="a>c"]')).toHaveAttribute("data-tone", "done");
    await expect(page.getByTestId("team-plan-wave").first()).toContainText(/1 of 2 · €0\.1\d/);
    await expect(list.getByRole("option", { selected: true })).toContainText("1 needs you");
    const retry = page.getByRole("button", { name: /^Retry/ });
    await expect(retry.locator(".based-button-keys")).toBeVisible();
    await expect(page.getByTestId("team-keys")).toContainText("retry");
    await expect(page.getByTestId("team-keys")).not.toContainText("start");
    await shots(page, "blocked", theme, browserName);

    // Graph per Tastatur: Enter springt hinein (auf den Schritt, der Aufmerksamkeit braucht), l/h wechseln die Welle, Esc zurück
    await list.focus();
    await page.keyboard.press("Enter");
    await expect(graph.locator('.plan-tile[data-tile="b"]')).toBeFocused();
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
    await expect(page).toHaveURL(new RegExp(`#agent-${runOf("d")}$`));
    await expect(page.getByTestId("agent-detail")).toBeVisible();
    await page.getByRole("button", { name: "Open the plan this step belongs to" }).click();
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
