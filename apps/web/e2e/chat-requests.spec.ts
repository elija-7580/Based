// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Rückfragen eines Agenten am Server stehen unter seiner Antwort (26.12.2026): einzeln und zusammen zu beantworten, mit
// Seite je Rückfrage. Dazu ruhige Schritte: gleiche Befehle eine Zeile, Rohausgabe erst auf Wunsch.

type Client = {
  agents<T>(a: unknown): Promise<T>;
  chatTool(name: string, input: unknown): Promise<{ text: string }>;
  getState(): { titles: Map<string, string> };
};
type Global = { __based: { client: Client }; __basedChat: { useScript(s: unknown, d?: number): void } };
type Asked = { page: string; request: string; title: string };

const shots = process.env.BASED_SCREENSHOTS === "1";
const box = (page: Page) => page.getByTestId("chat-requests");
const list = (page: Page) => page.getByTestId("chat-requests-pages");
const answer = (page: Page) => page.getByTestId("assistant-message").last();

async function open(page: Page, theme = "light") {
  await page.goto("/");
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
  await page.goto("/#chat");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis && "__based" in globalThis);
}

/** Seiten mit je einer offenen Rückfrage, wie der Server sie für `trash_page` ablegt. */
async function requests(page: Page, titles: string[], tool = "trash_page"): Promise<Asked[]> {
  return page.evaluate(async ([names, name]) => {
    const { client } = (globalThis as unknown as Global).__based;
    const parent = /\(id: ([^)]+)\)/.exec((await client.chatTool("create_page", { title: "Old notes" })).text)![1]!;
    const out: Asked[] = [];
    for (const title of names as string[]) {
      const id = /\(id: ([^)]+)\)/.exec((await client.chatTool("create_page", { title, parent_id: parent })).text)![1]!;
      const run = await client.agents<{ id: string }>({ op: "createRun", data: {
        kind: "request", status: "needsYou", agentID: "Claude", title: `${name === "trash_page" ? "Move to Trash" : "Delete forever"}: “${title}”`,
        approval: { callID: "request", name, arguments: { id } }, requestedBy: { kind: "agent", name: "Claude" },
      } });
      out.push({ page: id, request: run.id, title });
    }
    return out;
  }, [titles, tool] as const);
}

const call = (id: string, name: string, input: unknown, output: string, isError = false) => [
  { event: { type: "toolUse", id, name, input } }, { event: { type: "toolResult", id, output, isError } },
];
const asking = (asked: Asked[], tool = "trash_page") => asked.flatMap((a, i) => call("q" + i, "mcp__based__run_tool", { kind: "other", rawInput: { name: tool, args: { id: a.page } } },
  `Asked the user in Based's inbox (request ${a.request}): “Move to Trash: “${a.title}””. The request waits there until they answer. Nothing was changed yet; it runs when the user allows it. Check with get_run.`));
const command = (id: string, text: string, description: string, output: string, isError = false) =>
  call(id, text, { kind: "execute", rawInput: { command: text, description } }, "```console\n" + output + "\n```", isError);

async function ask(page: Page, script: unknown[], text = "Clean up my old notes") {
  await page.evaluate((s) => (globalThis as unknown as Global).__basedChat.useScript([s]), script);
  await page.getByLabel("Ask Based").fill(text);
  await page.getByLabel("Ask Based").press("Enter");
  await expect(answer(page)).toHaveAttribute("data-done", "");
}
const status = (page: Page, asked: Asked[]) => page.evaluate(async (ids) =>
  (await (globalThis as unknown as Global).__based.client.agents<{ status: string }[]>({ op: "requests", ids })).map((r) => r.status), asked.map((a) => a.request));

const TITLES = ["Packing list 2023", "Garden sketch", "Draft: bike route", "Reading list (old)", "Recipe tests", "Paint colours", "Museum tips", "Moving checklist", "Gift ideas 2022"];
const WORK = [
  ...command("c1", "node scripts/collect.js --all > /tmp/notes.json", "Collect all notes", "412 notes"),
  ...command("c2", "node scripts/check-empty.js /tmp/notes.json", "Find empty notes", "Exit code 1\nnode:internal/modules/cjs/loader:1228\n  throw err;\n  ^\n\nError: Cannot find module '/work/scripts/check-empty.js'\n    at Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)", true),
  ...command("c3", "node -e \"…\" /tmp/notes.json", "Find empty notes", "9 empty notes"),
];

