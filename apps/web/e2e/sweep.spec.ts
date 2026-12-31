// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { command, crawl, goHash, quiet, ready, reset, resized } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";
import { overflows, overlaps } from "./layout-checks.js";
import { installMailFake } from "./mail-fake.js";

// Durchlauf durch die ganze App (Elijá, 24. 12. 2026: „ich kann schon natürlich selber Seite durch Seite durchgehen, aber
// eigentlich möchte ich das so gut wie es geht verhindern. Und automatisieren.“). Je Bereich mit vollem Workspace:
// 1. in vier Größen läuft nichts über, kein Text liegt auf einem anderen; 2. alles Bedienbare wird geklickt, es gibt
// keinen toten Knopf, und auch in dem, was aufgeht (Menü, Dialog, Formular), liegt nichts übereinander; 3. keine Konsolenfehler.
// Bilder für die Abnahme: BASED_SWEEP_DIR=<ordner> (alle Größen hell und dunkel, zusätzlich 375), nur ein Bereich: --grep "Tasks".

const DIR = process.env.BASED_SWEEP_DIR;
const SIZES = [[1280, 820], [900, 600], [1728, 1000], [700, 900]] as const;

interface World { page: Page; database: string; doc: string; project: string; agent: string; errors: string[] }

const test = base.extend<object, { world: World }>({
  world: [async ({ playwright, browserName }, use, info) => {
    const dir = mkdtempSync(join(tmpdir(), "based-sweep-"));
    // Laufleisten sichtbar wie in Safari und in der Mac-App: Playwright blendet sie sonst aus, und was sie verschieben, fiele nicht auf.
    const ctx = await playwright[browserName].launchPersistentContext(dir, { ignoreDefaultArgs: ["--hide-scrollbars"], baseURL: info.project.use.baseURL!, viewport: { width: 1280, height: 820 }, locale: "en-GB", reducedMotion: "reduce" });
    const page = ctx.pages()[0] ?? await ctx.newPage(), errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
    await page.addInitScript(installMailFake, { accounts: 2 as const, marks: true });
    await page.goto("/");
    await ready(page);
    await page.waitForFunction(() => "__based" in globalThis);
    const made = await fillWorkspace(page);
    const ids = await page.evaluate(async () => {
      const c = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<{ id: string }> } } }).__based.client;
      const project = await c.agents({ op: "createProject", name: "Garden party in the old orchard behind the house", goal: "Everyone finds a chair, something to eat and a dry place." });
      const agent = await c.agents({ op: "createAgent", input: { name: "Researcher", role: "Finds and compares", instructions: "Read first, then write a short summary." } });
      return { project: project.id, agent: agent.id };
    });
    await command(page, { op: "createPage", title: "Empty page" });
    await use({ page, database: made.database, doc: made.page, ...ids, errors });
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }, { scope: "worker", timeout: 120_000 }],
});

test.describe.configure({ timeout: 300_000, mode: "parallel" });
// Rund zehn Minuten Rechenzeit: ein Browser reicht für Aufbau und tote Knöpfe, WebKit prüfen die Tests der Bereiche.
test.skip(({ browserName }) => browserName !== "chromium", "Durchlauf nur in Chromium");

