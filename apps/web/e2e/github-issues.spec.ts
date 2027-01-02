// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tasks → GitHub issues (Elijá, 22.12.2026: Board nach Multica). Die Issues holt sonst der Server; hier stehen dieselben
// Records direkt im Workspace. Fotos mit BASED_SCREENSHOTS=1.
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

async function seed(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async () => {
    interface Store { transact(name: string, f: (tx: { put(r: unknown): void }) => void): void }
    const c = (globalThis as unknown as { __based: { client: {
      command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }>; agents<T>(a: unknown): Promise<T>;
    } } }).__based.client;
    const project = await c.agents<{ id: string }>({ op: "createProject", name: "Website", goal: "" });
    const agent = async (name: string, role: string) => (await c.agents<{ id: string }>({ op: "createAgent", input: { name, role, instructions: role } })).id;
    const scout = await agent("Scout", "Reviews issues"), writer = await agent("Writer", "Writes copy");
    const { store } = await c.openPage(await c.command({ op: "createPage", title: "Seed" }));
    const now = Date.now(), swift = (ms: number) => ms / 1000 - 978_307_200, H = 3_600_000;
    const issues: [number, string, number, string?, string?, string?][] = [
      [131, "Export button does nothing in Safari", 1], [130, "Add keyboard shortcut to switch views", 3], [128, "Typo on the pricing page", 26],
      [127, "Calendar shows the wrong week number", 5, "needsYou", scout], [125, "Import fails for files over 50 MB", 8, "failed", scout, "The sample file is missing. Attach one and start again."],
      [124, "Dark mode: focus ring is hard to see", 2, "running", scout], [122, "Rewrite the empty state of the inbox", 4, "queued", writer],
      [119, "Search does not find words with umlauts", 20, "done", scout, "Cause found: the index drops combining marks.\nProposed fix: normalise the text to NFC before indexing and rebuild the index once."],
      [117, "Rename “Customers” to “People”", 30, "done", writer, "Reply is ready to post."], [112, "Drag and drop loses the last item", 50, "closed"], [109, "Login page flickers", 90, "closed"],
    ];
    store.transact("Seed", (tx) => {
      const put = (id: string, type: string, text: string, props: object, i: number) => tx.put({ kind: "block", data: { id, type, parent: "w", sk: "zz" + String(i).padStart(4, "0"), text, props, createdAt: swift(now), updatedAt: swift(now) } });
      issues.forEach(([number, title, hours, status, agentID, result], i) => {
        const id = crypto.randomUUID(), at = now - hours * H, closed = status === "closed";
        put(id, "agentTask", title, { task: {
          v: 1, state: closed ? "done" : "question", input: title, createdAt: swift(at), updatedAt: swift(at), attempts: 0, log: [], source: "GitHub", projectID: project.id,
          ...(closed ? { result: "Closed on GitHub" } : { question: { text: title, actionID: "github-triage", options: ["Plan a response", "File as note"] } }),
          githubIssue: { repo: "studio/site", number, title, state: closed ? "closed" : "open", updatedAt: at, receivedAt: at },
        } }, i);
        if (agentID && status) put(crypto.randomUUID(), "agentRun", title, { run: {
          v: 1, kind: "subagent", status, title, instructions: title, taskID: id, agentID, projectID: project.id, model: "claude/auto", costEUR: 0, startedAt: swift(now - 0.2 * H),
          // Der Lauf gehört einem anderen Gerät: dieses hier führt ihn nicht aus.
          lease: { owner: "other-device", until: swift(now + 24 * H) },
          ...(result ? { result } : {}), ...(status === "done" || status === "failed" ? { endedAt: swift(now - 0.1 * H) } : {}),
        } }, 100 + i);
      });
    });
  });
  await page.evaluate(() => { location.hash = "#tasks"; });
  await page.getByTestId("tasks-nav-issues").click();
  await expect(page.getByTestId("issues")).toBeVisible();
}

