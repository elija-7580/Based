import { expect, test, type Page } from "@playwright/test";
import { editorBlock } from "./editor-helpers.js";

// Agent Brain (BSD-198, BSD-199, BSD-163) mit ScriptedEngine – deterministisch, ohne Netz:
// Skills importieren → Chips erscheinen beim Tippen und lassen sich tauschen; Privacy-Redact ersetzt vor der Engine
// und tauscht in der Antwort zurück; eine Antwort mit Quelle springt zum Block; Memory-Vorschlag erst nach „Save“.

const mod = process.platform === "darwin" ? "Meta" : "Control";
const SHOTS = "test-results/screens/";

const SKILLS = [
  { name: "weekly-review.md", text: "---\nname: weekly-review\ndescription: Reflect on the past week and plan priorities for next week.\n---\n\n## Steps\n1. List wins.\n2. Pick three priorities.\n" },
  { name: "weekly-newsletter.md", text: "---\nname: weekly-newsletter\ndescription: Write the weekly newsletter email for subscribers.\n---\n\nGreeting, three links, sign-off.\n" },
  { name: "meeting-notes.md", text: "---\nname: meeting-notes\ndescription: Turn a meeting transcript into notes with decisions and action items.\n---\n\nAttendees, decisions, action items.\n" },
];

async function fresh(page: Page, theme: "light" | "dark" = "light") {
  await page.goto("/");
  await page.evaluate((t) => {
    localStorage.clear();
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t, style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false }));
  }, theme);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const panel = (page: Page) => page.getByTestId("chat-panel");
const input = (page: Page) => panel(page).getByLabel("Ask Based");

async function openChat(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // Erst der nachgeladene ChatDock registriert das Tastenkürzel.
  await expect(page.getByTestId("agent-button").or(panel(page))).toBeVisible();
  if (!(await panel(page).isVisible())) await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeVisible();
  await page.waitForFunction(() => "__basedBrain" in globalThis && "__basedChat" in globalThis);
}

async function useScript(page: Page, script: unknown[]) {
  await page.evaluate((s) => (globalThis as unknown as { __basedChat: { useScript(s: unknown): void } }).__basedChat.useScript(s), script);
}

async function importSkills(page: Page) {
  await page.goto("/#prefs-agent-skills");
  const file = page.getByTestId("skill-import-input");
  await file.setInputFiles(SKILLS.map((s) => ({ name: s.name, mimeType: "text/markdown", buffer: Buffer.from(s.text) })));
  await expect(page.getByRole("status").filter({ hasText: "Imported" })).toContainText("weekly-review");
  await expect(page.getByRole("switch", { name: "weekly-newsletter" })).toBeChecked();
  await page.goto("/#home");
  // Der Brain liegt als echte Seite im Workspace (Seitenbaum: außerhalb der Einstellungen, seit 15.12.2026).
  await expect(page.getByRole("treeitem", { name: "Agent Brain" })).toBeVisible();
}

async function skillFlow(page: Page) {
  await importSkills(page);
  await openChat(page);
  await useScript(page, [{ text: "Here is your newsletter draft." }]);
  await input(page).fill("Help me do my weekly review and plan priorities for next week");
  const chips = panel(page).getByTestId("skill-chips");
  await expect(chips.getByTestId("skill-chip")).toHaveCount(1);
  await expect(chips.getByTestId("skill-chip")).toHaveAttribute("data-skill", "weekly-review");
  // Tauschen: der Chip öffnet die übrigen Kandidaten.
  await chips.getByRole("button", { name: "Swap skill weekly-review" }).click();
  await page.getByRole("menuitem", { name: /weekly-newsletter/ }).click();
  await expect(chips.getByTestId("skill-chip")).toHaveAttribute("data-skill", "weekly-newsletter");
  await input(page).press("Enter");
  await expect(panel(page).getByTestId("skill-chips")).toHaveCount(0);
  const answer = panel(page).getByTestId("assistant-message");
  await expect(answer).toHaveAttribute("data-done", "");
  await expect(answer.getByText("weekly-newsletter")).toBeVisible();
  const corrections = await page.evaluate(() => JSON.parse(localStorage.getItem("based.brain.corrections") ?? "[]") as unknown[]);
  expect(corrections).toHaveLength(1);
}

