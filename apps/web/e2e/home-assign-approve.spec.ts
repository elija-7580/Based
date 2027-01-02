// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Abnahme Runde 2 (22.12.2026), B4 und A9:
//   · Eine Aufgabe lässt sich in der Vorschau auf Home einem Agenten oder Squad geben („Assign“, Taste W) und wieder
//     nehmen, ohne Home zu verlassen; der Lauf steht danach gewählt in der Liste.
//   · A (Allow) und D (Deny) gelten für die Freigabe, die in der Vorschau steht, egal wo der Fokus liegt: in der
//     Liste, auf einem Knopf der Vorschau, auf body oder der Fläche, nach einem Dialog, nach „zurück“. Nie beim
//     Schreiben, nie hinter einem Menü oder Dialog, nie für eine Freigabe, die nicht gezeigt wird.
// Scripted-Planer und -Agent (`__basedTasks`), ohne Netz.

type Hooks = { __basedTasks: Record<string, (...x: unknown[]) => unknown>; __based: { client: { agents(a: unknown): Promise<unknown> } } };
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as Hooks).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const agents = <T,>(page: Page, action: unknown) => page.evaluate((a) => (globalThis as unknown as Hooks).__based.client.agents(a), action) as Promise<T>;

// Über den Hash, nicht über „/“: ein Neuladen verliert in WebKit ohne dauerhaftes Profil die eben angelegten Daten.
async function openHome(page: Page) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("home")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

const field = (page: Page) => page.getByLabel("Tell Based", { exact: true });
const group = (page: Page, id: string) => page.locator(`[data-testid=home-group][data-group=${id}]`);
const preview = (page: Page) => page.getByTestId("home-preview");
const approval = (page: Page) => page.getByTestId("home-approval");
const needs = (page: Page, text: string) => group(page, "needs").getByTestId("home-row").filter({ hasText: text });
const finished = (page: Page, text: string) => group(page, "finished").getByTestId("home-row").filter({ hasText: text });

const WRITE = (title: string, wait = 200) => [{ wait }, { tool: "create_page", input: { title, markdown: "Automerge, Yjs, Loro." } }, { text: `Wrote ${title}.` }];

/** Ein Unteragent will eine Seite anlegen: die Freigabe steht unter „Needs you“ und ist gewählt. */
async function waitingApproval(page: Page, request = "Research open-source sync engines for Publit project", title = "Sync engines compared") {
  await hook(page, "useRules", 0);
  await hook(page, "useAgentScript", WRITE(title));
  await field(page).fill(request);
  await field(page).press("Enter");
  const row = needs(page, request.split(" ").slice(1, 4).join(" "));
  await expect(row).toHaveAttribute("data-kind", "approval", { timeout: 15_000 });
  await row.click();
  await expect(approval(page)).toBeVisible();
  return row;
}

const allowed = async (page: Page) => {
  await expect(group(page, "needs")).toHaveCount(0, { timeout: 10_000 });
  await expect(finished(page, "sync engines")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("navigation").getByText("Sync engines compared")).toBeVisible();
};

/** Wohin der Fokus vor dem Tastendruck gelegt wird. */
const FOCUS: Record<string, (page: Page) => Promise<unknown>> = {
  "in der Liste": (page) => page.getByTestId("home-list").focus(),
  "auf der Überschrift der Vorschau": (page) => preview(page).getByRole("heading", { level: 2 }).focus(),
  "auf einem Knopf der Vorschau (Details)": (page) => preview(page).getByRole("button", { name: "Details" }).focus(),
  "auf dem Knopf Deny": (page) => approval(page).getByRole("button", { name: /^Deny/ }).focus(),
  "auf body nach einem Klick ins Leere": async (page) => {
    await preview(page).getByTestId("approval-details").click();
    await expect.poll(() => page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.matches("main .panel"))).toBe(true);
  },
  "auf der Fläche (Fokus aufgefangen)": (page) => page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("main .panel")!;
    panel.tabIndex = -1;
    panel.focus();
  }),
  "nach einem geschlossenen Dialog (Fokus auf More im Kopf)": async (page) => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /Customize this page/ }).click();
    const dialog = page.getByRole("form", { name: "Customize this page" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
  },
  "nach Details und zurück": async (page) => {
    await preview(page).getByRole("button", { name: "Details" }).click();
    await expect(page.getByTestId("run-row")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("home")).toBeVisible();
    await needs(page, "sync engines").click();
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).focus();
  },
};