test("mehrere Seiten: Liste mit Haken, Abgewähltes bleibt offen, der Rest geht in den Papierkorb", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES);
  await ask(page, [...asking(asked), { text: "I found 9 empty pages. Nothing has moved yet." }]);

  // Die Bitten stehen unter der Antwort; ihre Schritte erst nach dem Aufklappen.
  await expect(answer(page).getByTestId("tool-card")).toHaveCount(0);
  await answer(page).getByRole("button", { name: /^Show details/ }).click();
  await expect(answer(page).getByTestId("tool-card")).toHaveCount(1);
  await expect(answer(page).getByTestId("tool-card")).toContainText("Asked for approval");
  await expect(answer(page).getByTestId("tool-card")).toContainText("9 times");
  await expect(list(page).getByRole("heading")).toHaveText("Move 9 pages to the Trash?");
  await expect(list(page).getByRole("checkbox")).toHaveCount(6);
  await expect(list(page).getByRole("button", { name: /^(Allow|Deny)/ }), "nichts erlauben, was verdeckt ist").toHaveCount(0);
  await list(page).getByRole("button", { name: "Show all 9 to decide" }).click();
  await expect(list(page).getByRole("checkbox")).toHaveCount(9);
  await expect(list(page).getByText("In Old notes")).toHaveCount(9);
  await expect(list(page).getByRole("button", { name: "Deny all 9" })).toBeVisible();

  await list(page).getByRole("checkbox", { name: "Garden sketch" }).click();
  await expect(list(page).getByText("1 left open")).toBeVisible();
  expect(new Set(await status(page, asked)), "ohne Klick ändert sich nichts").toEqual(new Set(["needsYou"]));
  await list(page).getByRole("button", { name: "Allow 8" }).click();

  await expect(box(page).getByTestId("chat-request-outcome")).toContainText("Move 8 pages to the Trash");
  await expect.poll(() => status(page, asked)).toEqual(TITLES.map((t) => (t === "Garden sketch" ? "needsYou" : "done")));
  // Die letzte steht jetzt als einzelne Freigabe da und lässt sich ablehnen.
  await expect(box(page).getByTestId("chat-request")).toContainText("Garden sketch");
  await box(page).getByRole("button", { name: /^Deny/ }).click();
  await expect.poll(async () => (await status(page, asked))[1]).toBe("cancelled");
  await expect(box(page).getByRole("button")).toHaveCount(0);
});

test("Abgewähltes bleibt nach „Allow“ abgewählt, auch bei einem zweiten Klick", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 5));
  await ask(page, [...asking(asked), { text: "Please decide." }]);
  await list(page).getByRole("checkbox", { name: TITLES[0]! }).click();
  await list(page).getByRole("checkbox", { name: TITLES[1]! }).click();
  await expect(list(page).getByRole("button", { name: "Allow 3" })).toBeEnabled();
  // Klickt in jedem Bild, bis alles steht: Kein Fenster darf die abgewählten treffen.
  await page.evaluate(async () => {
    const until = performance.now() + 2500;
    while (performance.now() < until) {
      [...document.querySelectorAll<HTMLElement>("[data-testid=chat-requests-pages] button")].find((b) => b.textContent?.startsWith("Allow"))?.click();
      await new Promise(requestAnimationFrame);
    }
  });
  expect(await status(page, asked)).toEqual(["needsYou", "needsYou", "done", "done", "done"]);
  await expect(list(page).getByRole("checkbox", { checked: true })).toHaveCount(0);
});