test("skills: import, chips appear while typing, swap, the turn shows the chosen skill", async ({ page }) => {
  await fresh(page);
  await skillFlow(page);
});

async function redactFlow(page: Page) {
  await page.goto("/#prefs-agent-privacy");
  await page.getByRole("switch", { name: "Redact sensitive details" }).check();
  await page.goto("/#home");
  await openChat(page);
  await page.evaluate(() => (globalThis as unknown as { __basedBrain: { useEcho(): void } }).__basedBrain.useEcho());
  const msg = "Please mail anna.schmidt@example.org, IBAN DE89 3704 0044 0532 0130 00";
  await input(page).fill(msg);
  await expect(panel(page).getByTestId("sensitive-hint")).toContainText("2 sensitive details will be redacted");
  await input(page).press("Enter");
  const answer = panel(page).getByTestId("assistant-message").last();
  await expect(answer.getByTestId("answer-text")).toContainText("Noted:");
  await expect(answer).toHaveAttribute("data-done", "");
  // Die Engine bekam nur Platzhalter …
  const seen = await page.evaluate(() => (globalThis as unknown as { __basedBrain: { seen: string[] } }).__basedBrain.seen);
  expect(seen.at(-1)).toBe("Please mail <EMAIL_1>, IBAN <IBAN_1>");
  // … die Antwort zeigt die echten Werte.
  await expect(answer.getByTestId("answer-text")).toContainText("Noted: Please mail anna.schmidt@example.org, IBAN DE89 3704 0044 0532 0130 00");
  const chip = answer.getByTestId("redaction-chip");
  await expect(chip).toContainText("2 details redacted");
  await chip.getByRole("button").click();
  await expect(chip).toContainText("Email addresses");
}

test("privacy redact: placeholders go to the engine, the answer gets the real values back", async ({ page }) => {
  await fresh(page);
  await redactFlow(page);
});

test("privacy check (BSD-184): hits shown before sending; redact and send, or send anyway", async ({ page }) => {
  await fresh(page);
  await page.goto("/#prefs-agent-privacy");
  await page.getByRole("switch", { name: "Ask before sending sensitive details" }).check();
  await page.goto("/#home");
  await openChat(page);
  await page.evaluate(() => (globalThis as unknown as { __basedBrain: { useEcho(): void } }).__basedBrain.useEcho());
  const seen = () => page.evaluate(() => (globalThis as unknown as { __basedBrain: { seen: string[] } }).__basedBrain.seen);
  const msg = "Please mail anna.schmidt@example.org, IBAN DE89 3704 0044 0532 0130 00";
  await input(page).fill(msg);
  await input(page).press("Enter");
  const check = panel(page).getByTestId("privacy-check");
  await expect(check).toContainText("2 sensitive details");
  await expect(check).not.toContainText("anna.schmidt@example.org");
  await expect(input(page)).toHaveValue(msg);
  expect(await seen()).toEqual([]);
  await check.getByRole("button", { name: "Redact and send" }).click();
  await expect(panel(page).getByTestId("assistant-message").last()).toHaveAttribute("data-done", "");
  expect((await seen()).at(-1)).toBe("Please mail <EMAIL_1>, IBAN <IBAN_1>");
  await expect(input(page)).toHaveValue("");
  await input(page).fill("Call +49 30 1234567 please");
  await input(page).press("Enter");
  await check.getByRole("button", { name: "Send anyway" }).click();
  await expect.poll(async () => (await seen()).at(-1)).toBe("Call +49 30 1234567 please");
  // Eine Recherche geht genauso nach außen und fragt genauso.
  await expect(input(page)).toHaveValue("");
  await input(page).fill("/research who is behind info@example.org");
  await input(page).press("Escape");
  await input(page).press("Enter");
  await expect(check).toContainText("1 sensitive detail");
  await expect(input(page)).toHaveValue("/research who is behind info@example.org");
});

