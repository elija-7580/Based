// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Home, Inbox, Fragen und Suche zeichnet in der iPhone-App SwiftUI (Elijá, 25.12.2026). An Stelle der Hülle steht hier
// ein Mitschreiber: was die Seite beschreibt und was ein Tipp dort bewirkt. Wie es aussieht und sich anfühlt, prüft
// apps/mobile/ios/UITests im Simulator. Ohne Hülle bleibt alles gezeichnet (phone-today, phone-inbox, phone-lookup).
import { expect, test, type Page } from "@playwright/test";

import { act, bars, openShell, part, tab, type Row, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

test.beforeEach(({ page }) => openShell(page));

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
  await expect.poll(async () => (await part(page, "page"))?.title).toBe("Launch plan");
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
  await expect.poll(async () => (await part(page, "page"))?.title).toBe("Launch plan");
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
  await tab(page, "home");
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await page.evaluate(async () => {
    const { client } = (window as unknown as { __based: { client: Shell["__based"]["client"] & { openPage(id: string): Promise<{ store: { transact(label: string, run: (tx: { put(record: unknown): void }) => void): void } }> } } }).__based;
    const id = await client.command({ op: "createPage" }), { store } = await client.openPage(id);
    store.transact("Seed", (tx) => tx.put({ kind: "block", data: { id: id + "-m", type: "transcript", parent: "b:" + id, sk: "b", createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } } }));
    location.hash = "page-" + id;
  });
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  // Eine Seite des Webs (hier mit einem Transkript, dem seine Besprechung fehlt) deckt den Schirm darunter ganz zu.
  await expect.poll(() => page.evaluate(() => { const c = getComputedStyle(document.querySelector(".shell")!); return c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.backgroundImage !== "none"; })).toBe(true);
});

test("oben die Orte, eine Ebene tiefer der Weg zurück", async ({ page }) => {
  const root = async () => { const b = await bars(page); return [b?.tab, b?.root ?? false]; };
  const go = (hash: string) => page.evaluate((to) => { location.hash = to; }, hash);
  await expect.poll(root).toEqual(["home", true]);
  expect((await bars(page))!.workspace).toBeTruthy();
  expect((await bars(page))!.creates).toBe(true);
  for (const id of ["notifications", "tasks", "chat"]) { await tab(page, id); await expect.poll(root).toEqual([id, true]); }
  // Eine Seite, ein Gespräch und jeder Ort ohne eigene Kapsel liegen eine Ebene tiefer.
  await tab(page, "home");
  await go("page-" + await command(page, { op: "createPage", title: "Launch plan" }));
  await expect.poll(root).toEqual(["home", false]);
  await expect.poll(async () => (await bars(page))?.back).toBeTruthy();
  // Die übrigen Orte stehen hinter dem Zeichen des Workspace, was schon oben steht nicht noch einmal.
  const menu = (id: string) => page.evaluate((n) => (window as unknown as Shell).basedBars!["menu"]!(n) as { label?: string }[], id);
  const places = await menu("places"), at = places.findIndex((x) => x.label === "Settings");
  expect(places.map((x) => x.label)).toEqual(expect.arrayContaining(["Calendar", "Library", "Agents", "Settings", "Trash"]));
  expect(places.map((x) => x.label)).not.toContain("Tasks");
  await page.evaluate((n) => (window as unknown as Shell).basedBars!["pick"]!("places", n), at);
  await expect.poll(async () => (await bars(page))?.screen).toMatch(/^panel:settings/);
  await expect.poll(async () => (await bars(page))?.root ?? false).toBe(false);
  // Unten rechts legt an, was hierher passt; oben steht derselbe Knopf nicht noch einmal ohne Kennzeichen.
  await tab(page, "tasks");
  await expect.poll(async () => (await bars(page))?.actions.filter((a) => a.create).map((a) => a.label)).toEqual(["New task"]);
  expect((await menu("create")).map((x) => x.label)).toContain("New page");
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
  expect(done.actions!.map((a) => [a.label, a.edge])).toEqual([["Hide", "trailing"], ["Open", "leading"]]);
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
  expect((ask["buttons"] as { label: string }[]).map((b) => b.label)).toEqual(["Save as page", "Open in Chat", "Remove from Home"]);
  await expect.poll(async () => ((await part(page, "ask"))?.["sources"] as Row[]).map((r) => r.title)).toEqual(["Launch plan"]);
  await act(page, "ask", "link", "based://page/" + id);
  await expect.poll(async () => (await part(page, "page"))?.title).toBe("Launch plan");
  await expect.poll(async () => part(page, "ask")).toBeNull();
});