for (const [where, focus] of Object.entries(FOCUS)) {
  test(`Y erlaubt die gezeigte Freigabe, Fokus ${where}`, async ({ page }) => {
    await openHome(page);
    await waitingApproval(page);
    await focus(page);
    await expect(approval(page)).toBeVisible();
    await page.keyboard.press("y");
    await allowed(page);
  });
}

for (const where of ["in der Liste", "auf einem Knopf der Vorschau (Details)", "auf der Fläche (Fokus aufgefangen)", "nach einem geschlossenen Dialog (Fokus auf More im Kopf)"]) {
  test(`D lehnt die gezeigte Freigabe ab, Fokus ${where}`, async ({ page }) => {
    await openHome(page);
    await waitingApproval(page);
    await FOCUS[where]!(page);
    await page.keyboard.press("d");
    await expect(group(page, "needs")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByRole("navigation").getByText("Sync engines compared")).toHaveCount(0);
    const runs = await agents<{ data: { status: string; kind: string } }[]>(page, { op: "runs" });
    expect(runs.filter((r) => r.data.kind === "subagent").map((r) => r.data.status)).not.toContain("needsYou");
  });
}

test("a und d im Eingabefeld, hinter einem Menü und in einem Dialog entscheiden nichts", async ({ page }) => {
  await openHome(page);
  await waitingApproval(page);
  // Schreiben: die Buchstaben stehen im Feld, die Freigabe wartet weiter
  await field(page).click();
  await page.keyboard.type("add a draft and a date");
  await expect(field(page)).toHaveValue("add a draft and a date");
  await expect(approval(page)).toBeVisible();
  await field(page).fill("");
  // offenes Menü
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /Customize this page/ })).toBeVisible();
  await page.keyboard.press("y");
  await page.keyboard.press("d");
  // Auch bei offenem Menü und Fokus noch am Knopf (so kurz nach dem Klick in WebKit) entscheidet keine Taste.
  await page.getByRole("button", { name: "More", exact: true }).evaluate((el: HTMLElement) => el.focus());
  await expect(page.getByRole("menuitem", { name: /Customize this page/ })).toBeVisible();
  await page.keyboard.press("y");
  await page.keyboard.press("d");
  await page.keyboard.press("Escape");
  await expect(approval(page)).toBeVisible();
  // offener Dialog
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Customize this page/ }).click();
  const dialog = page.getByRole("form", { name: "Customize this page" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("y");
  await page.keyboard.press("d");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(approval(page)).toBeVisible();
  const runs = await agents<{ data: { status: string; kind: string } }[]>(page, { op: "runs" });
  expect(runs.filter((r) => r.data.kind === "subagent").map((r) => r.data.status)).toEqual(["needsYou"]);
  // Vorschau zu: die Zeile unter „Needs you“ zeigt Deny D und Allow A selbst, D lehnt dort ab
  await page.keyboard.press("Escape");
  await expect(preview(page)).toHaveCount(0);
  await expect(needs(page, "sync engines").getByRole("button", { name: /^Deny/ })).toBeVisible();
  await page.keyboard.press("d");
  await expect(group(page, "needs")).toHaveCount(0, { timeout: 10_000 });
});