async function citationFlow(page: Page): Promise<string> {
  await openChat(page);
  // Seite mit zwei Blöcken über das Agent-Werkzeug anlegen und die Block-IDs lesen (wie ein Agent es täte).
  const ids = await page.evaluate(async () => {
    const g = globalThis as unknown as { __basedChat: { controller: { o: { backend: { chatTool(n: string, i: unknown): Promise<{ text: string }> } } } }; __basedBrain: { brain: { client: { tool(n: string, i: unknown): Promise<{ text: string }> } } } };
    const created = await g.__basedChat.controller.o.backend.chatTool("create_page", { title: "Trip budget", markdown: "Flights cost 420 euros.\n\nThe hotel is booked until Friday." });
    const page = /id: ([^)]+)\)/.exec(created.text)![1]!;
    const read = await g.__basedBrain.brain.client.tool("read_page_blocks", { page_id: page });
    const blocks = [...read.text.matchAll(/\[block:([^\]]+)\]/g)].map((m) => m[1]!);
    return { page, blocks };
  });
  expect(ids.blocks).toHaveLength(2);
  await useScript(page, [{ text: `Flights cost 420 euros [[block:${ids.blocks[0]}]] and the hotel is booked until Friday [[block:${ids.blocks[1]}]].` }]);
  await input(page).fill("What do I know about the trip budget?");
  await input(page).press("Enter");
  const answer = panel(page).getByTestId("assistant-message").last();
  await expect(answer.getByTestId("citation")).toHaveCount(2);
  await expect(answer).toHaveAttribute("data-done", "");
  await expect(answer.getByTestId("citation").first()).toHaveText("¹");
  await expect(answer.getByTestId("citation-source")).toHaveCount(2);
  await expect(answer.getByText("Sources")).toBeVisible();
  await expect(answer.getByText("[[block:")).toHaveCount(0);
  await answer.getByTestId("citation").nth(1).click();
  await expect(page).toHaveURL(new RegExp(`#page-${ids.page}`));
  await expect(page.getByTestId("cite-flash")).toHaveAttribute("data-block", ids.blocks[1]!);
  await expect(editorBlock(page, ids.blocks[1]!)).toBeInViewport();
  return ids.page;
}

test("workspace answer with sources: the citation jumps to the block", async ({ page }) => {
  await fresh(page);
  await citationFlow(page);
});

test("memory suggestions are saved only after Save", async ({ page }) => {
  await fresh(page);
  await page.evaluate(() => localStorage.setItem("based.brain", JSON.stringify({ v: 1, memories: { suggest: true } })));
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openChat(page);
  await page.evaluate(() => {
    const g = globalThis as unknown as { __basedBrain: { useExtractor(a: string): void } };
    g.__basedBrain.useExtractor(JSON.stringify({ memories: [{ title: "Coffee", type: "Preference", body: "Drinks espresso without sugar." }] }));
  });
  await useScript(page, [{ text: "Got it." }]);
  await input(page).fill("By the way, I always drink espresso without sugar.");
  await input(page).press("Enter");
  const card = panel(page).getByTestId("memory-suggestion");
  await expect(card).toContainText("Remember: Coffee");
  await expect(page.getByRole("treeitem", { name: "Agent Brain" })).toHaveCount(0);
  await card.getByRole("button", { name: "Save" }).click();
  await expect(panel(page).getByTestId("memory-decided")).toHaveText("Saved to memories: Coffee");
  await expect(page.getByRole("treeitem", { name: "Agent Brain" })).toBeVisible();
});