test("Fragen: „+“ bietet Skill, Projekt und Modell an, die Wahl steht am Feld und lässt sich nehmen", async ({ page }) => {
  const project = await agents(page, { op: "createProject", name: "Spring launch" }) as unknown as { id: string };
  await page.evaluate(() => { (window as unknown as Shell).basedBars!["ask"]!(); });
  const menu = async () => ((await part(page, "ask"))?.["menu"] as { id: string; label: string; choices?: { id: string; label: string }[] }[] | undefined) ?? [];
  await expect.poll(async () => (await menu()).map((m) => m.id)).toEqual(expect.arrayContaining(["skills", "project", "models"]));
  expect((await menu()).find((m) => m.id === "project")!.choices!.map((c) => c.label)).toEqual(["None", "Spring launch"]);
  await act(page, "ask", "menu", "project", project.id);
  await expect.poll(async () => ((await part(page, "ask"))?.["chips"] as { label: string }[] | undefined)?.map((c) => c.label)).toEqual(["Spring launch"]);
  await act(page, "ask", "chip", "project");
  await expect.poll(async () => (await part(page, "ask"))?.["chips"]).toBeUndefined();
  await act(page, "ask", "menu", "skills");
  await expect.poll(async () => part(page, "ask")).toBeNull();
  expect(new URL(page.url()).hash).toContain("skills");
});

/** Was an diesen Stellen vom Web über dem Schirm liegt. Über einem Schirm aus SwiftUI bekäme es keinen Finger: Niemand könnte es schließen. */
const over = (page: Page) => page.evaluate(() => [[200, 120], [370, 120], [200, 400], [200, 700], [200, 780]].flatMap(([x, y]) => {
  const el = document.elementFromPoint(x!, y!);
  return !el || el.closest(".shell") || el.contains(document.querySelector(".shell")) ? [] : [el.className];
}));

test("„Open in Chat“ führt in den Bereich Chat, und von dort kommt man wieder heraus", async ({ page }) => {
  // So stand es auf dem iPhone fest: Das Panel vom Desktop war offen gemerkt und lag über Home (Elijá, 26.12.2026).
  await page.evaluate(() => { localStorage.setItem("based.chatOpen", "1"); });
  await page.reload();
  await expect.poll(async () => (await bars(page))?.screen, { timeout: 30000 }).toBe("home");
  const task = await agents(page, { op: "createTask", input: "When does the lease end?", source: "composer" });
  const plan = { actions: [{ type: "answer", id: "a1", text: "x", reason: "", confidence: 1 }] };
  for (const event of [{ type: "understand" }, { type: "planned", plan, decisions: { a1: "auto" }, next: "executing" }, { type: "executed", applied: ["a1"], undo: [], result: "Answered", answer: "It ends on 31 March." }])
    await agents(page, { op: "apply", id: task.id, event });
  await expect.poll(async () => (await rowsOf(page, "home", "answers")).length).toBe(1);
  await expect(page.getByTestId("chat-dock")).toHaveCount(0);
  expect(await over(page)).toEqual([]);
  await act(page, "home", "tap", (await rowsOf(page, "home", "answers"))[0]!.id);
  await expect.poll(async () => ((await part(page, "ask"))?.["buttons"] as { label: string }[] | undefined)?.map((b) => b.label)).toContain("Open in Chat");
  const sheet = (await part(page, "ask"))!, open = (sheet["buttons"] as { id: string; label: string }[]).find((b) => b.label === "Open in Chat")!.id;
  // Ein Tipp, der einen anderen Auftrag oder Stand gelesen hat, zählt nicht.
  await act(page, "ask", "press", open, "other");
  await act(page, "ask", "press", open);
  expect((await bars(page))?.screen).toBe("home");
  await act(page, "ask", "press", open, sheet["key"]);
  await expect.poll(async () => { const b = await bars(page); return [b?.screen, b?.tab, b?.covered, b?.ask]; }).toEqual(["chat:main", "chat", false, undefined]);
  await expect.poll(async () => ((await part(page, "turns")) as unknown as { all: { kind: string }[] } | null)?.all.map((t) => t.kind)).toEqual(["ask", "answer"]);
  await expect.poll(async () => part(page, "ask")).toBeNull();
  await expect(page.getByTestId("chat-dock")).toHaveCount(0);
  expect(await over(page)).toEqual([]);
  // Einen Schritt davor gibt es nicht: Oben links steht dann das Haus (NativeBars.swift), ein Tipp führt nach Home.
  expect((await bars(page))!.back).toBeUndefined();
  await tab(page, "home");
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await expect(page.getByTestId("chat-dock")).toHaveCount(0);
  expect(await over(page)).toEqual([]);
});