test("Zwei Freigaben warten: Y gilt der gezeigten, die andere wartet weiter", async ({ page }) => {
  await openHome(page);
  await waitingApproval(page);
  await page.keyboard.press("Escape");
  await hook(page, "useAgentScript", WRITE("Calendar APIs compared"));
  await field(page).fill("Research calendar APIs for Publit project");
  await field(page).press("Enter");
  const second = needs(page, "calendar APIs");
  await expect(second).toHaveAttribute("data-kind", "approval", { timeout: 15_000 });
  await expect(group(page, "needs").getByTestId("home-row")).toHaveCount(2);
  // Am Titel geöffnet: die Zeile verschwindet dabei, der Fokus darf nicht ins Eingabefeld springen.
  await second.locator(".based-approval-title").click();
  await expect(preview(page).getByTestId("approval-details")).toContainText("Calendar APIs compared");
  await expect(field(page)).not.toBeFocused();
  // Doppelt gedrückt: das zweite A trifft nicht die andere Freigabe, die danach unter „Needs you“ steht.
  await page.keyboard.press("y");
  await page.keyboard.press("y");
  await expect(page.getByRole("navigation").getByText("Calendar APIs compared")).toBeVisible({ timeout: 15_000 });
  await expect(needs(page, "sync engines")).toBeVisible();
  // Nur Freigaben zählen: das fertige Ergebnis steht kurz darauf als „review results“ daneben.
  await expect(group(page, "needs").locator('[data-testid=home-row][data-kind=approval]')).toHaveCount(1);
  await page.waitForTimeout(1200);
  await expect(page.getByRole("navigation").getByText("Sync engines compared")).toHaveCount(0);
  // Sie steht mit Deny D und Allow A in der Zeile; ein neues A gilt ihr.
  await expect(needs(page, "sync engines").getByRole("button", { name: /^Allow/ })).toBeVisible();
  await expect(field(page)).not.toBeFocused();
  await page.keyboard.press("y");
  await expect(page.getByRole("navigation").getByText("Sync engines compared")).toBeVisible({ timeout: 15_000 });
  // Danach warten nur noch die Ergebnisse auf einen Blick, keine Freigabe
  await expect(group(page, "needs").getByRole("button", { name: /^Allow/ })).toHaveCount(0);
});

// MARK: Zuweisen in der Vorschau (B4)

const tracker = (page: Page) => page.getByTestId("tasks-tracker");
async function addTasks(page: Page, ...titles: string[]) {
  await page.goto("/#tasks");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(tracker(page)).toBeVisible();
  const ids: string[] = [];
  for (const title of titles) {
    await tracker(page).getByRole("button", { name: "New", exact: true }).last().click();
    await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    const row = tracker(page).getByRole("row").filter({ hasText: title });
    await expect(row).toBeVisible();
    await page.keyboard.press("Escape");
    ids.push((await row.getAttribute("data-row-id"))!);
  }
  return ids;
}
type Run = { id: string; data: { taskRowID?: string; status: string; agentID?: string; assignee?: string } };
const taskRuns = async (page: Page, rowID: string) => (await agents<Run[]>(page, { op: "runs" })).filter((r) => r.data.taskRowID === rowID);
const assignees = (page: Page, rowID: string) => agents<{ assignable: boolean; assignees: string[] }>(page, { op: "taskAssignees", rowID });
const assignButton = (page: Page) => preview(page).getByTestId("home-preview-assign").getByRole("button");
const toast = (page: Page) => page.getByTestId("home-toast");