test("ein Doppelklick beantwortet nur eine Rückfrage, und Y trifft nichts außer Sicht", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 4), "delete_forever");
  await ask(page, [...asking(asked, "delete_forever"), { text: "Please decide." }]);
  const waiting = async () => (await status(page, asked)).filter((s) => s === "needsYou").length;
  for (const left of [3, 2]) {
    const deny = box(page).getByTestId("chat-request").first().getByRole("button", { name: /^Deny/ });
    await expect(deny).toBeEnabled();
    await deny.scrollIntoViewIfNeeded();
    const at = (await deny.boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await page.waitForTimeout(300);
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect.poll(waiting).toBe(left);
    await page.waitForTimeout(400);
    expect(await waiting()).toBe(left);
  }
  await ask(page, [{ text: Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n") }], "tell me more");
  await page.getByTestId("chat-messages").evaluate((e) => { e.scrollTop = e.scrollHeight; (document.activeElement as HTMLElement | null)?.blur(); });
  await expect(page.getByTestId("chat-request").first()).not.toBeInViewport();
  await expect(page.locator("[data-testid=chat-request][data-keys]")).toHaveCount(0);
  await page.keyboard.press("y");
  await page.waitForTimeout(400);
  expect(await waiting()).toBe(2);
  // Wieder zu sehen, gilt die Taste.
  await page.getByTestId("chat-request").first().getByRole("button", { name: /^Deny/ }).scrollIntoViewIfNeeded();
  await expect(page.locator("[data-testid=chat-request][data-keys]")).toHaveCount(1);
  await page.keyboard.press("d");
  await expect.poll(waiting).toBe(1);
});

test("der zweite Klick eines Doppelklicks auf „Deny“ öffnet nicht die nachgerückte Seite", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 2), "delete_forever");
  await ask(page, [...asking(asked, "delete_forever"), { text: "Please decide." }]);
  const link = box(page).getByTestId("chat-request").last().getByRole("link");
  const clickable = (a: Element) => { const r = a.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("a") === a; };
  await link.scrollIntoViewIfNeeded();
  await expect.poll(() => link.evaluate(clickable)).toBe(true);
  await expect(box(page).getByRole("button", { name: /^Deny/ }).first()).toBeEnabled();
  // Im selben Bild geprüft, in dem die Antwort dasteht: Der Abstand der Klicks soll nicht am Test hängen.
  expect(await box(page).evaluate(async (section) => {
    [...section.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Deny"))!.click();
    while (!section.querySelector("[data-testid=chat-request-outcome]")) await new Promise(requestAnimationFrame);
    const a = section.querySelector("[data-testid=chat-request] a")!, r = a.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("a") === a;
  })).toBe(false);
  await expect.poll(() => link.evaluate(clickable)).toBe(true);
});

test("die Freigabe sagt, wer fragt, wo eine Zeile liegt und was endgültig ist", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 2));
  const row = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as Global).__based;
    const id = (text: string) => /\(id: ([^)]+)\)/.exec(text)![1]!;
    const db = /^Created database (\S+)/.exec((await client.chatTool("create_database", { title: "Seed box" })).text)![1]!;
    const page = id((await client.chatTool("add_row", { id: db, title: "Row one" })).text);
    const run = await client.agents<{ id: string }>({ op: "createRun", data: { kind: "request", status: "needsYou", agentID: "Claude", title: "Move to Trash: “Row one”",
      approval: { callID: "request", name: "trash_page", arguments: { id: page } }, requestedBy: { kind: "agent", name: "Claude" } } });
    return { page, request: run.id, title: "Row one" };
  });
  const [gone] = await requests(page, ["Old plan"], "delete_forever");
  await ask(page, [...asking([...asked, row, gone!]), { text: "Please decide." }]);
  await expect(list(page)).toContainText("Asked by Claude.");
  await expect(list(page)).toContainText("In Seed box");
  await expect(list(page)).not.toContainText("Top level");
  await expect(box(page).getByTestId("chat-request")).toContainText("Claude asks: Delete forever: “Old plan”");
  await expect(box(page).getByTestId("chat-request")).toContainText("It can't be restored from the Trash.");
});

test("endgültiges Löschen gibt es nur einzeln, und nur die letzte Antwort zeigt eine Rückfrage", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 2), "delete_forever");
  await ask(page, [...asking(asked, "delete_forever"), { text: "Please decide." }]);
  await expect(list(page)).toHaveCount(0);
  await expect(box(page).getByTestId("chat-request")).toHaveCount(2);
  await ask(page, [...call("again", "mcp__based__delete_forever", { kind: "other", rawInput: { id: asked[0]!.page } }, `Already asked (request ${asked[0]!.request}); the request is still pending. Check with get_run.`), { text: "Still waiting for you." }], "and now?");
  await expect(page.getByTestId("chat-request")).toHaveCount(2);
  await expect(answer(page).getByTestId("chat-request")).toHaveCount(1);
});

