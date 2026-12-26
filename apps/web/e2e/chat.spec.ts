import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// BSD-159: Chat mit ScriptedEngine (deterministisch, ohne Netz) – ⌘J, gestreamte Antwort mit Tool-Karte und
// Freigabe, die Seite entsteht wirklich im Workspace, Kosten sichtbar, nach Neuladen ist der Verlauf noch da; Stop,
// Warteschlange, Fehler mit Retry, Zustand „kein Modell eingerichtet“, Vollseite.

type Step = Record<string, unknown>;

async function fresh(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const mod = process.platform === "darwin" ? "Meta" : "Control";

async function useScript(page: Page, script: Step[] | Step[][], delayMs = 0) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(([s, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(s, d as number), [script, delayMs] as const);
}

const panel = (page: Page) => page.getByTestId("chat-panel");
const input = (page: Page) => panel(page).getByLabel("Ask Based");

const LISBON: Step[] = [
  { thinking: "The user wants a page for the trip. I'll create it with a short packing list." },
  { text: "I'll create a page for your Lisbon trip." },
  { tool: "create_page", input: { title: "Lisbon trip", markdown: "Flights are **booked**.\n\n- Sunscreen\n- Tram 28 tickets" } },
  { event: { type: "usage", inputTokens: 1800, outputTokens: 240, costUSD: 0.0126, estimated: true, model: "scripted" } },
  { text: "Done — **Lisbon trip** is in your sidebar with a packing list." },
];

test.beforeEach(async ({ page }) => fresh(page));

// Eigenes Profil: WebKit hat OPFS nur in einem dauerhaften Kontext (sonst „Not saved“ und nach Neuladen leer).
test("⌘J → Frage → gestreamte Antwort mit Tool-Karte → Seite angelegt → nach Neuladen noch da", { tag: "@smoke" }, async ({ playwright, browserName, baseURL }) => {
  const dir = mkdtempSync(join(tmpdir(), "based-chat-"));
  const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL! });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await fresh(page);
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "local");
    await lisbonFlow(page);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function lisbonFlow(page: Page) {
  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeVisible();
  // ohne Modell: Hinweis statt Fehler
  await expect(panel(page).getByRole("heading", { name: "No model set up" })).toBeVisible();
  const send = panel(page).getByRole("button", { name: "Send", exact: true });
  await expect(input(page)).toBeEditable();
  await input(page).fill("Make a page for my Lisbon trip");
  await input(page).press("Enter");
  await expect(send).toBeDisabled();
  await expect(input(page)).toHaveValue("Make a page for my Lisbon trip");
  await expect(panel(page).getByTestId("user-message")).toHaveCount(0);

  await useScript(page, LISBON, 15);
  await expect(panel(page).getByRole("heading", { name: "Ask Based" })).toBeVisible();
  await expect(input(page)).toHaveValue("Make a page for my Lisbon trip");
  await expect(send).toBeEnabled();
  await input(page).press("Enter");
  await expect(panel(page).getByTestId("user-message")).toHaveText("Make a page for my Lisbon trip");

  // „Ask before edits“: die Karte wartet auf Freigabe, die Seite gibt es noch nicht
  const card = panel(page).getByTestId("tool-card");
  await expect(card).toHaveAttribute("data-status", "waiting");
  await expect(page.getByRole("treeitem", { name: "Lisbon trip" })).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Stop" })).toBeVisible();
  // Freigabe per Taste (Multica-Abgleich): die älteste offene Freigabe trägt Y und D (Kappen erst beim Halten von ⌘); außerhalb des Eingabefelds gilt Y
  const approval = card.getByTestId("chat-approval");
  await expect(approval.locator(".keycap")).toHaveText(["D", "Y"]);
  if (process.env.BASED_SCREENSHOTS === "1") await approval.screenshot({ path: "../../docs/design/screens/web-chat-approval-keys.png" });
  await input(page).press("y"); // im Feld bleibt „y“ ein Buchstabe
  await expect(card).toHaveAttribute("data-status", "waiting");
  await input(page).fill("");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // Allow wartet, bis dasteht, was sich ändern würde
  await expect(approval.getByRole("button", { name: /^Allow/ })).toBeEnabled();
  await page.keyboard.press("y");
  await expect(card).toHaveAttribute("data-status", "done");
  await expect(page.getByRole("treeitem", { name: "Lisbon trip" })).toBeVisible();

  const answer = panel(page).getByTestId("assistant-message");
  await expect(answer).toHaveAttribute("data-done", "");
  await expect(answer.getByText("is in your sidebar with a packing list.")).toBeVisible();
  await expect(answer.locator("strong", { hasText: "Lisbon trip" })).toBeVisible();
  await expect(answer.getByTestId("thinking")).toBeHidden();
  await expect(card).toBeVisible();
  await answer.getByRole("button", { name: /Show details/ }).click();
  await expect(answer.getByTestId("thinking")).toBeVisible();
  await expect(answer.getByTestId("thinking")).toContainText("Thought");
  // Der Verbrauch steht im Menü „More“, nicht ständig unter dem Gespräch
  await expect(panel(page).getByTestId("chat-usage")).toHaveCount(0);
  await panel(page).getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /2k tokens · ~\$0\.01/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(answer.getByTestId("turn-usage")).toContainText("2k tokens");

  // die Seite ist echt: Inhalt aus dem Markdown des Werkzeugs
  await page.getByRole("treeitem", { name: "Lisbon trip" }).click();
  await expect(page.getByText("Tram 28 tickets")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(panel(page), "Panel bleibt offen").toBeVisible();
  await expect(panel(page).getByTestId("user-message")).toHaveText("Make a page for my Lisbon trip");
  await expect(panel(page).getByTestId("tool-card")).toHaveAttribute("data-status", "done");
  await expect(panel(page).getByText("is in your sidebar with a packing list.")).toBeVisible();

  // Verlaufsliste
  await panel(page).getByRole("button", { name: "Chats", exact: true }).click();
  await expect(panel(page).getByText("Make a page for my Lisbon trip")).toBeVisible();

  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toHaveCount(0);
}

test("Stop bricht ab; Nachricht während der Antwort wartet und folgt", async ({ page }) => {
  await useScript(page, [[{ text: "Working on a long answer" }, { hold: true }], [{ text: "Second answer." }]], 10);
  await page.keyboard.press(`${mod}+j`);
  await input(page).fill("Write something long");
  await input(page).press("Enter");
  await expect(panel(page).getByText("Working on a long answer")).toBeVisible();

  await input(page).fill("And then this");
  await input(page).press("Enter");
  const queue = panel(page).getByTestId("chat-queue");
  await expect(queue).toContainText("And then this");

  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect(panel(page).getByTestId("stopped")).toBeVisible();
  await expect(queue).toHaveCount(0);
  await expect(panel(page).getByTestId("user-message")).toHaveText(["Write something long", "And then this"]);
  await expect(panel(page).getByText("Second answer.")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Stop" })).toHaveCount(0);
  // der abgebrochene Teil bleibt lesbar
  await expect(panel(page).getByText("Working on a long answer")).toBeVisible();
});

test("Fehler mit Retry", async ({ page }) => {
  await useScript(page, [[{ fail: "HTTP 529: Overloaded" }], [{ text: "Here you go." }]]);
  await page.keyboard.press(`${mod}+j`);
  await input(page).fill("Hello");
  await input(page).press("Enter");
  await expect(panel(page).getByText("HTTP 529: Overloaded")).toBeVisible();
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page).getByText("Here you go.")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Retry" })).toHaveCount(0);
});

// Seit Mockup v10 (BSD-197) wird der Composer auf Home zur Auftragskarte (home.spec.ts); gefragt wird im Panel.
test("Vollseite und zurück ins Panel", async ({ page }) => {
  await useScript(page, [{ text: "Answer from Home." }]);
  await page.keyboard.press(`${mod}+j`);
  await input(page).fill("Asked on Home");
  await input(page).press("Enter");
  await expect(panel(page).getByText("Answer from Home.")).toBeVisible();
  // 24.12.2026: ganz öffnen und zurück ist ein sichtbarer Knopf im Chat-Kopf (und Shift+Mod+J), kein Menüeintrag mehr.
  await panel(page).getByRole("button", { name: "Open full size" }).click();
  const full = page.getByTestId("chat-page");
  await expect(full).toBeVisible();
  await expect(full.getByText("Answer from Home.")).toBeVisible();
  // Die Chat-Liste steht seit 15.12.2026 in der Leiste des Bereichs, nicht mehr als zweite Spalte im Inhalt.
  await expect(page.getByTestId("chat-side").getByRole("listitem").filter({ hasText: "Asked on Home" })).toBeVisible();
  await full.getByRole("button", { name: "Open as side panel" }).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+j`);
  await expect(full).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+j`);
  await expect(panel(page)).toBeVisible();
});

test("Einstellungen: Schlüssel nie im Klartext im localStorage", async ({ page }) => {
  await page.keyboard.press(`${mod}+j`);
  await panel(page).getByRole("button", { name: "Set up a model" }).click();
  const settings = panel(page).getByTestId("ai-settings");
  await expect(settings.getByLabel("API key", { exact: true })).toHaveCount(0);
  await settings.getByTestId("ai-provider").getByRole("button").click();
  await page.getByRole("menuitem", { name: /Anthropic/ }).click();
  await expect(settings.getByLabel("Server", { exact: true })).toHaveCount(0);
  await settings.getByLabel("API key").fill("sk-ant-test-secret-123");
  await page.route("https://api.anthropic.com/**", route => route.fulfill({
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
    json: { data: [{ id: "my-model-a" }, { id: "my-model-b" }] },
  }));
  await settings.getByRole("button", { name: "Load models" }).click();
  await settings.getByRole("button", { name: "my-model-a", exact: true }).click();
  await expect(settings.getByLabel("Models", { exact: true })).toHaveCount(0);
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.getByText("Saved", { exact: true })).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain("sk-ant-test-secret-123");
  expect(stored).toContain("my-model-a");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(panel(page).getByLabel("Ask Based")).toBeEnabled();
  await expect(panel(page).getByTestId("chat-model")).toContainText("my-model-a · Anthropic API");
});