test("„Ask Based“ bei einem Kunden öffnet sein neues Gespräch im Bereich Chat", async ({ page }) => {
  await page.evaluate(() => { location.hash = "chat"; });
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => { (globalThis as unknown as { __basedChat: { useScript(s: unknown): void } }).__basedChat.useScript([{ text: "Three points." }]); });
  const { id } = await page.evaluate(() => (window as unknown as { __based: { client: { customers(q: unknown): Promise<{ id: string }> } } }).__based.client.customers({ op: "createCompany", name: "Northwind" }));
  await page.evaluate((to) => { location.hash = "company-" + to; }, id);
  await expect(page.getByTestId("customer-screen")).toHaveAttribute("data-loaded", "");
  await page.keyboard.press("i");
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
  await expect.poll(async () => ((await part(page, "turns")) as unknown as { all: { kind: string }[] } | null)?.all.map((t) => t.kind)).toEqual(["ask", "answer"]);
  expect(await over(page)).toEqual([]);
});

test("Suche ist ein eigener Tab und führt zurück", async ({ page }) => {
  await command(page, { op: "createPage", title: "Lease of the studio" });
  await tab(page, "search");
  await expect.poll(async () => { const b = await bars(page); return [b?.screen, b?.tab, b?.covered, b?.ask]; }).toEqual(["search", "search", false, undefined]);
  await expect.poll(async () => (await part(page, "search"))?.sections?.map((s) => s.title)).toContain("Go to");
  await act(page, "search", "query", "lease");
  await expect.poll(async () => (await rowsOf(page, "search")).map((r) => r.title)).toContain("Lease of the studio");
  // Ohne Überschrift fehlt sie ganz: Eine leere zeichneten iPhone und Android als Lücke, und die Vorlesehilfe nannte sie.
  expect((await part(page, "search"))?.sections?.map((s) => s.title)).not.toContain("");
  await act(page, "search", "query", "zzqqxx");
  await expect.poll(async () => ((await part(page, "search"))?.["empty"] as { title: string } | undefined)?.title).toBe("No results for “zzqqxx”");
  await act(page, "search", "close");
  await expect.poll(async () => { const b = await bars(page); return [b?.screen, b?.tab]; }).toEqual(["home", "home"]);
  await tab(page, "search");
  await expect.poll(async () => (await bars(page))?.screen).toBe("search");
  await act(page, "search", "query", "lease");
  await expect.poll(async () => (await rowsOf(page, "search")).map((r) => r.title)).toContain("Lease of the studio");
  await act(page, "search", "tap", (await rowsOf(page, "search")).find((r) => r.title === "Lease of the studio")!.id);
  await expect.poll(async () => (await part(page, "page"))?.title).toBe("Lease of the studio");
  await expect.poll(async () => (await bars(page))?.screen).toMatch(/^page:/);
});
