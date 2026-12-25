// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Home, Inbox, Fragen und Suche zeichnet in der iPhone-App SwiftUI (Elijá, 25.12.2026). An Stelle der Hülle steht hier
// ein Mitschreiber: was die Seite beschreibt und was ein Tipp dort bewirkt. Wie es aussieht und sich anfühlt, prüft
// apps/mobile/ios/UITests im Simulator. Ohne Hülle bleibt alles gezeichnet (phone-today, phone-inbox, phone-lookup).
import { expect, test, type Page } from "@playwright/test";

interface Row { id: string; title: string; detail?: string; end?: string; lead?: Record<string, unknown>; actions?: { id: string; label: string; edge?: string }[] }
interface Part { title?: string; key?: string; fields?: { label: string; value: string }[]; body?: string; rows?: Row[]; sections?: { id: string; title?: string; rows: Row[] }[]; [key: string]: unknown }
type Client = { command(c: unknown): Promise<string>; agents(c: unknown): Promise<{ id: string }> };
type Shell = Window & { parts: Record<string, Part | null>; bars?: { tab: string; screen?: string; covered: boolean; ask?: string }; __based: { client: Client };
  basedBars?: Record<string, (...v: unknown[]) => unknown>; basedScreens?: { act(...v: unknown[]): unknown }; webkit?: unknown; basedShell?: unknown };

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const shell = window as unknown as Shell;
    shell.parts = {};
    shell.basedShell = { screens: true };
    shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { op: string; state?: Shell["bars"]; part?: string; model?: Part | null }) => {
      if (m.op === "bars" && m.state) shell.bars = m.state;
      if (m.op === "part") shell.parts[m.part!] = m.model ?? null;
      return m.op === "menu" ? -1 : true;
    } } } };
  });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
});

const part = (page: Page, name: string) => page.evaluate((n) => (window as unknown as Shell).parts[n], name);
const act = (page: Page, ...values: unknown[]) => page.evaluate((v) => { void (window as unknown as Shell).basedScreens!.act(...v); }, values);
const bars = (page: Page) => page.evaluate(() => (window as unknown as Shell).bars);
const tab = (page: Page, id: string) => page.evaluate((to) => { (window as unknown as Shell).basedBars!["tab"]!(to); }, id);
const agents = (page: Page, message: object) => page.evaluate((m) => (window as unknown as Shell).__based.client.agents(m), message);
const command = (page: Page, message: object) => page.evaluate((m) => (window as unknown as Shell).__based.client.command(m), message);
const rowsOf = async (page: Page, name: string, id?: string) => ((await part(page, name))?.sections ?? []).filter((s) => !id || s.id === id).flatMap((s) => s.rows);
const request = async (page: Page, title: string, to: string) => {
  await agents(page, { op: "createRun", data: { kind: "request", status: "needsYou", title, agentID: "test", approval: { name: "mail_send", callID: "request-" + title, arguments: { to, subject: "Friday", text: "See you at ten." } } } });
  await agents(page, { op: "inboxSync" });
};
const pending = async (page: Page) => (await agents(page, { op: "pendingReviews" }) as unknown as { id: string }[]).length;

test("Home beschreibt sich und zeichnet nichts doppelt", async ({ page }) => {
  const id = await command(page, { op: "createPage", title: "Launch plan" });
  await page.evaluate((to) => { location.hash = "page-" + to; }, id);
  await expect(page.locator(".title-input")).toHaveValue("Launch plan");
  await tab(page, "home");
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await expect.poll(async () => (await rowsOf(page, "home", "recent")).map((r) => r.title)).toContain("Launch plan");
  const home = (await part(page, "home"))!;
  expect(home.title).toBeTruthy();
  expect(home["date"]).toMatch(/^\w+day/);
  expect((await rowsOf(page, "home", "places")).map((r) => r.title)).toContain("Calendar");
  await expect(page.locator(".phone-group, .based-jump-card")).toHaveCount(0);
  // Das Web liegt über SwiftUI und ist dort durchsichtig, sein Kopf bleibt für die Leiste im DOM.
  expect(await page.evaluate(() => [".shell", ".panel"].map((s) => { const c = getComputedStyle(document.querySelector(s)!); return [c.backgroundColor, c.backgroundImage]; }))).toEqual([["rgba(0, 0, 0, 0)", "none"], ["rgba(0, 0, 0, 0)", "none"]]);
  await act(page, "home", "tap", (await rowsOf(page, "home", "recent")).find((r) => r.title === "Launch plan")!.id);
  await expect(page.locator(".title-input")).toHaveValue("Launch plan");
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  // Eine Seite des Webs deckt den Schirm darunter ganz zu.
  await expect.poll(() => page.evaluate(() => { const c = getComputedStyle(document.querySelector(".shell")!); return c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.backgroundImage !== "none"; })).toBe(true);
});