test("Assign in der Vorschau mit der Maus: Agent wählen, der Lauf steht gewählt und endet, ohne Home zu verlassen", async ({ page }) => {
  const [rowID] = await addTasks(page, "Compare calendar APIs");
  const researcher = await agents<{ id: string }>(page, { op: "createAgent", input: { name: "Researcher" } });
  await agents(page, { op: "createSquad", input: { name: "Editorial", leaderID: researcher.id, memberIDs: [] } });
  await openHome(page);
  await hook(page, "useAgentScript", [{ wait: 1500 }, { text: "CalDAV fits best." }]);
  await group(page, "open").getByTestId("home-row").filter({ hasText: "Compare calendar APIs" }).click();
  await expect(preview(page)).toHaveAttribute("data-kind", "due");
  await expect(preview(page).getByTestId("home-preview-assignee")).toHaveCount(0);
  // Die Taste steht am Knopf selbst
  await expect(assignButton(page)).toHaveText(/Assign\s*A/);
  await expect(page.getByTestId("home-keys")).toContainText(/A\s*assign/);
  await assignButton(page).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^Main agent/, /^Researcher/, /^Editorial\s*Squad/]);
  await page.getByRole("menuitem", { name: /^Researcher/ }).click();
  await expect(toast(page)).toContainText("Assigned to Researcher");
  // Der Lauf steht gewählt unter „In progress“: Zuständiger, Stand und der Weg zur Aufgabe
  await expect(preview(page)).toHaveAttribute("data-kind", /queued|running/);
  await expect(preview(page).getByTestId("home-preview-assignee")).toContainText(/Assigned to Researcher · (Queued|Running|Working)/i);
  await expect(preview(page).getByRole("button", { name: "Open task" })).toBeVisible();
  await expect(page.getByTestId("home-row").and(page.locator("[aria-selected=true]"))).toContainText("Compare calendar APIs");
  expect(await assignees(page, rowID!)).toEqual({ assignable: true, assignees: ["agent:" + researcher.id] });
  const runs = await taskRuns(page, rowID!);
  expect(runs).toHaveLength(1);
  expect(runs[0]!.data.agentID).toBe(researcher.id);
  // … und bleibt gewählt, bis das Ergebnis da ist
  await expect(preview(page)).toHaveAttribute("data-kind", "finished", { timeout: 20_000 });
  await expect(preview(page)).toContainText("CalDAV fits best.");
  await expect(preview(page).getByTestId("home-preview-assignee")).toContainText("Assigned to Researcher");
  await expect(page.getByTestId("home")).toBeVisible();
  expect(new URL(page.url()).hash).toMatch(/^(#home)?$/);
  // im Menü steht, wer schon zuständig ist
  await assignButton(page).click();
  await expect(page.getByRole("menuitem", { name: /^Researcher/ })).toContainText("Assigned");
  await expect(page.getByRole("menuitem", { name: "Unassign" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Assign mit der Taste A, aus jedem Fokus außer beim Schreiben; Unassign beendet den Lauf", async ({ page }) => {
  const [rowID] = await addTasks(page, "Draft the launch post");
  await openHome(page);
  await hook(page, "useAgentScript", [{ wait: 20_000 }, { text: "Done." }]);
  await group(page, "open").getByTestId("home-row").filter({ hasText: "Draft the launch post" }).click();
  await expect(assignButton(page)).toBeVisible();
  // beim Schreiben ist W ein Buchstabe
  await field(page).click();
  await page.keyboard.type("who wrote this");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await field(page).fill("");
  // Fokus auf einem anderen Knopf der Vorschau: W öffnet das Menü, Pfeile und Enter wählen
  await preview(page).getByRole("button", { name: /^Mark done/ }).focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("menuitem", { name: /^Main agent/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Unassign" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await page.getByTestId("home-list").focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("menuitem", { name: /^Main agent/ })).toBeVisible();
  // Erst wenn der Fokus im Menü steht, gehören ihm die Tasten (WebKit braucht dafür ein Bild länger).
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[role=menu]"))).toBe(true);
  if (!(await page.getByRole("menuitem", { name: /^Main agent/ }).evaluate((el) => el === document.activeElement))) await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: /^Main agent/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toast(page)).toContainText("Assigned to Main agent");
  await expect(preview(page).getByTestId("home-preview-assignee")).toContainText("Assigned to Main agent");
  await expect.poll(async () => (await taskRuns(page, rowID!)).map((r) => r.data.status)).toEqual(["running"]);
  expect((await assignees(page, rowID!)).assignees).toEqual(["agent:00000000-0000-4000-8000-0000000a6e17"]);
  // Unassign: das Feld ist leer, der Lauf endet
  await page.keyboard.press("a");
  await page.getByRole("menuitem", { name: "Unassign" }).click();
  await expect(toast(page)).toContainText("Unassigned");
  expect((await assignees(page, rowID!)).assignees).toEqual([]);
  await expect.poll(async () => (await taskRuns(page, rowID!)).map((r) => r.data.status)).toEqual(["cancelled"]);
  await expect(group(page, "running")).toHaveCount(0);
  // Die Aufgabe selbst zeigt wieder niemanden
  await group(page, "open").getByTestId("home-row").filter({ hasText: "Draft the launch post" }).click();
  await expect(preview(page).getByTestId("home-preview-assignee")).toHaveCount(0);
});

test("Ein Kästchen aus einer Seite und eine Zeile außerhalb des Trackers haben kein Assign", async ({ page }) => {
  await openHome(page);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
  const due = page.getByTestId("home-row").filter({ hasText: "Pay rent" });
  await expect(due).toBeVisible({ timeout: 10_000 });
  await due.click();
  await expect(preview(page).getByRole("button", { name: /^Mark done/ })).toBeVisible();
  await expect(preview(page).getByTestId("home-preview-assign")).toHaveCount(0);
  await page.keyboard.press("a");
  await expect(page.getByRole("menu")).toHaveCount(0);
});
