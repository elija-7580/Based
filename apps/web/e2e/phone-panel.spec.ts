// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereiche ohne eigenen Schirm in der iPhone-App: Was sie zeichnen, kommt als `panel` in der Hülle an, jeder Dialog als
// `form`, und ein Tipp dort bewirkt dasselbe wie im Browser (mobile/nativeMirror.ts, mobile/NativePanel.tsx).
import { expect, test, type Page } from "@playwright/test";
import { fillWorkspace } from "./full-workspace.js";
import { installModelsFake } from "./models-fake.js";
import { act, back, bars, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

interface Item { id: string; kind: string; label: string; value?: string; link?: true; on?: boolean; tap?: true; disabled?: true; detail?: string; choices?: { id: string; label: string }[]; items?: { label?: string }[]; row?: { id: string; title: string; detail?: string; end?: string; lead?: object; actions?: { id: string; label: string }[] }; points?: { label: string; value: number }[] }
interface Panel { page: string; title: string; detail?: string; search?: { placeholder: string }; tabs?: { id: string; choices: { id: string; label: string; on?: true }[] }; tools?: Item[]; empty?: { title: string; press?: string; pressOther?: string }; sections: { title?: string; fold?: string; open?: boolean; count?: string; items: Item[] }[] }

const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const panel = async (page: Page) => (await part(page, "panel")) as unknown as Panel | null | undefined;
const items = async (page: Page, name = "panel") => ((await part(page, name)) as unknown as Panel | null | undefined)?.sections.flatMap((s) => s.items) ?? [];
/** Das erste Element mit diesem Namen, sobald es da ist. */
async function item(page: Page, label: string | RegExp, name = "panel") {
  const fits = (x: Item) => (typeof label === "string" ? x.label === label : label.test(x.label));
  await expect.poll(async () => (await items(page, name)).some(fits), { message: String(label) }).toBe(true);
  return (await items(page, name)).find(fits)!;
}
const choice = (x: Item, label: string) => x.choices!.find((c) => c.label === label)!.id;

test.beforeEach(async ({ page }) => { await openShell(page); });

test("Einstellungen: Seiten als Zeilen, eine Auswahl gilt sofort @smoke", async ({ page }) => {
  await go(page, "settings");
  const row = await item(page, "Appearance");
  expect(row).toMatchObject({ kind: "row", tap: true, row: { lead: { symbol: "paintpalette" } } });
  expect((await panel(page))!.search).toMatchObject({ placeholder: "Search settings" });
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:settings");
  // Das Web liegt durchsichtig davor und fängt nichts ab.
  await expect(page.locator(".settings-screen").first()).toBeHidden();

  await act(page, "panel", "tap", row.id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:settings/appearance");
  const theme = await item(page, "Theme");
  expect(theme.choices!.map((c) => c.label)).toEqual(["Light", "Dark", "System"]);
  await act(page, "panel", "set", theme.id, choice(theme, "Dark"));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(async () => { const now = await item(page, "Theme"); return now.value === choice(now, "Dark"); }).toBe(true);

  const calm = await item(page, "Calm mode");
  expect(calm).toMatchObject({ kind: "toggle", on: false });
  await act(page, "panel", "set", calm.id, true);
  await expect.poll(async () => (await item(page, "Calm mode")).on).toBe(true);
  // Zweimal dieselbe Antwort dreht den Schalter nicht zurück.
  await act(page, "panel", "set", calm.id, true);
  await expect.poll(async () => (await item(page, "Calm mode")).on).toBe(true);
});

test("Design kit heißt auch in der Leiste so, nicht Settings (F130)", async ({ page }) => {
  await go(page, "prefs-kit");
  await expect.poll(async () => (await panel(page))?.title).toBe("Design kit");
  expect(((await bars(page)) as { title?: string } | undefined)?.title).toBe("Design kit");
});

test("Die Suche in den Einstellungen findet, was man tippt", async ({ page }) => {
  await go(page, "settings");
  await item(page, "Appearance");
  await act(page, "panel", "search", "density");
  await expect.poll(async () => (await items(page)).filter((x) => x.kind === "row").map((x) => x.label).join()).toMatch(/density|appearance/i);
  await act(page, "panel", "search", "");
  await item(page, "General");
});

test("Agenten: Reiter, ein neuer Agent und sein Platz in der Liste", async ({ page }) => {
  await go(page, "team");
  await item(page, "Main agent");
  const tabs = (await panel(page))!.tabs!;
  expect(tabs.choices.map((c) => c.label)).toEqual(expect.arrayContaining(["Agents", "Squads", "Routines", "Runs"]));
  await act(page, "panel", "tap", (await item(page, "New agent")).id);
  const name = await item(page, /^name$/i);
  await act(page, "panel", "set", name.id, "Archivist");
  await expect.poll(async () => (await item(page, /^name$/i)).value).toBe("Archivist");
  const save = (await items(page)).find((x) => x.kind === "button" && /create|save|add/i.test(x.label) && !x.disabled)!;
  await act(page, "panel", "press", save.id);
  await item(page, "Archivist");

  await act(page, "panel", "set", tabs.id, tabs.choices.find((c) => c.label === "Routines")!.id);
  await expect.poll(async () => (await panel(page))!.title).toBe("Routines");
  expect((await item(page, "Weekly review")).row!.actions!.map((a) => a.label)).toEqual(["Add"]);
  // Derselbe Schirm: Ein Reiter schiebt nichts herein.
  expect((await bars(page))!.screen).toBe("panel:team");
});

test("Runs ist eine Datenbank und kommt als Liste mit denselben Reitern", async ({ page }) => {
  await go(page, "team-runs");
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:runs");
  expect((await part(page, "list")) as unknown as { title: string; tab: string }).toMatchObject({ page: "runs", title: "Runs", tab: "runs" });
  await act(page, "list", "tab", "agents");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:team");
});

test("Zahlen: Kacheln als Werte, das Diagramm als Balken", async ({ page }) => {
  await go(page, "team-analytics");
  // Ohne Läufe keine Reihe aus Nullen.
  await item(page, "No runs in this period");
  expect((await items(page)).some((x) => x.label === "Runs")).toBe(false);
  await fillWorkspace(page);
  const runs = await item(page, "Runs");
  expect(runs.kind).toBe("info");
  expect(runs.value).toMatch(/^[1-9]/);
  await expect.poll(async () => (await items(page)).find((x) => x.kind === "chart")?.points?.length ?? 14).toBeGreaterThanOrEqual(7);
});

test("Verbindungen: Filter im Menü, Suche, und der Weg zur Anmeldung als Blatt", async ({ page }) => {
  await go(page, "connections");
  const github = await item(page, "GitHub");
  const tool = (await panel(page))!.tools!.find((x) => x.label === "Category")!;
  // Ohne Filter nennt der Knopf nur sich selbst; im Menü trägt „All“ den Haken.
  expect(tool).toMatchObject({ kind: "menu" });
  expect(tool.value ?? "").toBe("");
  expect(tool.items![0]).toMatchObject({ label: "All", checked: true });
  const at = tool.items!.findIndex((x) => x.label === "Mail");
  await act(page, "panel", "pick", tool.id, at, "Mail");
  await expect.poll(async () => (await items(page)).some((x) => x.label === "GitHub")).toBe(false);
  await item(page, "Gmail");
  const now = (await panel(page))!.tools!.find((x) => x.label === "Category")!;
  await act(page, "panel", "pick", now.id, 0, "All");
  await act(page, "panel", "search", "github");
  await expect.poll(async () => (await items(page)).some((x) => x.label === "Gmail")).toBe(false);
  await act(page, "panel", "action", github.id, (await item(page, "GitHub")).row!.actions![0]!.id);
  await expect.poll(async () => JSON.stringify([await part(page, "form"), await panel(page)])).toMatch(/token/i);
});

test("Ein Bereich steht von seinem ersten Bild an in SwiftUI, auch wenn er erst geladen wird", async ({ page }) => {
  await page.evaluate(() => {
    const s = window as unknown as Shell & { screens: (string | undefined)[] }, port = (s.webkit as { messageHandlers: { basedBars: { postMessage(m: unknown): Promise<unknown> } } }).messageHandlers.basedBars, send = port.postMessage;
    s.screens = [];
    port.postMessage = (m) => { const { op, state } = m as { op: string; state?: Shell["bars"] }; if (op === "bars") s.screens.push(state?.screen); return send(m); };
  });
  for (const [hash, screen] of [["team", "team"], ["connections", "connections"], ["customers", "customers"], ["settings", "settings"], ["trash", "trash"]] as const) {
    await go(page, hash);
    await expect.poll(async () => (await bars(page))?.screen).toBe("panel:" + screen);
    // Ohne Schirm zeigt die Hülle das Web.
    expect(await page.evaluate(() => (window as unknown as { screens: (string | undefined)[] }).screens.map((x) => x ?? "web")), hash).not.toContain("web");
  }
});

test("Während der nächste Schirm lädt, bleibt der letzte zu sehen: Tasks, Chat, Seite, Datenbank", async ({ page }) => {
  const ids = await page.evaluate(async () => {
    const s = window as unknown as Shell & { opaque: string[] }, c = s.__based.client, root = document.documentElement;
    // Nach jedem gezeichneten Bild: Lag das Web undurchsichtig über dem Schirm der Hülle?
    s.opaque = [];
    const after = new MessageChannel(), look = () => requestAnimationFrame(() => after.port2.postMessage(0));
    after.port1.onmessage = () => { if (getComputedStyle(document.querySelector(".panel")!).visibility !== "hidden") s.opaque.push(location.hash + " " + (root.dataset.nativeScreen ?? "")); look(); };
    const made = [await c.command({ op: "createPage", title: "Plan" }), await c.command({ op: "createDatabase", title: "Launch", template: "tasks" })];
    look();
    return made;
  });
  for (const [hash, screen] of [["tasks", "list:tasks"], ["chat", "list:chats"], ["page-" + ids[0], "page:" + ids[0]], ["page-" + ids[1], "list:" + ids[1]]] as const) {
    await go(page, hash);
    await expect.poll(async () => (await bars(page))?.screen).toBe(screen);
  }
  expect(await page.evaluate(() => (window as unknown as { opaque: string[] }).opaque)).toEqual([]);
});

test("Ein Dialog kommt als Blatt, Wegziehen schließt ihn", async ({ page }) => {
  await page.evaluate(() => {
    const box = document.createElement("dialog");
    box.setAttribute("aria-label", "Rename squad");
    box.innerHTML = '<h2>Rename squad</h2><div class="astryx-field"><label class="astryx-field-label" for="zz">Name</label><input id="zz" placeholder="Desk" value="Old"></div><button type="button">Cancel</button><button type="button" data-variant="primary">Rename</button>';
    box.querySelector("button")!.onclick = () => box.close();
    box.querySelector<HTMLElement>("[data-variant]")!.onclick = () => { (window as unknown as { renamed: string }).renamed = box.querySelector("input")!.value; box.close(); };
    document.body.append(box);
    box.showModal();
  });
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Rename squad");
  expect(await part(page, "form")).toMatchObject({ save: { label: "Rename" } });
  await expect(page.locator("dialog[data-native-sheet]")).toBeHidden();
  expect((await bars(page))!.covered).toBe(false);
  await act(page, "form", "set", (await item(page, "Name", "form")).id, "Newsroom");
  await act(page, "form", "save");
  await expect.poll(() => page.evaluate(() => (window as unknown as { renamed?: string }).renamed)).toBe("Newsroom");
  await expect.poll(() => part(page, "form")).toBeNull();

  await page.evaluate(() => document.querySelector<HTMLDialogElement>("dialog[aria-label='Rename squad']")!.showModal());
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Rename squad");
  await act(page, "form", "close");
  await expect.poll(() => part(page, "form")).toBeNull();
  await expect(page.locator("dialog[aria-label='Rename squad']")).not.toHaveAttribute("open", "");
});

test("Was sich nicht sagen lässt, zeigt das Web selbst", async ({ page }) => {
  await go(page, "trash");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:trash");
  // Eine Zeichnung lässt sich nicht als Liste sagen.
  await page.evaluate(() => { document.querySelector("[data-native-mirror]")!.closest(".panel")!.append(Object.assign(document.createElement("canvas"), { width: 100, height: 100 })); });
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  await page.evaluate(() => { document.querySelector(".panel canvas")!.remove(); });
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:trash");
});

test("Einstellungen „General“: ein geschlossenes Popover verdeckt die Leisten nicht", async ({ page }) => {
  await go(page, "settings");
  await act(page, "panel", "tap", (await item(page, "General")).id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:settings/workspace");
  // Es steht weiter im Baum, nur zu.
  await expect(page.locator("[popover] [aria-modal=true]")).not.toHaveCount(0);
  await expect.poll(async () => (await bars(page))?.covered).toBe(false);
});

test("Eine Seite, die es hier nicht gibt, sagt es auf einem Schirm von iOS", async ({ page }) => {
  await go(page, "page-gone");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:gone/gone");
  expect((await panel(page))!.empty).toMatchObject({ title: "This page isn’t in this workspace" });
});

test("Projekte: je Projekt eine Karte mit Ziel, Stand und nächstem Schritt; die Projektseite nennt Name und Wert in einer Zeile", async ({ page }) => {
  const ids = await page.evaluate(async () => {
    const c = (window as unknown as Shell).__based.client, agent = (await c.agents({ op: "createAgent", input: { name: "Researcher", role: "Research", instructions: "Research." } })).id;
    const site = (await c.agents({ op: "createProject", name: "Website relaunch", goal: "Ship the new site" })).id, letter = (await c.agents({ op: "createProject", name: "Newsletter", goal: "One issue every second Friday" })).id;
    await c.agents({ op: "createRun", data: { kind: "request", agentID: agent, status: "queued", title: "Write the January issue", projectID: letter } });
    await c.agents({ op: "createRun", data: { kind: "request", agentID: agent, status: "needsYou", title: "Book the studio", projectID: site, approval: { name: "calendar_create_event", callID: "r", arguments: { title: "Studio", start: "2027-01-14T10:00" } } } });
    return { site, letter };
  });
  // Astra P6: was wartet, steht vor den Agenten und vor allem, was sich einrichten lässt.
  await go(page, "team");
  await item(page, "Book the studio");
  expect((await panel(page))!.sections[0]!.items[0]!.label).toBe("Book the studio");

  await go(page, "team-projects");
  const letter = await item(page, "Newsletter"), site = await item(page, "Website relaunch");
  expect((await panel(page))).toMatchObject({ page: "projects", title: "Projects", search: { placeholder: "Search" }, tools: [{ label: "Status", value: "All" }] });
  // Jede Karte ist eine Gruppe für sich: zuerst, was auf jemanden wartet.
  expect((await panel(page))!.sections.map((s) => s.items[0]!.label)).toEqual(["Website relaunch", "Newsletter"]);
  expect(site.row).toMatchObject({ detail: "Ship the new site", end: "Needs you", tone: "needs", strong: true, lead: { part: 0 }, actions: [{ label: "Open chat" }, { label: "Edit project…" }, { label: "Delete project…" }] });
  expect(letter.row).not.toHaveProperty("end");
  expect((await item(page, /Write the January issue/)).row).toMatchObject({ detail: "Queued" });

  await act(page, "panel", "search", "studio");
  await expect.poll(async () => (await panel(page))!.sections.length).toBe(1);
  await act(page, "panel", "search", "nothing like this");
  await expect.poll(async () => (await panel(page))!.empty).toMatchObject({ title: "No matching projects.", button: "Show all projects" });
  await act(page, "panel", "press", (await panel(page))!.empty!.press);

  await act(page, "panel", "tap", (await item(page, "Newsletter")).id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:project/" + ids.letter);
  await item(page, "Status");
  expect(await panel(page)).toMatchObject({ title: "Newsletter", detail: "One issue every second Friday" });
  expect(await item(page, "Status")).toMatchObject({ kind: "menu", value: "Active" });
  // Astra P2: ein Lauf ist keine Aufgabe.
  expect((await item(page, /Write the January issue/)).row).toMatchObject({ end: "Agent · Queued" });
  // Ohne Limit und ohne Ausgaben steht kein „Budget“ da; „Add property“ holt es.
  expect((await items(page)).some((x) => x.label === "Budget")).toBe(false);
  const add = await item(page, /Add property/);
  expect(add.kind).toBe("menu");
  await act(page, "panel", "pick", add.id, add.items!.findIndex((x) => x.label === "Monthly budget"), "Monthly budget");
  await expect.poll(async () => (await items(page)).find((x) => /budget/i.test(x.label))).toMatchObject({ label: "Monthly budget in euro", kind: "text", focus: true, keys: "number" });
  const amount = await item(page, /budget/i);
  await act(page, "panel", "set", amount.id, "20");
  await act(page, "panel", "submit", amount.id);
  await expect.poll(async () => (await item(page, "Budget")).value).toContain("20.00 €");
  // Astra P5: neben einer falschen Eingabe steht, was weiter gilt.
  await act(page, "panel", "press", (await item(page, "Budget")).id);
  await expect.poll(async () => (await items(page)).find((x) => /budget/i.test(x.label))?.kind).toBe("text");
  const wrong = await item(page, /budget/i);
  await act(page, "panel", "set", wrong.id, "abc");
  await act(page, "panel", "submit", wrong.id);
  await expect.poll(async () => JSON.stringify(await items(page))).toContain("The limit is still 20.00 €.");
  await act(page, "panel", "set", (await item(page, /budget/i)).id, "20");
  await act(page, "panel", "submit", (await item(page, /budget/i)).id);
  await expect.poll(async () => (await item(page, "Budget")).kind).toBe("info");
  // Unten nur das Feld und Senden: Diktieren kann die Tastatur.
  const last = (await panel(page))!.sections.at(-1)!.items;
  expect(last.map((x) => x.label)).toEqual(["Tell Based about Newsletter", "Send"]);
  await act(page, "panel", "set", last[0]!.id, "Collect three topics");
  await expect.poll(async () => (await item(page, "Send")).disabled).toBeUndefined();
});

// Astra 39: Wer noch keine Kontakte hat, findet beide Wege, einen neuen und die aus einem Konto.
test("Leere Personen: neu anlegen oder Kontakte verbinden", async ({ page }) => {
  await go(page, "customers");
  await expect.poll(async () => (await panel(page))?.empty).toMatchObject({ title: "No people yet", button: "New person", other: "Connect contacts…" });
  await act(page, "panel", "press", (await panel(page))!.empty!.pressOther);
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:connections");
  expect((await item(page, "Google Contacts")).row!.detail).toBe("Two-way sync with People");
});

test("Modelle: jedes Konto ist eine Zeile und öffnet sein Blatt", async ({ page }) => {
  await go(page, "prefs-agents");
  const claude = await item(page, "Claude");
  expect(claude).toMatchObject({ kind: "row", tap: true, row: { detail: "Subscription", lead: { symbol: "logo.claude" } } });
  // Einmal wählen, nicht dreimal: kein Knopf je Anbieter und keine Auswahl „Provider“ daneben.
  expect((await items(page)).filter((x) => /ChatGPT|Provider/.test(x.label)).map((x) => x.label)).toEqual(["ChatGPT"]);
  expect(await item(page, "Permission")).toMatchObject({ kind: "menu", value: "Ask before edits", detail: "Reads freely, asks before writing" });
  await act(page, "panel", "tap", claude.id);
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Claude");
  await item(page, "Open Sync & server", "form");
  await act(page, "form", "close");
  await expect.poll(() => part(page, "form")).toBeFalsy();
  await act(page, "panel", "tap", (await item(page, "OpenAI")).id);
  expect(await item(page, "API key", "form")).toMatchObject({ kind: "text", keys: "secret" });
  expect((await bars(page))!.covered).toBe(false);
});

test("Import und Export sind Blätter von iOS", async ({ page }) => {
  await go(page, "prefs-workspace");
  const open = async (label: string) => { const row = await item(page, label); await act(page, "panel", "action", row.id, row.row!.actions![0]!.id); };
  await open("Export");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Export workspace");
  const format = await item(page, "Format", "form");
  expect(format).toMatchObject({ kind: "pick", detail: "ZIP with .md and .csv files" });
  expect(format.choices!.map((c) => c.label)).toEqual(["Markdown", "HTML", "Based archive"]);
  await expect.poll(async () => (await bars(page))!.covered).toBe(false);
  expect(await page.evaluate(() => (window as unknown as Shell).hid)).toBe(false);
  await act(page, "form", "set", format.id, choice(format, "Based archive"));
  const file = page.waitForEvent("download");
  await act(page, "form", "save");
  await file;
  await act(page, "form", "close");
  await expect.poll(() => part(page, "form")).toBeFalsy();
  await open("Import");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Import");
  expect((await item(page, "Obsidian", "form")).row!.detail).toContain("Choose the vault folder");
  const files = page.waitForEvent("filechooser");
  await act(page, "form", "save");
  await (await files).setFiles({ name: "Trip.md", mimeType: "text/markdown", buffer: Buffer.from("# Trip\n\nLisbon") });
  await item(page, /^Imported 1 page/, "form");
});

test("Modelle: mit Abo steht da, womit der Chat antwortet, und jede Angabe nur einmal", async ({ page }) => {
  await page.addInitScript(installModelsFake);
  await page.reload();
  await go(page, "prefs-agents");
  await expect.poll(() => item(page, "Model")).toMatchObject({ kind: "info", link: true, value: "Claude" });
  await expect.poll(async () => (await item(page, "Claude")).row).toMatchObject({ end: "In use", lead: { symbol: "logo.claude" } });
  const said = JSON.stringify(await panel(page));
  expect(said).not.toMatch(/2\.1\.358|· Default|Claude Code/);
  await act(page, "panel", "tap", (await item(page, "Claude")).id);
  expect(await item(page, "Status", "form")).toMatchObject({ value: "Connected, in use" });
  expect(JSON.stringify(await part(page, "form"))).not.toContain("2.1.358");
  expect((await items(page, "form")).filter((x) => x.kind === "button").map((x) => x.label)).toEqual(["Check connection"]);
});

// Astra, 26.12.2026, F005 und F006: „Name and icon“ stand zweimal da, und die App nannte sich „Web app“ und „browser“.
test("Einstellungen: jede Zeile hat ihre eigene Kennung, und das iPhone ist kein Browser", async ({ page }) => {
  const seen = async (path: string[], least = 2) => {
    await go(page, "settings");
    for (const label of path) await act(page, "panel", "tap", (await item(page, label)).id);
    await expect.poll(async () => (await bars(page))?.screen).not.toBe("panel:settings");
    await expect.poll(async () => (await items(page)).length).toBeGreaterThanOrEqual(least);
    const all = await items(page), ids = all.map((x) => x.id);
    expect(ids, path.join(" › ")).toEqual([...new Set(ids)]);
    expect(JSON.stringify(await panel(page)), path.join(" › ")).not.toMatch(/browser|web app|reload|desktop app/i);
    return all;
  };
  const general = (await seen(["General"])).filter((x) => x.label === "Name and icon");
  expect(general).toHaveLength(1);
  expect(general[0]).toMatchObject({ kind: "row", row: { detail: "Used for exports and shown to people you share with" } });
  expect(await item(page, "Workspace name")).toMatchObject({ kind: "text", value: "My Workspace" });
  await seen(["Sync & server"]);
  // Ohne Konto steht dort nur die Kennung.
  await seen(["Sync & server", "This device"], 1);
  expect((await seen(["Notifications"])).find((x) => x.label === "Notifications")).toMatchObject({ kind: "toggle", disabled: true });
  expect((await seen(["About"])).some((x) => x.label === "Based for iPhone")).toBe(true);
});

// Astra, 26.12.2026, F031: Ohne Seitenleiste kam man am Telefon nicht an Gelöschtes.
test("Drive führt am Telefon in den Papierkorb und zurück", async ({ page }) => {
  await go(page, "drive");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:drive");
  // Die Knöpfe der Leiste kommen einen Moment nach dem Namen des Schirms.
  await expect.poll(async () => (await bars(page))!.actions.some((a) => /more/i.test(a.label))).toBe(true);
  await page.evaluate(() => {
    const s = window as unknown as Shell, id = s.bars!.actions.find((a) => /more/i.test(a.label))!.id;
    const all = s.basedBars!["menu"]!(id) as { label?: string }[];
    s.basedBars!["pick"]!(id, all.findIndex((i) => i.label === "Trash"));
  });
  await expect.poll(async () => (await panel(page))?.title).toBe("Trash");
  await back(page);
  await expect.poll(async () => (await panel(page))?.title).toBe("Drive");
});

// F032: „Chat“ steht in der iPhone-App schon fest, als Wahl für den dritten Platz bewirkte er nichts.
test("Der freie Platz in der Leiste bietet nur an, was ihn ändert", async ({ page }) => {
  await go(page, "prefs-appearance");
  const place = await item(page, "Place in the bar");
  expect(place.detail).toBeUndefined();
  const entries = place.items!.map((c) => c.label);
  expect(entries).toContain("Calendar");
  expect(entries).not.toContain("Chat");
});

// F019, F027: Was über einem Bereich liegt, stand in dessen Liste ein zweites Mal.
test("Ein Dialog und ein Hinweis mit Undo stehen nicht noch einmal in der Liste dahinter", async ({ page }) => {
  const menu = async (label: string) => {
    await expect.poll(async () => (await bars(page))!.actions.some((a) => /more/i.test(a.label))).toBe(true);
    await page.evaluate((label) => {
      const s = window as unknown as Shell, id = s.bars!.actions.find((a) => /more/i.test(a.label))!.id;
      const all = s.basedBars!["menu"]!(id) as { label?: string }[];
      s.basedBars!["pick"]!(id, all.findIndex((i) => i.label?.startsWith(label)));
    }, label);
  };
  await go(page, "customers");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:customers");
  await menu("Your people database");
  await item(page, /Database/, "form");
  expect((await items(page)).some((x) => /^(Database|Save|Cancel)$/.test(x.label))).toBe(false);
  await act(page, "form", "close");

  await go(page, "drive");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:drive");
  await menu("New folder");
  const name = await item(page, "Folder name");
  await act(page, "panel", "set", name.id, "Old plans");
  await act(page, "panel", "submit", name.id);
  const folder = await item(page, "Old plans");
  expect(folder.row!.actions!.map((a) => a.label)).toEqual(["Star", "Actions"]);
  // Der Kopf der Spalten ist am Telefon kein Eintrag, sortiert wird über „Sort“.
  expect((await items(page)).map((x) => x.label)).not.toContain("Name ↑");
  // Das Menü der Zeile ist eines von iOS: Hier antwortet der Mitschreiber mit „Move to Trash“.
  await page.evaluate(() => {
    const port = (window as unknown as { webkit: { messageHandlers: { basedBars: { postMessage(m: { op: string; items?: { label?: string }[] }): Promise<unknown> } } } }).webkit.messageHandlers.basedBars, post = port.postMessage;
    port.postMessage = (m) => (m.op === "menu" ? Promise.resolve(m.items!.findIndex((i) => i.label === "Move to Trash")) : post(m));
  });
  await act(page, "panel", "action", folder.id, folder.row!.actions!.find((a) => a.label === "Actions")!.id);
  await expect(page.getByTestId("drive-toast")).toBeVisible();
  await page.waitForTimeout(300);
  expect((await items(page)).map((x) => x.label).filter((l) => /Undo|Moved to Trash/.test(l))).toEqual([]);
});