test("eine Freigabe gilt nur dem, was gelesen wurde", async ({ page }) => {
  await request(page, "Review the editorial email", "sample@example.invalid");
  await request(page, "Send the January issue", "readers@example.invalid");
  await expect.poll(async () => !!(await part(page, "approval"))?.key).toBe(true);
  await expect.poll(async () => (await part(page, "waiting"))?.rows?.length).toBe(1);
  const first = (await part(page, "approval"))!;
  expect(first.fields!.some((f) => /example\.invalid/.test(f.value))).toBe(true);
  expect(first.body).toContain("See you at ten.");
  // Ohne Postfach steht nicht fest, wer die Mail bekommt: Erlauben geht dann nicht, auch wenn die Hülle es riefe.
  expect(first["checked"]).toBe(false);
  await act(page, "approval", "answer", first.key, true, false);
  // Ein Tipp auf eine andere Freigabe als die gezeigte geschieht nicht.
  await act(page, "approval", "answer", "something else", false, false);
  await page.waitForTimeout(400);
  expect(await pending(page)).toBe(2);
  await act(page, "approval", "answer", first.key, false, false);
  await expect.poll(() => pending(page)).toBe(1);
  await expect.poll(async () => { const now = await part(page, "approval"); return !!now && now.key !== first.key; }).toBe(true);
  await expect.poll(async () => part(page, "waiting")).toBeNull();
  // Zweimal derselbe Tipp trifft nicht die nächste.
  await act(page, "approval", "answer", first.key, false, false);
  await page.waitForTimeout(400);
  expect(await pending(page)).toBe(1);
});

test("der Eingang: wischen erledigt, eine Anfrage kommt als Blatt", async ({ page }) => {
  await request(page, "Send the January issue", "readers@example.invalid");
  await request(page, "Review the editorial email", "sample@example.invalid");
  await tab(page, "notifications");
  await expect.poll(async () => (await bars(page))?.screen).toBe("inbox");
  await expect.poll(async () => (await rowsOf(page, "inbox")).length).toBeGreaterThanOrEqual(2);
  const rows = await rowsOf(page, "inbox"), asked = rows.find((r) => r.title.includes("editorial email"))!, done = rows.find((r) => r.title.includes("January issue"))!;
  expect(done.actions!.map((a) => [a.label, a.edge])).toEqual([["Done", "trailing"], ["Open", "leading"]]);
  await act(page, "inbox", "action", done.id, "done");
  await expect.poll(async () => (await rowsOf(page, "inbox")).some((r) => r.id === done.id)).toBe(false);
  await act(page, "inbox", "tap", asked.id);
  await expect.poll(async () => (await part(page, "request"))?.title).toContain("editorial email");
  expect((await bars(page))?.screen).toBe("inbox");
  await act(page, "request", "close");
  await expect.poll(async () => part(page, "request")).toBeNull();
  // Erledigt im Eingang ist nicht entschieden: Beide Anfragen warten weiter.
  expect(await pending(page)).toBe(2);
  await act(page, "inbox", "view", "needsYou");
  await expect.poll(async () => (await part(page, "inbox"))?.["view"]).toBe("needsYou");
  await expect.poll(async () => (await rowsOf(page, "inbox")).length).toBe(1);
});