// Screenshots für docs/design/screens (nur mit BASED_SCREENSHOTS=1, Chromium).
test("Screenshots web-chat-*", async ({ page, browserName }) => {
  test.skip(!process.env.BASED_SCREENSHOTS || browserName !== "chromium", "nur auf Wunsch");
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t, style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false })), theme);
    await page.evaluate(() => localStorage.setItem("based.chatOpen", "1"));
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    if (theme === "light") {
      await useScript(page, LISBON, 0);
      await input(page).fill("Make a page for my Lisbon trip");
      await input(page).press("Enter");
      await panel(page).getByRole("button", { name: "Allow" }).click();
      await expect(panel(page).getByTestId("assistant-message")).toHaveAttribute("data-done", "");
      await useScript(page, [{ text: "It has **3 blocks**: a note that flights are booked, and a packing list with sunscreen and tram tickets.\n\n| Item | Status |\n|---|---|\n| Flights | booked |\n| Hotel | open |" }]);
      await input(page).fill("What's on it?");
      await input(page).press("Enter");
      await expect(panel(page).getByTestId("assistant-message")).toHaveCount(2);
      await expect(panel(page).getByTestId("assistant-message").nth(1)).toHaveAttribute("data-done", "");
    }
    await page.getByRole("treeitem", { name: "Lisbon trip" }).click();
    await expect(panel(page).getByTestId("assistant-message").nth(1)).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `../../docs/design/screens/web-chat-panel-${theme}.png` });
    await panel(page).getByRole("button", { name: "Open full size" }).click();
    await expect(page.getByTestId("chat-page").getByTestId("assistant-message").nth(1)).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `../../docs/design/screens/web-chat-page-${theme}.png` });
    await page.getByTestId("chat-page").getByRole("button", { name: "Open as side panel" }).click();
  }
});