test("der Agent kann Rückfragen nicht selbst beantworten und solange er arbeitet, stehen keine Knöpfe da", async ({ page }) => {
  await open(page);
  const asked = await requests(page, TITLES.slice(0, 3));
  await page.evaluate((s) => (globalThis as unknown as Global).__basedChat.useScript([s], 400), [...asking(asked), { text: "One word after the other until it is done and finished for good." }]);
  await page.getByLabel("Ask Based").fill("Clean up");
  await page.getByLabel("Ask Based").press("Enter");
  await expect(page.getByText("3 requests need your OK.")).toBeVisible({ timeout: 15_000 });
  await expect(list(page)).toHaveCount(0);
  await expect(list(page)).toBeVisible({ timeout: 30_000 });
  expect(await status(page, asked)).toEqual(["needsYou", "needsYou", "needsYou"]);
});

test("Befehle: eine Zeile, ruhig, die Rohausgabe erst auf Wunsch", async ({ page }) => {
  await open(page);
  await ask(page, [...WORK, { text: "I found 9 empty notes." }]);
  const step = answer(page).getByTestId("tool-card").first();
  await expect(answer(page).getByTestId("tool-card"), "#690: eingeklappt ist es eine Zeile").toHaveCount(0);
  // Der zweite Versuch zum selben Zweck gelang: Eingeklappt ist das kein Fehler mehr, aber auch nicht verschwiegen.
  await expect(answer(page).getByTestId("chat-activity")).toContainText("3 commands");
  await expect(answer(page).getByTestId("chat-activity")).toContainText("1 retried");
  await expect(answer(page).getByTestId("chat-activity")).not.toContainText("didn’t work");
  await answer(page).getByRole("button", { name: /^Show details/ }).click();
  await expect(answer(page).getByTestId("tool-card")).toHaveCount(1);
  await expect(step).toContainText("Run command");
  await expect(step).toContainText("3 times");
  await expect(step).toContainText("1 didn’t work");
  await expect(answer(page)).not.toContainText("Exit code 1");
  await step.getByRole("button", { name: "Show step details" }).click();
  await expect(step.getByTestId("tool-card")).toHaveCount(3);
  await expect(step.getByTestId("tool-card").nth(1)).toContainText("Find empty notes");
  await step.getByTestId("tool-card").nth(1).getByRole("button", { name: "Show step details" }).click();
  await expect(step).toContainText("node scripts/check-empty.js /tmp/notes.json");
  await expect(step).toContainText("Exit code 1");
  await expect(step).not.toContainText("```");
});

test("Ein Befehl, den kein späterer Versuch nachholt, bleibt eingeklappt als Fehler zu sehen", async ({ page }) => {
  await open(page);
  await ask(page, [...WORK.slice(0, -2), { text: "I could not check the notes." }]);
  await expect(answer(page).getByTestId("chat-activity")).toContainText("2 commands");
  await expect(answer(page).getByTestId("chat-activity")).toContainText("1 didn’t work");
});

test("Am Telefon kürzt „1 retried“ nicht, was getan wurde, sondern steht darunter", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const look = [1, 2, 3].flatMap((i) => [
    ...call(`r${i}`, "mcp__based__read_page", { kind: "other", rawInput: { page_id: `p${i}` } }, "ok"),
    ...call(`s${i}`, "mcp__based__search", { kind: "other", rawInput: { query: `q${i}` } }, "ok"),
  ]);
  await ask(page, [...look, ...WORK, { text: "Everything fits the week." }]);
  const line = answer(page).getByTestId("chat-activity");
  const phrase = line.getByText("Read 3 pages, 3 searches, 3 commands", { exact: true });
  await expect(phrase).toBeVisible();
  expect(await phrase.evaluate((el) => el.scrollWidth - el.clientWidth), "nichts abgeschnitten").toBeLessThanOrEqual(0);
  const [text, note] = [await phrase.boundingBox(), await line.getByText("1 retried", { exact: true }).boundingBox()];
  expect(note!.y, "eigene Zeile").toBeGreaterThanOrEqual(text!.y + text!.height);
  expect(Math.abs(note!.x - text!.x), "an der Kante des Textes").toBeLessThanOrEqual(1);
});

