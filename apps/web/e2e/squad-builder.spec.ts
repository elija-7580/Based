// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";
import { reviewShots } from "./reviewShots.js";

// Squads grafisch und mit Vorschlägen (Elija 25.12.2026: „wo kann ich hier agents hinzufügen?“, „deutlich automatischer
// mit suggestions erstellen lassen und grafisch herumschieben“). Fotos mit BASED_SCREENSHOTS=1.

const action = <T = { id: string }>(page: Page, query: unknown) => page.evaluate((q) =>
  (globalThis as unknown as { __based: { client: { agents(q: unknown): Promise<unknown> } } }).__based.client.agents(q), query) as Promise<T>;
type Snap = { agents: { id: string; name: string }[]; squads: { id: string; name: string; data: { leaderID: string; memberIDs: string[] } }[] };
const MAIN = "00000000-0000-4000-8000-0000000a6e17";
/** Squads mit Namen statt Kennungen, wie sie gespeichert sind. */
const stored = async (page: Page) => {
  const s = await action<Snap>(page, { op: "snapshot" });
  const name = (id: string) => s.agents.find((a) => a.id === id)?.name ?? "Main agent";
  return Object.fromEntries(s.squads.map((q) => [q.name, [name(q.data.leaderID), ...q.data.memberIDs.map(name)]]));
};

async function open(page: Page, theme = "light") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team-squads");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
}

/** Mit der Maus ziehen: an der Karte greifen (oben links, nicht auf einem Knopf), am Ziel an `at` (Anteil der Breite) loslassen. */
async function drag(page: Page, from: Locator, to: Locator, at = 0.5, drop = true) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + 14, a.y + 14);
  await page.mouse.down();
  await page.mouse.move(a.x + 30, a.y + 24, { steps: 3 });
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + b.width * at, b.y + b.height / 2, { steps: 8 });
  if (drop) await page.mouse.up();
}