test("Fragen: Erwähnung aus der Hülle, gesendet mit Link, Antwort in Stücken", async ({ page }) => {
  const id = await command(page, { op: "createPage", title: "Launch plan" });
  await page.evaluate(() => { (window as unknown as Shell).basedBars!["ask"]!(); });
  await expect.poll(async () => ((await part(page, "ask"))?.["ideas"] as Row[] | undefined)?.length).toBeGreaterThan(0);
  expect((await bars(page))?.covered).toBe(false);
  await act(page, "ask", "type", "What about @Lau", 15);
  await expect.poll(async () => ((await part(page, "ask"))?.["suggest"] as Row[]).map((r) => r.title)).toContain("Launch plan");
  await act(page, "ask", "tap", ((await part(page, "ask"))!["suggest"] as Row[]).find((r) => r.title === "Launch plan")!.id);
  await expect.poll(async () => ((await part(page, "ask"))?.["draft"] as { text: string }).text.trim()).toBe("What about @Launch plan");
  expect(((await part(page, "ask"))!["suggest"] as Row[])).toEqual([]);
  await act(page, "ask", "close");
  await expect.poll(async () => part(page, "ask")).toBeNull();
  // Eine fertige Antwort von Home.
  const task = await agents(page, { op: "createTask", input: "When does the lease end?", source: "composer" });
  const plan = { actions: [{ type: "answer", id: "a1", text: "x", reason: "", confidence: 1 }] };
  for (const event of [{ type: "understand" }, { type: "planned", plan, decisions: { a1: "auto" }, next: "executing" }, { type: "executed", applied: ["a1"], undo: [], result: "Answered", answer: `It ends on **31 March** ([Launch plan](based://page/${id})).\n\n- Write before January` }])
    await agents(page, { op: "apply", id: task.id, event });
  await expect.poll(async () => (await rowsOf(page, "home", "answers")).length).toBe(1);
  await act(page, "home", "tap", (await rowsOf(page, "home", "answers"))[0]!.id);
  await expect.poll(async () => ((await part(page, "ask"))?.["answer"] as { kind: string }[] | undefined)?.map((b) => b.kind)).toEqual(["text", "item"]);
  const ask = (await part(page, "ask"))!;
  expect((ask["buttons"] as { label: string }[]).map((b) => b.label)).toEqual(["Save as page", "Continue in chat", "Put away"]);
  await expect.poll(async () => ((await part(page, "ask"))?.["sources"] as Row[]).map((r) => r.title)).toEqual(["Launch plan"]);
  await act(page, "ask", "link", "based://page/" + id);
  await expect(page.locator(".title-input")).toHaveValue("Launch plan");
  await expect.poll(async () => part(page, "ask")).toBeNull();
});

test("Suche ist ein eigener Tab und führt zurück", async ({ page }) => {
  await command(page, { op: "createPage", title: "Lease of the studio" });
  await tab(page, "search");
  await expect.poll(async () => { const b = await bars(page); return [b?.screen, b?.tab, b?.covered, b?.ask]; }).toEqual(["search", "search", false, undefined]);
  await expect.poll(async () => (await part(page, "search"))?.sections?.map((s) => s.title)).toContain("Go to");
  await act(page, "search", "query", "lease");
  await expect.poll(async () => (await rowsOf(page, "search")).map((r) => r.title)).toContain("Lease of the studio");
  await act(page, "search", "query", "zzqqxx");
  await expect.poll(async () => ((await part(page, "search"))?.["empty"] as { title: string } | undefined)?.title).toBe("No results for “zzqqxx”");
  await act(page, "search", "close");
  await expect.poll(async () => { const b = await bars(page); return [b?.screen, b?.tab]; }).toEqual(["home", "home"]);
  await tab(page, "search");
  await expect.poll(async () => (await bars(page))?.screen).toBe("search");
  await act(page, "search", "query", "lease");
  await expect.poll(async () => (await rowsOf(page, "search")).map((r) => r.title)).toContain("Lease of the studio");
  await act(page, "search", "tap", (await rowsOf(page, "search")).find((r) => r.title === "Lease of the studio")!.id);
  await expect(page.locator(".title-input")).toHaveValue("Lease of the studio");
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
});