type Area = { name: string; hash: string | ((w: World) => string); scope?: string; limit?: number };
const AREAS: Area[] = [
  { name: "Home", hash: "#home" }, { name: "Inbox", hash: "#notifications" }, { name: "Library", hash: "#library" },
  { name: "Page", hash: (w) => "#page-" + w.doc }, { name: "Database", hash: (w) => "#page-" + w.database },
  { name: "Tasks", hash: "#tasks" }, { name: "Projects", hash: "#team-projects" }, { name: "Project", hash: (w) => "#project-" + w.project },
  { name: "Agents", hash: "#team" }, { name: "Runs", hash: "#team-runs" }, { name: "Routines", hash: "#team-routines" },
  { name: "Squads", hash: "#team-squads" }, { name: "Plans", hash: "#team-plans" }, { name: "Analytics", hash: "#team-analytics" }, { name: "Memory", hash: "#team-memory" },
  { name: "Calendar", hash: "#calendar" }, { name: "Mail", hash: "#mail" }, { name: "Meetings", hash: "#meetings" }, { name: "Voice notes", hash: "#voice-notes" },
  { name: "People", hash: "#customers" }, { name: "Drive", hash: "#drive" }, { name: "Apps", hash: "#apps" }, { name: "Templates", hash: "#templates" }, { name: "Graph", hash: "#graph" }, { name: "Trash", hash: "#trash" }, { name: "Chat", hash: "#chat" },
  { name: "Connections", hash: "#connections" }, { name: "Connections setup", hash: "#connections/setup", scope: "dialog[open]" }, { name: "Connections welcome", hash: "#connections/welcome", scope: "dialog[open]" },
  ...["sync", "agents", "notifications", "workspace", "import", "appearance", "editor", "meetings", "language", "account", "ai-apps", "updates", "diagnostics", "about"]
    .map((p) => ({ name: "Settings " + p, hash: "#prefs-" + p, scope: "[data-testid=settings-page]", limit: 12 })),
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "x";
const shot = async (page: Page, name: string) => {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  await page.screenshot({ path: join(DIR, name + ".png"), animations: "disabled" });
};
const layout = async (page: Page) => [...await overflows(page), ...await overlaps(page)];

for (const area of AREAS) {
  test("Durchlauf " + area.name, async ({ world }) => {
    const { page, errors } = world, hash = typeof area.hash === "string" ? area.hash : area.hash(world);
    errors.length = 0;
    const found: string[] = [];
    await reset(page, hash);
    // Das Chatfenster bleibt offen, wenn der Bereich davor es geöffnet hat.
    const close = page.getByTestId("chat-dock").getByRole("button", { name: "Close chat" });
    if (await close.isVisible()) await close.click();
    // Das Schließen der Einstellungen (Escape in reset) kommt verzögert an und setzt sonst die neue Adresse wieder zurück.
    if (hash.startsWith("#prefs-")) { await page.waitForTimeout(200); await goHash(page, "#home"); }
    await goHash(page, hash);
    await quiet(page, 300, 3000);
    const sizes = DIR ? [...SIZES, [375, 812] as const] : SIZES;
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const colorScheme of DIR ? ["light", "dark"] as const : ["light"] as const) {
        if (DIR) await page.emulateMedia({ colorScheme });
        await resized(page);
        const label = `${width} ${colorScheme}`;
        found.push(...(await layout(page)).map((f) => `${label}: ${f}`));
        if (DIR) {
          const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          if (extra > 0) found.push(`${label}: App ${extra}px zu breit`);
          await shot(page, `${slug(area.name)}-${width}${colorScheme === "dark" ? "-dark" : ""}`);
        }
      }
    }
    if (DIR) await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1280, height: 820 });
    if (DIR) await resized(page);
    const dead: string[] = [], seen = new Set<string>();
    await crawl(page, { name: area.name, hash, scope: area.scope ?? "main.main", limit: area.limit ?? 30 }, dead, [], async (name) => {
      const open = await page.evaluate(() => !!document.querySelector("[role=menu], [role=dialog], dialog[open], [role=listbox], form"));
      // Ein Sprung in einen anderen Bereich wird dort geprüft, und was schon vor dem Klick so war, zählt nur einmal.
      const here = await page.evaluate(() => location.hash);
      if (!open || seen.has(name) || (here !== "" && here !== hash)) return;
      seen.add(name);
      if (process.env.CRAWL_DEBUG) console.log(area.name, "geprüft nach", JSON.stringify(name));
      found.push(...(await layout(page)).filter((f) => !found.some((g) => g.endsWith(f))).map((f) => `nach „${name}“: ${f}`));
      await shot(page, `${slug(area.name)}-klick-${slug(name)}`);
    });
    // „Dark“ und „System“ gehören zum Durchlauf, die nächsten Bilder sollen wieder hell sein.
    const system = page.getByTestId("settings-page").getByRole("radio", { name: "System" }).first();
    if (await system.isVisible()) await system.click();
    expect.soft(found, "Überlauf oder Überlappung").toEqual([]);
    expect.soft(dead, "tote Knöpfe").toEqual([]);
    expect.soft(errors, "Konsolenfehler").toEqual([]);
  });
}