// BSD-163: Löschen des Agent Brain wird verweigert – nicht still, sondern mit Hinweis; die Seite bleibt.
async function refuseTrash(page: Page) {
  await importSkills(page);
  const item = page.getByRole("treeitem", { name: "Agent Brain" });
  await item.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  const notice = page.getByTestId("app-notice");
  await expect(notice).toContainText("“Agent Brain” stays: the Agent Brain (About me, Memories, Skills) can't be moved to the Trash.");
  await expect(item).toBeVisible();
  return notice;
}

test("trashing the Agent Brain shows why it stays", async ({ page }) => {
  await fresh(page);
  const notice = await refuseTrash(page);
  // Er passt in jede Fenstergröße.
  const before = page.viewportSize()!;
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await expect(notice).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize(before);
  // Der Hinweis überdeckt nichts dauerhaft: Dismiss schließt ihn.
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await page.goto("/#trash");
  await expect(page.getByRole("main").getByText("Agent Brain")).toHaveCount(0);
});

// Ein Gedächtnis (28.12.2026): eine klare Entscheidung merkt Based sich sofort und sagt es, mit Undo; die nächste ersetzt sie.
for (const theme of ["light", "dark"] as const) {
  test(`a decision in the chat is remembered at once and can be undone (${theme})`, async ({ page }) => {
    await fresh(page, theme);
    await page.goto("/#prefs-agent-memories");
    await expect(page.getByRole("switch", { name: "Remember what I decide" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Learn how I write" })).not.toBeChecked();
    for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${SHOTS}settings-memories-${theme}-${width}.png` });
    }
    await page.goto("/#home");
    await openChat(page);
    const decide = async (text: string, memory: Record<string, unknown>) => {
      await page.evaluate((m) => (globalThis as unknown as { __basedBrain: { useExtractor(a: string): void } }).__basedBrain.useExtractor(JSON.stringify({ memories: [m] })), memory);
      await useScript(page, [{ text: "Got it." }]);
      await input(page).fill(text);
      await input(page).press("Enter");
    };
    const lines = panel(page).getByTestId("memory-decided");
    await decide("From now on our servers always run at Hetzner.", { title: "Server provider", type: "Decision", body: "Our servers run at Hetzner.", quote: "our servers always run at Hetzner", clear: true });
    await expect(lines).toHaveText("Remembered: Our servers run at Hetzner.");
    await expect(panel(page).getByTestId("memory-suggestion")).toHaveCount(0);
    await decide("No, we use Infomaniak instead.", { title: "Server provider", type: "Decision", body: "Our servers run at Infomaniak, a Swiss provider, because the data should stay in Europe and one bill for mail, calendar and servers is easier.", quote: "we use Infomaniak instead", clear: true, existing: "m1", change: "replaces" });
    await expect(lines.last()).toContainText("Updated memory: Our servers run at Infomaniak");
    for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      await expect(panel(page).getByRole("button", { name: "Undo" }).last()).toBeInViewport({ ratio: 1 });
      // Neben langem Text behält der Knopf seine Beschriftung.
      expect(await panel(page).getByRole("button", { name: "Undo" }).last().evaluate((b) => [b, ...b.querySelectorAll("*")].every((e) => e.scrollWidth <= e.clientWidth || getComputedStyle(e).display === "inline"))).toBe(true);
      await page.screenshot({ path: `${SHOTS}chat-remembered-${theme}-${width}.png` });
    }
    await panel(page).getByRole("button", { name: "Undo" }).last().click();
    await expect(lines.last()).toHaveText("Forgotten: Server provider");
    // Die frühere Entscheidung gilt wieder; sie geht mit der nächsten Nachricht mit.
    const context = await page.evaluate(() => (globalThis as unknown as { __based: { client: { request(m: unknown): Promise<string> } } }).__based.client.request({ type: "brain", action: { op: "chatContext", query: "server" } }));
    expect(context).toContain("Hetzner");
    expect(context).not.toContain("Infomaniak");
  });
}