test("GitHub-Issues stehen als Board in Tasks: Spalten, Tasten, Zuweisen, Seitenblatt", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await seed(page);
  const col = (id: string) => page.getByTestId("issues-" + id).locator("[data-issue]");
  await expect(col("new")).toHaveCount(3);
  await expect(col("needsYou")).toHaveCount(2);
  await expect(col("working")).toHaveCount(2);
  await expect(col("review")).toHaveCount(2);
  await expect(col("closed")).toHaveCount(2);
  // Elijá, 22. 12. 2026: keine farbige Linie links an der Karte, auch nicht, wenn ein Agent arbeitet
  expect(await col("working").evaluateAll((els) => els.map((el) => getComputedStyle(el, "::before").content))).toEqual(["none", "none"]);

  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/web-github-issues-${colorScheme}-${width}.png` });
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });
  }

  // Schmal rollt das Board, nicht die Seite
  await page.setViewportSize({ width: 900, height: 600 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 820 });

  // Nach dem Klick in die Leiste holt J den Fokus aufs Board
  await page.getByTestId("tasks-nav-issues").click();
  await page.keyboard.press("j");
  await expect(page.locator("[data-issue]:focus")).toHaveCount(1);

  // L wechselt die Spalte, Enter öffnet das Seitenblatt mit dem ganzen Ergebnis, Escape führt zur Karte zurück
  await col("new").first().focus();
  for (const key of ["l", "l", "l"]) await page.keyboard.press(key);
  await expect(col("review").first()).toBeFocused();
  await page.keyboard.press("j");
  const card = page.locator("[data-issue]:focus");
  await expect(card).toHaveCount(1);
  await page.locator("[data-issue]", { hasText: "umlauts" }).click();
  const detail = page.getByTestId("issue-detail");
  await expect(detail).toContainText("normalise the text to NFC");
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") { await page.waitForTimeout(300); await page.screenshot({ path: "test-results/screens/web-github-issues-detail-light-1280.png" }); }
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(page.locator("[data-issue]", { hasText: "umlauts" })).toBeFocused();

  // A gibt ein neues Issue einem Agenten: die Karte wandert aus „New“ und nennt ihn
  await page.locator("[data-issue]", { hasText: "Safari" }).focus();
  await page.keyboard.press("a");
  await page.getByRole("menuitem", { name: /^Writer/ }).click();
  await expect(col("new")).toHaveCount(2);
  await expect(page.locator("[data-issue]", { hasText: "Safari" })).toHaveAttribute("aria-label", /Writer/);

  // Suche nach Nummer
  await page.getByRole("searchbox", { name: "Search issues" }).fill("#112");
  await expect(page.locator("[data-issue]")).toHaveCount(1);
});

test("Ohne GitHub-Issues steht kein leerer Ort in der Leiste", async ({ page }) => {
  await page.goto("/#tasks");
  await expect(page.getByTestId("tasks-nav-tasks")).toBeVisible();
  await expect(page.getByTestId("tasks-nav-issues")).toHaveCount(0);
});

// 24.12.2026 (in WebKit viermal): Beim Schließen des Seitenblatts holte ein verspätetes Bild den Fokus auf das alte Issue
// zurück. Wer inzwischen beim nächsten war und A gedrückt hatte, gab dem Agenten das falsche.
test("Zuweisen trifft das gewählte Issue, auch wenn das Seitenblatt verspätet schließt", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await seed(page);
  const issue = (text: string) => page.locator("[data-issue]", { hasText: text });
  await issue("umlauts").click();
  await expect(page.getByTestId("issue-detail")).toBeVisible();
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => window.setTimeout(() => frame(f), 700);
    setTimeout(() => { window.requestAnimationFrame = frame; }, 60);
  });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("issue-detail")).toBeHidden();
  await issue("Safari").focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("menuitem", { name: /^Writer/ })).toBeVisible();
  await page.waitForTimeout(900);
  await page.getByRole("menuitem", { name: /^Writer/ }).click();
  await expect(issue("Safari")).toHaveAttribute("aria-label", /Writer/);
  await expect(issue("umlauts")).not.toHaveAttribute("aria-label", /Writer/);
});

// Elijá, 28.12.2026: Ein Issue ist eine Aufgabe und fragt nicht von selbst. Der Plan beginnt am Issue.
test("Neue Issues stehen nicht als Fragen auf Home, „Plan a response“ steht am Issue", async ({ page, browserName }) => {
  await classicHome(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await seed(page);
  await expect(page.getByTestId("tasks-nav-requests")).not.toContainText(/\d/);
  await page.locator("[data-issue]", { hasText: "Safari" }).click();
  const detail = page.getByTestId("issue-detail");
  await expect(detail.getByRole("button", { name: "Plan a response" })).toBeVisible();
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/web-github-issue-new-${colorScheme}-${width}.png` });
      }
    }
  }
  await page.keyboard.press("Escape");
  await page.locator("[data-issue]", { hasText: "umlauts" }).click();
  await expect(detail.getByRole("button", { name: "Plan a response" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#home"; });
  await expect(page.getByRole("region", { name: "Projects" })).toContainText("Dark mode");
  await expect(page.getByText("Typo on the pricing page")).toHaveCount(0);
});