// Agent-Parität E35 (Entscheidung 18.11.): an jeder Agenten-Aktion im Chat ein „Undo“, das genau diesen Schritt
// zurücknimmt – auch wenn danach weitergearbeitet wurde. Fotos: docs/design/screens/web-chat-undo-*.png.
const TWO_PAGES: Step[] = [
  { tool: "create_page", input: { title: "Lisbon trip", markdown: "- Sunscreen" } },
  { tool: "create_page", input: { title: "Porto trip with a very long title that has to shorten in the tool row instead of pushing the Undo button out of the card", markdown: "- Port" } },
  { tool: "search", input: { query: "trip" } },
  { text: "Both pages are in your sidebar." },
];

for (const theme of ["light", "dark"] as const) {
  test(`Undo an einer Agenten-Aktion nimmt genau diesen Schritt zurück (${theme})`, async ({ page, browserName }) => {
    await page.evaluate((t) => { localStorage.setItem("based.appearance", JSON.stringify({ theme: t, marker: "mint" })); }, theme);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.keyboard.press(`${mod}+j`);
    await useScript(page, TWO_PAGES);
    await input(page).fill("Two trip pages please");
    await input(page).press("Enter");
    const cards = panel(page).getByTestId("tool-card");
    for (const i of [0, 1]) {
      await expect(cards.nth(i)).toHaveAttribute("data-status", "waiting");
      await cards.nth(i).getByRole("button", { name: "Allow" }).click();
      await expect(cards.nth(i)).toHaveAttribute("data-status", "done");
    }
    await expect(panel(page).getByTestId("assistant-message")).toHaveAttribute("data-done", "");
    await expect(page.getByRole("treeitem", { name: "Lisbon trip" })).toBeVisible();
    // Lesende Werkzeuge haben kein Undo; schreibende je eines, 32 px hoch, ganz in der Karte.
    await expect(cards.nth(2).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
    const undo = cards.nth(0).getByRole("button", { name: /^Undo create page/ });
    await expect(undo).toBeVisible();
    for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width: w, height: h });
      for (const i of [0, 1]) {
        const b = (await cards.nth(i).getByRole("button", { name: /^Undo/ }).boundingBox())!;
        const c = (await cards.nth(i).boundingBox())!;
        expect(b.height, `Höhe md (${w})`).toBeGreaterThanOrEqual(28);
        expect(b.x + b.width, `Knopf bleibt in der Karte (${w})`).toBeLessThanOrEqual(c.x + c.width + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `kein waagrechter Rollbalken (${w})`).toBe(true);
      await page.screenshot({ path: `../../docs/design/screens/web-chat-undo-${theme}-${w}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 820 });
    // BSD-600: Bei langem Titel bleibt der Name der Aktion ganz, nur der Titel kürzt – und ist per Tooltip lesbar.
    for (const i of [0, 1]) {
      const name = cards.nth(i).locator(".chat-step-label");
      await expect(name).toHaveText("Create page");
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), `Name ganz (Karte ${i})`).toBe(true);
    }
    const long = cards.nth(1).locator(".chat-step-target");
    expect(await long.evaluate((el) => el.scrollWidth > el.clientWidth), "langer Titel kürzt").toBe(true);
    await expect(long).toHaveAttribute("data-tip", /Porto trip with a very long title .* of the card$/);
    // Den ERSTEN Schritt zurücknehmen, obwohl danach ein zweiter kam: nur die erste Seite verschwindet.
    await undo.click();
    await expect(cards.nth(0).getByTestId("tool-undone")).toHaveText("Undone.");
    await expect(cards.nth(0).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
    // „Undone.“ steht dort, wo der Knopf stand: gleiche Höhe und Mitte wie der Knopf der Nachbarkarte, nichts springt.
    const done = (await cards.nth(0).getByTestId("tool-undone").boundingBox())!;
    const other = (await cards.nth(1).getByRole("button", { name: /^Undo/ }).boundingBox())!;
    const top = async (i: number) => (await cards.nth(i).boundingBox())!.y;
    expect(Math.abs((done.y - (await top(0))) - (other.y - (await top(1))))).toBeLessThanOrEqual(1);
    expect(Math.abs(done.height - other.height)).toBeLessThanOrEqual(1);
    expect(Math.abs((await cards.nth(0).boundingBox())!.height - (await cards.nth(1).boundingBox())!.height), "Karte bleibt gleich hoch").toBeLessThanOrEqual(1);
    await expect(page.getByRole("treeitem", { name: "Lisbon trip" })).toHaveCount(0);
    await expect(page.getByRole("treeitem", { name: /^Porto trip/ })).toBeVisible();
    await page.screenshot({ path: `../../docs/design/screens/web-chat-undo-done-${theme}.png` });
    // Per Tastatur: Fokus sichtbar, Enter löst aus.
    const second = cards.nth(1).getByRole("button", { name: /^Undo/ });
    await second.focus();
    await page.keyboard.press("Enter");
    await expect(cards.nth(1).getByTestId("tool-undone")).toHaveText("Undone.");
    await expect(page.getByRole("treeitem", { name: /^Porto trip/ })).toHaveCount(0);
    // Nach dem Neuladen gibt es die Schritte nicht mehr: kein Knopf, der nichts täte. (WebKit behält ohne
    // dauerhaften Kontext nichts über das Neuladen, siehe oben – dort endet der Test hier.)
    if (browserName === "webkit") return;
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(panel(page).getByTestId("tool-card").first()).toHaveAttribute("data-status", "done");
    await expect(panel(page).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  });
}

// BSD-607 (Entscheidung Elija 19.11.: „wie die seitenleiste links“): Bliebe der Hauptspalte neben dem offenen Panel
// weniger als 480 px (900 × 600 mit Seitenleiste: ~236 px), schwebt das Panel über dem Inhalt wie die eingeklappte
// Seitenleiste; Escape, Klick daneben und der Schließen-Knopf schließen es. In 1280 und 1728 schiebt es wie bisher.
// Fotos: docs/design/screens/web-chat-float-*.png.
for (const theme of ["light", "dark"] as const) {
  test(`Chat-Panel schwebt bei schmaler Hauptspalte (${theme})`, async ({ page, browserName }) => {
    await page.evaluate((t) => { localStorage.setItem("based.appearance", JSON.stringify({ theme: t, marker: "mint" })); }, theme);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    // Home hides the notes row in a narrow column. Create a page using its global shortcut.
    await page.keyboard.press("ControlOrMeta+Alt+n");
    await expect(page.getByLabel("Page title")).toBeFocused();
    const main = page.locator("main.main");
    const dock = page.getByTestId("chat-dock");
    const before = (await main.boundingBox())!;
    await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();
    await page.keyboard.press(`${mod}+j`);
    await useScript(page, LISBON);
    await input(page).click();
    await expect(input(page)).toBeFocused();
    await expect(dock).toHaveAttribute("data-floating");
    const m = (await main.boundingBox())!;
    const d = (await dock.boundingBox())!;
    expect(m.width, "Hauptspalte behält ihre Breite").toBeGreaterThanOrEqual(480);
    expect(Math.abs(m.width - before.width), "nichts gestaucht").toBeLessThanOrEqual(1);
    expect(d.x, "Panel liegt über der Hauptspalte").toBeLessThan(m.x + m.width);
    expect(await dock.evaluate((el) => getComputedStyle(el).boxShadow), "Schatten wie die schwebende Seitenleiste")
      .toBe(await page.locator("html").evaluate(() => { const p = document.createElement("i"); p.style.boxShadow = "var(--shadow-float)"; document.body.append(p); const v = getComputedStyle(p).boxShadow; p.remove(); return v; }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "kein waagrechter Rollbalken").toBe(true);
    if (browserName === "chromium") await page.screenshot({ path: `../../docs/design/screens/web-chat-float-${theme}-900.png` });
    // Escape schließt (wie die schwebende Seitenleiste) …
    await page.keyboard.press("Escape");
    await expect(dock).toHaveCount(0);
    // … ebenso ein Klick daneben …
    await page.keyboard.press(`${mod}+j`);
    await expect(dock).toHaveAttribute("data-floating");
    await page.mouse.click(m.x + 40, m.y + m.height / 2);
    await expect(dock).toHaveCount(0);
    // … und der Knopf.
    await page.keyboard.press(`${mod}+j`);
    await panel(page).getByRole("button", { name: "Close chat" }).click();
    await expect(dock).toHaveCount(0);
    // Seit der Icon-Leiste (PR 98) blendet ⌘\\ nur die Leiste des Bereichs aus; die Icon-Leiste (56 px) bleibt. Bei 900
    // passt das Panel dann schmaler daneben (25. 12. 2026): der Hauptspalte bleiben 480, nichts wird verdeckt.
    await page.keyboard.press(`${mod}+\\`);
    await page.keyboard.press(`${mod}+j`);
    await expect(dock).not.toHaveAttribute("data-floating");
    await expect.poll(async () => Math.round((await main.boundingBox())!.width)).toBeGreaterThanOrEqual(480);
    expect((await dock.boundingBox())!.width).toBeGreaterThanOrEqual(360);
    await page.keyboard.press(`${mod}+\\`);
    await expect(dock).toHaveAttribute("data-floating");
    // Breitere Fenster: schiebt wie bisher, die Hauptspalte endet vor dem Panel.
    for (const [w, h] of [[1280, 820], [1728, 1000]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await expect(dock).not.toHaveAttribute("data-floating");
      const mm = (await main.boundingBox())!;
      const dd = (await dock.boundingBox())!;
      expect(mm.x + mm.width, `schiebt (${w})`).toBeLessThanOrEqual(dd.x + 0.5);
      expect(mm.width, `Hauptspalte (${w})`).toBeGreaterThanOrEqual(480);
      if (browserName === "chromium") await page.screenshot({ path: `../../docs/design/screens/web-chat-float-${theme}-${w}.png` });
    }
    // Ein Klick in die Seite schließt das geschobene Panel nicht.
    await page.mouse.click(300, 400);
    await expect(dock).toBeVisible();
  });
}

for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000], [390, 844], [430, 932]] as const) {
  for (const theme of ["light", "dark"]) {
    test(`Draft through setup · ${width} · ${theme}`, async ({ playwright, browserName, baseURL }) => {
      const touch = width < 600;
      const dir = mkdtempSync(join(tmpdir(), "based-setup-"));
      const context = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width, height }, hasTouch: touch, isMobile: touch });
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
        await page.goto("/#chat");
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        const chat = page.getByTestId("chat-page");
        const field = chat.getByLabel("Ask Based", { exact: true });
        const setup = chat.getByRole("button", { name: "Set up a model", exact: true });
        const send = chat.getByRole("button", { name: "Send", exact: true });
        await expect(setup).toBeVisible();
        await expect(field).toBeEditable();
        if (touch) await field.tap();
        else await field.focus();
        await page.keyboard.type("Collect ideas");
        await page.keyboard.press("Enter");
        await expect(send).toBeDisabled();
        await expect(field).toHaveValue("Collect ideas");
        await expect(chat.getByTestId("user-message")).toHaveCount(0);
        if (touch) await setup.tap();
        else {
          await page.keyboard.press("Shift+Tab");
          await expect(setup).toBeFocused();
          await page.keyboard.press("Enter");
        }
        await expect(chat.getByTestId("ai-settings")).toBeVisible();
        await expect(field).toBeInViewport({ ratio: 1 });
        await expect(field).toHaveValue("Collect ideas");
        if (touch) await field.tap();
        else await field.focus();
        await page.keyboard.press("End");
        await page.keyboard.type(" for tomorrow");
        const back = chat.getByRole("button", { name: "Back to chat" });
        if (touch) await back.tap();
        else {
          await back.press("Enter");
          await expect(field).toBeFocused();
        }
        await expect(setup).toBeVisible();
        await useScript(page, [{ text: "Ideas recorded." }]);
        await expect(setup).toHaveCount(0);
        await expect(field).toHaveValue("Collect ideas for tomorrow");
        await expect(send).toBeEnabled();
        await expect(chat.getByTestId("user-message")).toHaveCount(0);
        if (touch) await send.tap();
        else await field.press("Enter");
        await expect(chat.getByTestId("user-message")).toHaveText("Collect ideas for tomorrow");
        await expect(chat.getByTestId("assistant-message")).toContainText("Ideas recorded.");
      } finally {
        await context.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
}

test("model setup paths preserve a request and show one action on Home", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#tasks");
  await page.getByTestId("tasks-nav-requests").press("Enter");
  const request = page.getByLabel("Tell the main agent");
  await request.fill("Check the dates");
  const setup = page.getByRole("button", { name: "Set up a model", exact: true });
  await setup.press("Enter");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "agents");
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back", exact: true }).press("Enter");
  await expect(request).toHaveValue("Check the dates");
  await page.goto("/#home");
  await expect(setup).toHaveCount(1);
  const field = page.getByLabel("Tell Based", { exact: true });
  await field.fill("Plan tomorrow");
  await field.press("Enter");
  const card = page.getByTestId("home-task-card");
  await expect(card.getByTestId("home-task-head")).toContainText("waiting: no model set up");
  await expect(card.getByRole("button", { name: "Set up a model" })).toBeVisible();
  await expect(setup).toHaveCount(1);
});

test("model setup paths return to the unsent assignment", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("team-no-model")).toBeVisible();
  await page.keyboard.press("a");
  const form = page.getByTestId("team-assignment");
  const text = form.getByRole("textbox", { name: "Task" });
  await text.fill("Plan tomorrow");
  for (const escape of [true, false]) {
    await form.getByRole("button", { name: "Set up a model" }).press("Enter");
    const settings = page.getByTestId("assignment-settings");
    await expect(settings.getByTestId("ai-settings")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(settings).toBeVisible();
    if (escape) await page.keyboard.press("Escape");
    else await settings.getByRole("button", { name: "Back to assignment" }).press("Enter");
    await expect(text).toHaveValue("Plan tomorrow");
  }
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await page.keyboard.press("a");
  await expect(text).toHaveValue("Plan tomorrow");
  await expect(page.getByTestId("team-assigned")).toHaveCount(0);
});