for (const theme of ["light", "dark"]) test(`Squad bauen: Vorschläge, neuer Agent und Ziehen im Editor (${theme})`, async ({ page }) => {
  await open(page, theme);
  const main = await action(page, { op: "createSquad", input: { name: "Publit Development", leaderID: MAIN, memberIDs: [], instructions: "Developing Publit autonomously." } });
  expect(main.id).toBeTruthy();
  await page.getByRole("button", { name: "Edit Publit Development" }).click();
  const form = page.getByTestId("team-squad-editor");
  const seats = form.getByTestId("squad-seats"), row = seats.locator('[data-seat-drop="member"]');
  await expect(form.getByTestId("squad-suggestions").getByRole("listitem", { name: "Developer" })).toBeVisible();
  await reviewShots(page, "squad-editor-empty", theme);
  await page.setViewportSize({ width: 1280, height: 820 });

  // Vorschlag hineinziehen, einen mit „Add“; auf die Leitung gezogen übernimmt der Agent sie.
  await drag(page, form.getByTestId("squad-suggestions").getByRole("listitem", { name: "Developer" }), row, 0.5, false);
  await expect(row).toHaveAttribute("data-drop", "inside");
  await page.mouse.up();
  await expect(row.getByRole("group")).toHaveCount(1);
  await form.getByRole("button", { name: "Add Reviewer" }).click();
  await drag(page, form.getByTestId("squad-suggestions").getByRole("listitem", { name: "Project coordinator" }), seats.getByRole("group", { name: "Main agent, lead" }));
  await expect(seats.getByRole("group", { name: "Project coordinator, lead" })).toBeVisible();
  // Wer die Leitung abgibt, bleibt im Squad, auch der Hauptagent (Astra, 26.12.2026)
  // Umsortieren: Reviewer vor Developer; Esc bricht einen Zug ab, ohne das Formular zu schließen.
  await drag(page, row.getByRole("group", { name: "Reviewer" }), row.getByRole("group", { name: "Developer" }), 0.1);
  await expect(row.getByRole("group")).toHaveText([/^Main agent/, /^Reviewer/, /^Developer/]);
  await drag(page, row.getByRole("group", { name: "Reviewer" }), row.getByRole("group", { name: "Developer" }), 0.9, false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(form).toBeVisible();
  await expect(row.getByRole("group")).toHaveText([/^Main agent/, /^Reviewer/, /^Developer/]);

  // Neuer Agent gleich hier; ohne Namen speichert es nicht.
  await form.getByRole("button", { name: "New agent" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toContainText("Give the agent a name.");
  await form.getByRole("textbox", { name: /^Agent/ }).fill("Release helper");
  await form.getByRole("textbox", { name: /^Role/ }).fill("Prepares release notes and checks the build before every release");
  await expect(row.getByRole("group", { name: "Release helper" })).toBeVisible();
  await reviewShots(page, "squad-editor", theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  expect(await stored(page)).toEqual({ "Publit Development": ["Main agent"] });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  expect(await stored(page)).toEqual({ "Publit Development": ["Project coordinator", "Main agent", "Reviewer", "Developer", "Release helper"] });

  // Ein ⌘Z nimmt Squad und neue Agenten zusammen zurück.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page)).toEqual({ "Publit Development": ["Main agent"] });
  expect((await action<Snap>(page, { op: "snapshot" })).agents).toEqual([]);
});

for (const theme of ["light", "dark"]) test(`Squads-Seite: Agenten zwischen Squads ziehen, Menü und Undo (${theme})`, async ({ page }) => {
  await open(page, theme);
  const ids: string[] = [];
  for (const [name, role] of [["Ada", "Plans the work"], ["Ben", "Writes code"], ["Cleo", "Reviews changes"]]) ids.push((await action(page, { op: "createAgent", input: { name, role } })).id);
  await action(page, { op: "createSquad", input: { name: "Alpha", leaderID: ids[0], memberIDs: [ids[1], ids[2]] } });
  await action(page, { op: "createSquad", input: { name: "Beta", leaderID: MAIN, memberIDs: [] } });
  const alpha = page.getByRole("region", { name: "Alpha at work" }), beta = page.getByRole("region", { name: "Beta at work" });
  const card = (squad: Locator, name: string) => squad.locator(".squad-node").filter({ hasText: name });
  await expect(alpha.getByTestId("squad-member")).toHaveCount(2);
  await reviewShots(page, "squads-board", theme);
  await page.setViewportSize({ width: 1280, height: 1100 });

  // Aus der Liste kommt der Agent dazu und bleibt, wo er ist.
  await drag(page, page.getByTestId("squad-tray").getByRole("listitem").filter({ hasText: "Ben" }), beta.getByText("No members yet."));
  await expect.poll(() => stored(page)).toEqual({ Alpha: ["Ada", "Ben", "Cleo"], Beta: ["Main agent", "Ben"] });
  // Von Squad zu Squad zieht er um.
  await drag(page, card(alpha, "Cleo"), card(beta, "Ben"), 0.9, false);
  await expect(beta.getByTestId("squad-member")).toHaveAttribute("data-drop", "after");
  if (theme === "light" && process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/review-2026-12-14/squads-board-drag-light-1280.png" });
  await page.mouse.up();
  await expect.poll(() => stored(page)).toEqual({ Alpha: ["Ada", "Ben"], Beta: ["Main agent", "Ben", "Cleo"] });
  // Auf die Leitung: Tausch. Der Klick am Ende des Zugs öffnet nichts.
  await drag(page, card(alpha, "Ben"), card(alpha, "Ada"), 0.5, false);
  await expect(card(alpha, "Ada")).toHaveAttribute("data-drop", "inside");
  // Der Rahmen zeigt das Ziel, auch unter dem Zeiger und egal in welcher Reihenfolge die Stile geladen wurden (team.css zuletzt).
  const ink = await page.evaluate(() => {
    for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="/team-"]')) document.head.append(link.cloneNode());
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: "color: var(--ink-2)" }));
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="/team-"]')].filter((l) => l.sheet).length)).toBeGreaterThan(1);
  await expect(card(alpha, "Ada")).toHaveCSS("border-top-color", ink);
  await page.mouse.up();
  await expect.poll(() => stored(page)).toMatchObject({ Alpha: ["Ben", "Ada"] });
  await expect(page).toHaveURL(/#team-squads$/);
  // Zurück in die Liste nimmt ihn heraus, Undo holt ihn wieder.
  await drag(page, card(alpha, "Ada"), page.getByTestId("squad-tray"));
  await expect.poll(() => stored(page)).toMatchObject({ Alpha: ["Ben"] });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page)).toMatchObject({ Alpha: ["Ben", "Ada"] });

  // Dasselbe ohne Ziehen: Menü der Karte und „Add agent“ mit Vorschlägen.
  await beta.getByRole("button", { name: "More for Cleo" }).click();
  await page.getByRole("menuitem", { name: "Move left" }).click();
  await expect.poll(() => stored(page)).toMatchObject({ Beta: ["Main agent", "Cleo", "Ben"] });
  await beta.getByRole("button", { name: "Add agent" }).click();
  await page.getByRole("menuitem", { name: /^Researcher/ }).click();
  await expect.poll(() => stored(page)).toMatchObject({ Beta: ["Main agent", "Cleo", "Ben", "Researcher"] });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("Fertiger Squad: mit einem Klick anlegen oder erst ansehen", async ({ page }) => {
  await open(page);
  const ideas = page.getByTestId("squad-ideas");
  await expect(ideas.getByRole("listitem")).toHaveCount(3);
  await reviewShots(page, "squads-empty", "light");
  await page.setViewportSize({ width: 1280, height: 820 });
  await ideas.getByRole("button", { name: "Create Mail and calendar" }).click();
  await expect.poll(() => stored(page)).toEqual({ "Mail and calendar": ["Inbox editor", "Scheduling assistant", "Meeting follow-up"] });
  await expect(ideas.getByRole("listitem", { name: "Mail and calendar" })).toHaveCount(0);
  await ideas.getByRole("button", { name: "Review Research and writing" }).click();
  const form = page.getByTestId("team-squad-editor");
  await expect(form.getByLabel("Name")).toHaveValue("Research and writing");
  await expect(form.getByTestId("squad-seat")).toHaveCount(3);
  await form.getByRole("button", { name: "Cancel" }).click();
  expect(Object.keys(await stored(page))).toEqual(["Mail and calendar"]);
});

test("„Draft with AI“ füllt den Entwurf, gespeichert wird erst mit Create", async ({ page }) => {
  let sent = "";
  await page.addInitScript(() => localStorage.setItem("based.ai", JSON.stringify({ model: "ollama/Mock Local", providers: { ollama: { baseURL: "http://localhost:11434/v1", models: ["Mock Local"] } } })));
  await page.route("http://localhost:11434/**", async (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { data: [{ id: "Mock Local" }], models: [] }, headers: { "access-control-allow-origin": "*" } });
    sent = route.request().postData() ?? "";
    const content = JSON.stringify({ name: "Publit", how: "Small steps.", lead: "Planner", agents: [{ name: "Tester", role: "Tests each build", instructions: "Run the checks." }, { name: "Planner", role: "Splits the work", instructions: "Plan first." }, { name: "Ada" }] });
    await route.fulfill({ contentType: "text/event-stream", headers: { "access-control-allow-origin": "*" }, body: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n` });
  });
  await open(page);
  await action(page, { op: "createAgent", input: { name: "Ada", role: "Edits", instructions: "private notes" } });
  await page.getByTestId("team-squads-empty").getByRole("button", { name: /^New squad/ }).click();
  const form = page.getByTestId("team-squad-editor");
  const draft = form.getByRole("button", { name: "Draft with AI" });
  await expect(draft).toBeDisabled();
  await form.getByRole("textbox", { name: /How this squad works/ }).fill("Build Publit");
  await draft.click();
  await expect(form.getByRole("group", { name: "Planner, lead" })).toBeVisible();
  await expect(form.getByTestId("squad-seat")).toHaveCount(3);
  await expect(form.getByLabel("Name")).toHaveValue("Publit");
  expect(sent).toContain("Ada");
  expect(sent).not.toContain("private notes");
  expect(await stored(page)).toEqual({});
  await form.getByRole("button", { name: "Undo draft" }).click();
  await expect(form.getByTestId("squad-seat")).toHaveCount(1);
  await draft.click();
  await form.getByRole("button", { name: "Create squad" }).click();
  await expect.poll(() => stored(page)).toEqual({ Publit: ["Planner", "Tester", "Ada"] });
});