const LONG_TITLE = "Watering plan for the raised beds behind the greenhouse including the rainwater tank maintenance contract";

test("Schmal bleibt neben einem langen Seitennamen stehen, was getan wurde", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const id = await page.evaluate(async (title) => /\(id: ([^)]+)\)/.exec((await (globalThis as unknown as Global).__based.client.chatTool("create_page", { title })).text)![1]!, LONG_TITLE);
  await ask(page, [{ tool: "read_page", input: { page_id: id } }, { text: "Two beds have no watering slot yet." }]);
  const activity = answer(page).getByTestId("chat-activity");
  await expect(activity).toContainText(LONG_TITLE);
  const word = activity.getByRole("button", { name: /^Show details/ }).getByText("Read page", { exact: true }).last();
  await expect(word).toBeInViewport({ ratio: 1 });
  await expect.poll(() => word.evaluate((el) => {
    const own = el.getBoundingClientRect(), button = el.closest("button")!.getBoundingClientRect(), name = el.closest("section")!.querySelector(".chat-step-target")!.getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth + 1 && own.right <= button.right + 1 && name.left >= button.right && name.right <= innerWidth;
  }), "das Verb steht ganz da, gekürzt wird der Name").toBe(true);
});

test("Eine Freigabe nennt ihren Titel einmal und die fertige Antwort, was gemacht wurde", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  await page.evaluate((s) => (globalThis as unknown as Global).__basedChat.useScript([s]), [
    { tool: "search", input: { query: "garden" } }, { tool: "search", input: { query: "watering" } }, { tool: "create_page", input: { title: "Garden week" } }, { text: "Your page is ready." }]);
  await page.getByLabel("Ask Based").fill("Plan the garden");
  await page.getByLabel("Ask Based").press("Enter");
  const approval = answer(page).getByTestId("chat-approval");
  await expect(approval).toContainText("Based wants to create page “Garden week”.");
  await expect(approval.getByRole("button", { name: /^Allow/ })).toBeEnabled();
  expect((await answer(page).innerText()).split("Garden week").length - 1).toBe(1);
  await approval.getByRole("button", { name: /^Allow/ }).click();
  await expect(answer(page)).toHaveAttribute("data-done", "");
  await expect(answer(page).getByTestId("chat-activity")).toContainText("2 searches");
  await expect(answer(page).getByTestId("chat-activity")).not.toContainText("steps");
  const made = answer(page).getByTestId("tool-card").last();
  await expect(made.getByRole("button", { name: /^Undo/ })).toBeVisible();
  expect(await made.locator(".chat-step-target").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "auch neben Open und Undo steht der Name ganz da").toBe(true);
});

for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) for (const theme of ["light", "dark"]) {
  test(`Freigaben und Schritte passen (${width}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme);
    const asked = await requests(page, TITLES);
    await ask(page, [...WORK, ...asking(asked), { text: "I found **9 empty pages** in Old notes. Nothing has moved yet." }]);
    await expect(list(page)).toBeVisible();
    const scroll = page.getByTestId("chat-messages");
    const allow = list(page).getByRole("button", { name: "Show all 9 to decide" });
    await expect(allow).toBeInViewport({ ratio: 1 });
    expect(await scroll.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    // Die Bildlaufleiste liegt am Rand der Fläche, nicht mitten im Fenster.
    const [edge, main] = [await scroll.boundingBox(), await page.locator(".chat-main").boundingBox()];
    expect(Math.abs(edge!.x + edge!.width - main!.x - main!.width)).toBeLessThanOrEqual(1);
    // Verlauf und Eingabefeld stehen in derselben Spalte.
    const [text, field] = [await answer(page).boundingBox(), await page.locator(".chat-composer").boundingBox()];
    expect(text!.x).toBeGreaterThanOrEqual(field!.x);
    expect(text!.x + text!.width).toBeLessThanOrEqual(field!.x + field!.width + 1);
    if (shots) await page.screenshot({ path: `test-results/screens/web-chat-requests-${theme}-${width}.png` });
  });
}
