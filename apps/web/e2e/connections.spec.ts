// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Verbindungen (Elija 11.12.2026): eine Liste für Kalender, Werkzeuge der Agenten und KI-Anbieter mit Suche und den
// Zuständen connected / paused / not connected. Kalender verbinden und der Weg bis zur Startseite stehen in
// calendar.spec.ts, ein MCP-Server bis in den Chat in mcp.spec.ts; hier: die Liste als Ganzes, die Suche, ein
// KI-Anbieter, lange Namen, die drei Fenstergrößen in hell und dunkel.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-connections-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const LONG = "Team calendar with a very long name that has to be cut off at the edge of the row instead of pushing the buttons out";

async function open(page: Page, hash = "#prefs-connections") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("connections")).toBeVisible();
  await page.evaluate((long) => {
    const ics = (name: string) => `BEGIN:VCALENDAR\r\nX-WR-CALNAME:${name}\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Standup\r\nDTSTART:20300101T100000\r\nDTEND:20300101T103000\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    (globalThis as unknown as { __based: { calendarICS?: (u: string) => Promise<string> } }).__based.calendarICS = async (u) => ics(u.includes("long") ? long : "Work");
  }, LONG);
}

async function shoot(page: Page, browserName: string, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400); // Einblendung (180 ms) abwarten
  await page.screenshot({ path: `test-results/screens/web-connections-${name}.png` });
}

async function addCalendar(page: Page, offer: string, url: string) {
  // Ein Link gilt nach seinem Host als verbunden: das Angebot heißt dann „Connect another …“.
  await page.getByRole("button", { name: new RegExp(`^Connect (another )?${offer}$`) }).click();
  const dialog = page.getByTestId("connection-dialog");
  await dialog.getByLabel("Calendar link").fill(url);
  await dialog.getByRole("button", { name: "Connect calendar" }).click();
  await expect(dialog).toHaveCount(0);
}

for (const theme of ["light", "dark"] as const) {
  test(`Verbindungen: leer, gefüllt, Suche, Anbieter, drei Größen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await open(page);
    const list = page.getByTestId("connections");

    // Leer: eine Überschrift und gleich, was sich verbinden lässt; keine Null, kein Satz dazu
    await expect(list.getByRole("heading", { name: "Connect your apps" })).toBeVisible();
    await expect(page.getByTestId("connections-count")).toHaveCount(0);
    const offers = page.getByTestId("connections-available");
    for (const name of ["Google calendar link", "iCloud calendar link", "Calendar link", "GitHub", "Linear", "Custom MCP server", "Anthropic", "OpenAI", "Claude plan", "ChatGPT"]) {
      await expect(offers.getByRole("listitem", { name, exact: true })).toBeVisible();
    }
    await shoot(page, browserName, `empty-${theme}-1280`);

    // Zwei Kalender (einer mit sehr langem Namen) und ein KI-Anbieter mit eigenem Schlüssel
    await addCalendar(page, "Google calendar link", "https://calendar.test/work.ics");
    await addCalendar(page, "Calendar link", "https://calendar.test/long.ics");
    await page.getByRole("button", { name: "Connect Anthropic" }).click();
    const dialog = page.getByTestId("connection-dialog");
    await expect(dialog.getByRole("button", { name: "Load models" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Edit server or enter model IDs" }).click();
    await dialog.getByLabel("API key").fill("sk-test-key");
    await dialog.getByLabel("Models").fill("model-a, model-b");
    await shoot(page, browserName, `dialog-${theme}-1280`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("connections-message")).toHaveText("Anthropic settings saved. It now works in Chat and agents.");
    const anthropic = page.getByTestId("connections-models").getByRole("listitem", { name: "Anthropic" });
    await expect(anthropic.getByTestId("connection-state")).toHaveText("Configured");
    await expect(anthropic.getByTestId("connection-detail")).toHaveText("api.anthropic.com · 2 models · in use");
    // Der Schlüssel steht nirgends; der Anbieter ist nicht mehr unter „Add a connection“
    await expect(list.getByText("sk-test-key")).toHaveCount(0);
    await expect(offers.getByRole("listitem", { name: "Anthropic", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("connection")).toHaveCount(3);

    // Drei Größen: kein waagrechter Rollbalken, lange Namen gekürzt (ganz im Tooltip), Bedienung nie gequetscht
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await page.getByRole("searchbox", { name: "Search connections" }).scrollIntoViewIfNeeded();
      await page.getByRole("heading", { level: 1, name: "Connections" }).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const long = list.getByTestId("connection").filter({ hasText: "Team calendar" });
      const box = (await long.boundingBox())!;
      const name = long.locator("strong");
      await expect(name).toHaveAttribute("data-tip", LONG.slice(0, 80)); // Namen sind höchstens 80 Zeichen lang
      if (size.width === 900) expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      expect((await name.boundingBox())!.width).toBeGreaterThan(120);
      const manage = (await long.getByRole("button", { name: "Manage" }).boundingBox())!;
      expect(manage.x + manage.width).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(manage.width).toBeGreaterThanOrEqual(28);
      expect(manage.height).toBeGreaterThanOrEqual(28);
      await shoot(page, browserName, `list-${theme}-${size.width}`);
    }
    await page.setViewportSize(SIZES[0]!);

    // Menü einer Zeile: dasselbe Menü wie überall, Entfernen abgesetzt
    await anthropic.getByRole("button", { name: "Manage" }).click();
    await expect(page.getByRole("menuitem", { name: "Edit…" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
    await shoot(page, browserName, `menu-${theme}-1280`);
    await page.keyboard.press("Escape");

    // Suche filtert Verbundenes und Verbindbares zugleich
    const search = page.getByRole("searchbox", { name: "Search connections" });
    await search.fill("calendar");
    await expect(list.getByTestId("connection")).toHaveCount(2);
    await expect(page.getByTestId("connections-models")).toHaveCount(0);
    // Alles, was einen Kalender verbindet (Links, Konten, CalDAV) und Googles Werkzeuge für Agenten als ein Eintrag;
    // keine KI-Modelle
    for (const name of ["Google calendar link", "iCloud calendar link", "Calendar link", "Other calendar account", "Google Workspace tools"]) await expect(offers.getByRole("listitem", { name, exact: true })).toBeVisible();
    await expect(offers.getByRole("listitem", { name: "Anthropic", exact: true })).toHaveCount(0);
    await search.fill("gpt");
    await expect(list.getByTestId("connection")).toHaveCount(0);
    await expect(offers.getByTestId("connection-offer")).toHaveText([/OpenAI/, /ChatGPT/, /OpenRouter/]);
    await search.fill("zzzz");
    await expect(page.getByTestId("connections-no-results")).toContainText("Nothing matches “zzzz”.");
    await shoot(page, browserName, `no-results-${theme}-1280`);
    await search.fill("");
    await expect(list.getByTestId("connection")).toHaveCount(3);

    // Anbieter entfernen fragt nach; danach lässt er sich wieder verbinden
    await anthropic.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Remove Anthropic?");
    await confirm.getByRole("button", { name: "Remove" }).click();
    await expect(anthropic).toHaveCount(0);
    await expect(offers.getByRole("listitem", { name: "Anthropic", exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("Verbindungen: alter Link „Connected accounts“ führt hierher; ohne Maus bedienbar", async ({ page, browserName }) => {
  await open(page, "#prefs-my-connections");
  await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "connections");
  // macOS WebKit skips buttons with Tab by default. Option-Tab includes them.
  const tab = process.platform === "darwin" && browserName === "webkit" ? "Alt+Tab" : "Tab";
  // Tab aus dem Suchfeld erreicht den Kategorie-Filter, dann den ersten „Connect“-Knopf; Enter öffnet den Dialog,
  // Escape schließt ihn wieder
  await page.getByRole("searchbox", { name: "Search connections" }).focus();
  await page.keyboard.press(tab);
  await expect(page.getByTestId("connections-category").getByRole("button")).toBeFocused();
  await page.keyboard.press(tab);
  // Orte unter „More“ (Abnahme K2), dann das erste Angebot: Gmail in der Gruppe „Google“
  await expect(page.getByTestId("connections").getByRole("button", { name: "More", exact: true })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(page.getByRole("button", { name: "Connect Gmail", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("connection-dialog");
  // Without a paired server, offer setup before requesting credentials.
  await expect(dialog.getByRole("button", { name: "Open Sync & server" })).toBeVisible();
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // höchstens ein Fokusrahmen
  expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBeLessThanOrEqual(1);
});

// Neue Hülle (11.12.2026): „Connections“ ist ein eigener Bereich in der Icon-Leiste – dieselbe Liste mit eigenem Kopf.
for (const theme of ["light", "dark"] as const) {
  test(`Verbindungen als Bereich der Icon-Leiste: Kopf, Liste, drei Größen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByTestId("rail").getByRole("button", { name: "Home" }).focus();
    await page.keyboard.press("g");
    await page.keyboard.press("o");
    await expect(page).toHaveURL(/#connections$/);
    const screen = page.getByTestId("connections-screen");
    await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
    await expect(page.getByTestId("connections-count")).toHaveCount(0);
    await open(page, "#connections");
    await addCalendar(page, "Google calendar link", "https://calendar.test/work.ics");
    await addCalendar(page, "Calendar link", "https://calendar.test/long.ics");
    await expect(page.getByTestId("connection")).toHaveCount(2);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeInViewport({ ratio: 1 });
      await screen.evaluate((el) => el.closest(".panel")!.scrollTo({ top: 0 }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      // Kopf, Suche und die erste Verbindung stehen ohne Rollen im Fenster; nichts ragt aus der Liste
      await expect(screen.getByRole("searchbox", { name: "Search connections" })).toBeInViewport({ ratio: 1 });
      const first = screen.getByTestId("connection").first();
      await expect(first).toBeInViewport({ ratio: 1 });
      const row = (await first.boundingBox())!;
      const manage = (await first.getByRole("button", { name: "Manage" }).boundingBox())!;
      expect(manage.x + manage.width).toBeLessThanOrEqual(row.x + row.width + 1);
      expect(manage.width).toBeGreaterThanOrEqual(28);
      await shoot(page, browserName, `area-${theme}-${size.width}`);
    }
    // Der Tab trägt Namen und Icon des Bereichs; Neuladen bleibt hier
    await page.reload();
    await expect(page.getByTestId("connections-screen")).toBeVisible();
  });
}

// Elija 11.12.2026: alles ohne Maus. j/k (oder Pfeile) wandern durch die Liste, Enter öffnet, p hält an, r verbindet
// neu, ⌫ entfernt mit Rückfrage, / springt in die Suche, Esc löst die Auswahl – dieselben Tasten wie in Home.
test("Verbindungen nur mit der Tastatur: verbinden, anhalten, fortsetzen, suchen, entfernen", async ({ page, browserName }) => {
  await page.setViewportSize(SIZES[0]!);
  await open(page, "#connections");
  const screen = page.getByTestId("connections-screen");
  const current = screen.locator('[aria-current="true"]');
  await expect(page.getByTestId("connections-keys")).toContainText("move");

  // Bis zur Kalender-Verbindung muss jede sichtbare Konto- und Adressbuchzeile genau einmal erreichbar sein.
  const sequence = ["Gmail", "Google Calendar", "Google Contacts", "Google Workspace tools", "Google calendar link"];
  for (const name of sequence) {
    await page.keyboard.press("j");
    await expect(current).toHaveAttribute("aria-label", name);
    await expect(current).toBeInViewport();
  }
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("connection-dialog");
  await expect(dialog.getByLabel("Calendar link")).toBeFocused();
  await page.keyboard.type("https://calendar.test/work.ics");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  const work = screen.getByTestId("connection");
  await expect(work).toHaveAttribute("data-state", "connected");

  // Die neue Verbindung steht oben: j wählt sie, p hält an, p setzt fort, r holt neu
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await expect(current).toHaveAttribute("aria-label", "Work");
  await shoot(page, browserName, "keys-light-1280");
  await page.keyboard.press("p");
  await expect(work).toHaveAttribute("data-state", "paused");
  await page.keyboard.press("p");
  await expect(work).toHaveAttribute("data-state", "connected");
  await page.keyboard.press("r");
  await expect(work).toHaveAttribute("data-state", "connected");
  // gewählt ist eine Fläche, kein Rahmen: höchstens ein Fokusrahmen auf dem Bildschirm
  expect(await page.evaluate(() => document.querySelectorAll(":focus-visible").length)).toBeLessThanOrEqual(1);

  // Pfeile gehen genauso; am Ende der Liste bleibt die Auswahl stehen
  await page.keyboard.press("ArrowDown");
  await expect(current).toHaveAttribute("aria-label", "Gmail");
  await page.keyboard.press("k");
  await expect(current).toHaveAttribute("aria-label", "Work");
  await page.keyboard.press("k");
  await expect(current).toHaveAttribute("aria-label", "Work");

  // Aus der Suche (die Taste „/“ gehört der Hülle) geht ↓ in die Treffer; Esc leert das Feld
  const search = screen.getByRole("searchbox", { name: "Search connections" });
  await search.focus();
  await page.keyboard.type("linear");
  await page.keyboard.press("ArrowDown");
  await expect(current).toHaveAttribute("aria-label", "Linear");
  await search.focus();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");

  // ⌫ entfernt erst nach Rückfrage; Esc bricht ab, Enter bestätigt
  await page.keyboard.press("j");
  await page.keyboard.press("Backspace");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Remove Work?");
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(work).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await confirm.getByRole("button", { name: "Remove" }).focus();
  await page.keyboard.press("Enter");
  await expect(work).toHaveCount(0);
  // Die Rückfrage schließt, sobald das Entfernen fertig ist; bis dahin gehören die Tasten ihr.
  await expect(confirm).toHaveCount(0);
  // End und Home springen ans Ende und an den Anfang
  await page.keyboard.press("End");
  await expect(current).toHaveAttribute("data-testid", "connection-offer");
  await page.keyboard.press("Home");
  await expect(current).toHaveAttribute("aria-label", "Gmail");
  await page.keyboard.press("Escape");
  // Esc löst die Auswahl
  await page.keyboard.press("j");
  await expect(current).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(current).toHaveCount(0);
});

/**
 * Ein Anbieter wie Notion im Browser nachgestellt: Metadaten, Registrierung, Token und der MCP-Server selbst. Die
 * Anmelde-Seite öffnet der Test nicht wirklich; `__based.oauthOpen` liefert den Code, den der Anbieter schicken würde.
 */
async function fakeNotion(page: Page, live?: (tool:string,args:Record<string,unknown>)=>unknown) {
  const seen = { register: 0, bearer: [] as string[] };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, DELETE, OPTIONS", "access-control-expose-headers": "*" };
  const json = (body: unknown, status = 200) => ({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  await page.route("https://mcp.notion.com/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return route.fulfill(json({ resource: "https://mcp.notion.com/mcp", authorization_servers: ["https://mcp.notion.com"] }));
    if (url.pathname.startsWith("/.well-known/oauth-authorization-server")) {
      return route.fulfill(json({ issuer: "https://mcp.notion.com", authorization_endpoint: "https://mcp.notion.com/authorize", token_endpoint: "https://mcp.notion.com/token", registration_endpoint: "https://mcp.notion.com/register", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] }));
    }
    if (url.pathname === "/register") { seen.register++; return route.fulfill(json({ ...JSON.parse(req.postData() ?? "{}"), client_id: "based-test" }, 201)); }
    if (url.pathname === "/token") return route.fulfill(json({ access_token: "tok-1", token_type: "Bearer", expires_in: 3600, refresh_token: "ref-1" }));
    if (url.pathname === "/mcp") {
      const auth = req.headers()["authorization"] ?? "";
      if (!auth) return route.fulfill({ status: 401, headers: { ...cors, "www-authenticate": 'Bearer resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource/mcp"' }, body: "" });
      seen.bearer.push(auth);
      if (req.method() !== "POST") return route.fulfill({ status: 405, headers: cors, body: "" });
      const msg = JSON.parse(req.postData() ?? "{}") as { id?: number; method: string };
      if (msg.id === undefined) return route.fulfill({ status: 202, headers: cors, body: "" });
      if (msg.method === "initialize") return route.fulfill(json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "notion-test", version: "1" } } }));
      if (live && msg.method === "tools/list") {
        const tools = ["search", "fetch", "query-data-sources", "update-page", "create-pages"].map(name => ({
          name: "notion-" + name,
          inputSchema: { type: "object", properties: name === "query-data-sources" ? { data: { type: "object" } } : {} },
          annotations: { readOnlyHint: ["search", "fetch", "query-data-sources"].includes(name) },
        }));
        return route.fulfill(json({ jsonrpc: "2.0", id: msg.id, result: { tools } }));
      }
      if (live && msg.method === "tools/call") {
        const {name,arguments:args}=JSON.parse(req.postData()!).params;
        return route.fulfill(json({jsonrpc:"2.0",id:msg.id,result:{content:[{type:"text",text:JSON.stringify(live(name,args))}]}}));
      }
      if (msg.method === "tools/list") return route.fulfill(json({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "search", description: "Search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "update_page", description: "Edit a page", inputSchema: { type: "object" } }] } }));
      return route.fulfill(json({ jsonrpc: "2.0", id: msg.id, result: {} }));
    }
    return route.fulfill({ status: 404, headers: cors, body: "" });
  });
  return seen;
}

test("Marktplatz: Kategorien, Filter, Lesen/Schreiben je App, Google-Client, Anmeldung bei Notion", async ({ page, browserName }) => {
  await page.setViewportSize(SIZES[0]!);
  const seen = await fakeNotion(page);
  await open(page, "#connections");
  const market = page.getByTestId("connections-available");
  await expect(market.getByRole("heading", { name: "Connect your apps" })).toBeVisible();
  for (const name of ["Google", "Docs & notes", "Projects & code", "Developer platforms"]) await expect(market.getByRole("heading", { name, exact: true })).toBeVisible();
  // Googles sieben Werkzeuge sind ein Eintrag (eine Anmeldung); einzeln stehen sie unter „MCP servers“.
  const docs = market.getByRole("listitem", { name: "Google Docs", exact: true });
  const workspace = market.getByRole("listitem", { name: "Google Workspace tools", exact: true });
  await expect(market.getByRole("button", { name: "Connect Google Workspace tools" })).toHaveCount(1);
  await expect(docs).toHaveCount(0);
  await shoot(page, browserName, "market-light-1280");

  // Filter auf eine Kategorie, dann wieder alle
  await page.getByTestId("connections-category").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Docs & notes", exact: true }).click();
  await expect(market.getByRole("heading", { level: 3 })).toHaveText(["Docs & notes"]);
  await expect(market.getByRole("listitem", { name: "Notion", exact: true })).toBeVisible();
  await expect(market.getByRole("listitem", { name: "GitHub", exact: true })).toHaveCount(0);
  await page.getByTestId("connections-category").getByRole("button").click();
  await page.getByRole("menuitem", { name: "All", exact: true }).click();
  await expect(workspace.getByTestId("connection-how")).toHaveCount(0);

  // Ohne Server bleibt die manuelle Einrichtung erreichbar. Erst dort werden Zugangsdaten abgefragt.
  await workspace.getByRole("button", { name: "Connect Google Workspace tools" }).click();
  await expect(workspace.getByTestId("connection-how")).toHaveText("Works in Chat, agents and Drive · Reads and edits · Sign in with Google");
  const dialog = page.getByTestId("connection-dialog");
  // Felder in der Karte, kein Fenster (Elijá, 22.12.2026: „popups reduzieren“)
  await expect(workspace.getByTestId("connection-dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(dialog.getByLabel("Client ID")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Set up Google manually" }).click();
  await expect(dialog.getByTestId("google-client-hint")).toBeVisible();
  await dialog.getByLabel("Client ID").fill("not-a-client");
  await expect(dialog.getByText("A Google client ID ends with .apps.googleusercontent.com.").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Sign in with Google" })).toBeDisabled();
  await shoot(page, browserName, "google-client-light-1280");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Notion: Anmeldung ohne eigene App, danach verbunden mit den Werkzeugen des Servers
  await page.evaluate(() => {
    (globalThis as unknown as { __based: Record<string, unknown> }).__based.oauthOpen = async (url: URL) => {
      if (!url.searchParams.get("code_challenge")) throw new Error("no PKCE");
      return "code-from-notion";
    };
  });
  await market.getByRole("button", { name: "Connect Notion" }).click();
  await expect(dialog.getByText("Based's AI can read and make changes there")).toBeVisible();
  await dialog.getByRole("button", { name: "Sign in with Notion" }).click();
  await expect(dialog).toHaveCount(0);
  const row = page.getByTestId("connection").filter({ hasText: "Notion" });
  await expect(row).toHaveAttribute("data-state", "connected");
  await expect(row).toContainText("2 tools");
  expect(seen.register).toBe(1);
  expect(seen.bearer.every((b) => b === "Bearer tok-1")).toBe(true);
  // Kein Token in der Zeile oder im Record
  await expect(page.getByTestId("connections")).not.toContainText("tok-1");
  await page.getByRole("heading", { level: 1, name: "Connections" }).scrollIntoViewIfNeeded();
  await shoot(page, browserName, "market-connected-light-1280");
});

test("Die Liste bleibt stehen, wenn ein Formular oder eine Rückfrage auf- und zugeht", async ({ page, browserName }) => {
  await page.setViewportSize(SIZES[0]!);
  await open(page);
  await addCalendar(page, "Google calendar link", "https://calendar.test/work.ics");
  const row = page.getByTestId("connection").filter({ hasText: "Work" }), dialog = page.getByTestId("connection-dialog");
  // Abstand der Zeile zum Anfang der Seite, unabhängig davon, wie weit sie gerollt ist. Vorher verschwanden „Connect Google“
  // und „Add calendar“ bei offenem Formular: Die Leiste wurde 44 px niedriger und beim Schließen wieder höher. WebKit zieht
  // die Rollposition erst bei der nächsten Eingabe nach; der Klick auf „Edit…“ traf dann den Eintrag darunter.
  const top = () => row.evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest("[data-testid=connections]")!.getBoundingClientRect().top));
  const before = await top();
  await shoot(page, browserName, "bar-closed");
  await page.getByRole("button", { name: "Connect iCloud calendar link" }).click();
  await expect(dialog).toBeVisible();
  expect(await top(), "Formular offen").toBe(before);
  await page.getByTestId("connections").evaluate((el) => el.querySelector(".conn-bar")!.scrollIntoView({ block: "center" }));
  await shoot(page, browserName, "bar-open");
  // Die Knöpfe wirken weiter wie jedes andere „Connect“: Sie wechseln zum gewählten Dienst.
  await page.getByRole("button", { name: "Add calendar" }).click();
  await page.getByRole("menuitem", { name: /^Calendar link/ }).click();
  await expect(page.getByTestId("connection-offer").filter({ has: dialog })).toHaveAccessibleName("Calendar link");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await top(), "Formular zu").toBe(before);
  await row.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  expect(await top(), "Rückfrage offen").toBe(before);
});

test("Drive: „Connect Google Drive“ führt in den Marktplatz und öffnet gleich die Anmeldung", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#drive");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByTestId("drive-nav-google").click();
  await expect(page).toHaveURL(/#connections$/);
  // Google Drive hat keine eigene Karte (Teil der Workspace-Werkzeuge): die Felder stehen oben auf der Seite, kein Fenster.
  const top = page.getByRole("region", { name: "Connect Google Drive" });
  await expect(top.getByRole("heading", { name: "Connect Google Drive" })).toBeInViewport();
  await expect(top.getByTestId("connection-dialog").getByRole("button", { name: "Set up Google manually" })).toBeInViewport();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// Karten (22.12.2026, „Details echt passen“): in jeder Größe bleibt jede Zeile einer Karte in der Karte, und die Felder zum Verbinden stehen in der Karte statt in einem Fenster.
test("Karten: nichts läuft über den Rand, in drei Größen, mit und ohne offene Felder", async ({ page }) => {
  await open(page, "#connections");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const cards = page.getByTestId("connection-offer");
    await expect(cards.first()).toBeVisible();
    const over = await cards.evaluateAll((all) => all.flatMap((card) => {
      const box = card.getBoundingClientRect();
      return [...card.querySelectorAll("strong, .t-desc, .conn-fact, button")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5 || r.bottom > box.bottom + 0.5);
      }).map((el) => `${card.querySelector("strong")?.textContent}: ${el.textContent}`);
    }));
    expect(over, `${size.width} px`).toEqual([]);
    // Eine Fluchtlinie: Gruppenname und Karten beginnen an derselben Kante.
    const lefts = await page.getByTestId("connections-available").evaluate((el) => {
      const x = (sel: string) => Math.round(el.querySelector(sel)!.getBoundingClientRect().left);
      return [x(".conn-title"), x("[data-testid=connection-offer]")];
    });
    expect(new Set(lefts).size, `${size.width} px: ${lefts.join(", ")}`).toBe(1);
  }
  await page.setViewportSize(SIZES[1]!);
  await page.getByRole("button", { name: "Connect Gmail" }).click();
  const card = page.getByTestId("connection-offer").filter({ has: page.getByTestId("connection-dialog") });
  await expect(card).toHaveAttribute("data-open", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("connection-dialog")).toHaveCount(0);
});

test("Suche und Kategorie stehen in einer Zeile, und die gewählte Zeile endet unter der Titelleiste", async ({ page }) => {
  await open(page, "#connections");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const [search, category] = await Promise.all([page.getByTestId("connections-search").boundingBox(), page.getByTestId("connections-category").boundingBox()]);
    expect(Math.abs(search!.y + search!.height / 2 - category!.y - category!.height / 2), `${size.width} px`).toBeLessThanOrEqual(1);
    expect(search!.width, `${size.width} px`).toBeGreaterThan(category!.width);
  }
  await addCalendar(page, "Google calendar link", "https://calendar.test/work.ics");
  await page.setViewportSize({ width: 900, height: 400 });
  await expect(page.getByTestId("connection")).toHaveCount(1);
  const current = page.locator("[data-row][aria-current=true]");
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("connection")).toHaveAttribute("aria-current", "true");
  const bar = (await page.locator(".topbar").last().boundingBox())!;
  await expect.poll(async () => (await current.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

test("Tastatur: Enter auf „Connect“ führt ins Formular, auch nach der Prüfung, und die manuelle Einrichtung in „Client ID“", async ({ page }) => {
  await open(page, "#connections");
  for (const [name, first] of [["Google Workspace tools", "Google Drive"], ["Asana", undefined]] as const) {
    await page.getByRole("button", { name: `Connect ${name}`, exact: true }).press("Enter");
    const form = page.getByTestId("connection-dialog");
    await expect(form.getByRole("button", { name: /manually$/ })).toBeVisible();
    await expect(form.locator(":focus")).toHaveCount(1);
    if (first) await expect(form.getByRole("checkbox", { name: first })).toBeFocused();
    await form.getByRole("button", { name: /manually$/ }).press("Enter");
    await expect(form.getByLabel("Client ID")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  }
});

// Elijá, 22.12.2026: „für sowas wäre es gut einen prompt für die ai zu bekommen die die einrichtung übernehmen kann“,
// „in der app“. Wo die Einrichtung beim Anbieter umständlich ist, steht neben den Feldern „Copy setup prompt“.
test("Einrichtung beim Anbieter: „Copy setup prompt“ steht bei den Feldern für den Google-Client und bleibt in der Karte", async ({ page }) => {
  await open(page, "#connections");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    if (!(await page.getByTestId("connection-dialog").count())) await page.getByRole("button", { name: "Connect Google Workspace tools" }).click();
    const card = page.getByTestId("connection-offer").filter({ has: page.getByTestId("connection-dialog") });
    const prompt = card.getByTestId("setup-prompt");
    if (!await prompt.count()) await card.getByRole("button", { name: "Set up Google manually" }).click();
    await expect(prompt.getByRole("button", { name: "Copy setup prompt" })).toBeVisible();
    await expect(prompt).toContainText("You sign in, create the secret and paste it yourself.");
    // steht über den Feldern, die er füllt, und läuft nicht über den Rand
    const [a, b, box] = await Promise.all([prompt.boundingBox(), card.getByLabel("Client ID").boundingBox(), card.boundingBox()]);
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y);
    expect(a!.x + a!.width).toBeLessThanOrEqual(box!.x + box!.width + 0.5);
  }
});

// Fund aus dem Bilddurchlauf vom 24.12.2026: in der geführten Einrichtung liefen die Sätze in den nächsten Namen,
// weil die Zeilen im niedrigen Fenster schrumpften. Jede Zeile umschließt jetzt ihren Text, die Liste rollt.
test("Geführte Einrichtung: keine Zeile überlappt die nächste, in drei Größen", async ({ page }) => {
  await open(page, "#connections/setup");
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width: w, height: h });
    const rows = page.locator(".setup-options > .row");
    await expect(rows.first()).toBeVisible();
    const boxes = await rows.evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      const text = el.querySelector(".setup-description")!.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, textTop: text.top, textBottom: text.bottom };
    }));
    expect(boxes.length).toBeGreaterThan(2);
    for (const [i, b] of boxes.entries()) {
      expect(b.textTop, `Zeile ${i} bei ${w}: Text beginnt in der Zeile`).toBeGreaterThanOrEqual(b.top - 0.5);
      expect(b.textBottom, `Zeile ${i} bei ${w}: Text endet in der Zeile`).toBeLessThanOrEqual(b.bottom + 0.5);
      if (i > 0) expect(b.top, `Zeile ${i} bei ${w} beginnt nach der vorigen`).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - 0.5);
    }
  }
});

test("Live Notion through a fake MCP server, Quick Find, a mention and owner review",async({page})=>{
  const id="11111111-2222-4333-8444-555555555555";
  const doc={title:"Saffron diary",id,content:"# Garden\nA **yellow** flower",properties:{Season:"Spring"},schema:{Season:{type:"rich_text"}}};
  let writes=0;
  const searches:unknown[]=[];
  const seen=await fakeNotion(page,(name,args)=>{
    if(name==="notion-search"){
      searches.push(args.query);
      return {results:[{id,title:doc.title,type:"page"}]};
    }
    if(name==="notion-update-page"){
      writes++;
      if(args.command==="update_properties")Object.assign(doc.properties,args.properties);
      else {
        const [u]=args.content_updates as {old_str:string;new_str:string}[];
        doc.content=doc.content.replace(u!.old_str,u!.new_str);
      }
    }
    return doc;
  });
  await open(page,"#connections");
  await page.evaluate(()=>{(globalThis as unknown as {__based:Record<string,unknown>}).__based.oauthOpen=async()=>"fake-code";});
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Connect Notion").click();
  await button("Sign in with Notion").click();
  await expect(button("Open Notion")).toBeVisible();
  expect(seen.register).toBe(1);
  await button("Open Notion").click();
  await expect(page.getByTestId("notion-live")).toContainText("@notion: garden");
  await page.keyboard.press("ControlOrMeta+k");
  const query=page.getByRole("dialog",{name:"Quick Find"}).getByPlaceholder("Search workspace…");
  await query.fill("Private local notes");
  await page.waitForTimeout(500);
  expect(searches).toEqual([]);
  await query.fill("notion: Saffron");
  await page.getByTestId("qf-object").filter({hasText:doc.title}).click();
  expect(searches).toEqual(["saffron"]);
  const view=page.getByTestId("notion-live");
  await expect(view.locator("article strong")).toHaveText("yellow");
  const pageID=await page.evaluate(()=>(globalThis as unknown as {__based:{client:{command(q:unknown):Promise<string>}}}).__based.client.command({op:"createPage",title:"Botany"}));
  await page.goto("/#page-"+pageID);
  await page.getByTestId("block-editor").getByTestId("block-editor-tail").click();
  await page.keyboard.type("See @notion: Saffron");
  await page.getByTestId("mention-menu").getByRole("option",{name:/Saffron diary Notion/}).click();
  const mention=page.locator('.bx2-mention[data-object="based://notion/'+id+'"]').first();
  await expect(mention).toBeVisible();
  await mention.click();
  await button("Embed preview").click();
  const picker=page.getByTestId("notion-embed");
  await expect(picker).toBeVisible();
  await page.keyboard.type("Botany");
  await picker.getByRole("option",{name:/Botany/}).click();
  await expect(view).toContainText("Linked to Botany");
  await page.goto("/#page-"+pageID);
  const preview=page.getByTestId("notion-preview").first();
  await preview.scrollIntoViewIfNeeded();
  await expect(preview).toContainText("yellow");
  await expect(page.getByTestId("block-editor")).not.toContainText("yellow");
  await mention.click();
  for(const answer of ["Refuse","Approve change"]){
    await button("Replace text").click();
    await view.getByLabel("Exact text").fill("yellow");
    await view.getByLabel("New text").fill("purple");
    await button("Review change").click();
    await expect(view.getByRole("region",{name:"Notion changes"}).getByRole("button")).toHaveText(["Refuse","Approve change"]);
    expect(writes).toBe(0);
    await button(answer).click();
  }
  await expect(view.locator("article strong")).toHaveText("purple");
  await button("Edit Season").click();
  await view.getByLabel("New Season").fill("Autumn");
  await button("Review change").click();
  await button("Approve change").click();
  await expect(view.locator("dd")).toContainText("Autumn");
  expect(writes).toBe(2);
});

test("Live Notion database keeps a refused number editable and requires fresh approval", async ({ page }) => {
  const database = "44444444-2222-4333-8444-555555555555";
  const source = "collection://55555555-2222-4333-8444-555555555555";
  const row = "66666666-2222-4333-8444-555555555555";
  const schema = { Plant: { type: "title" }, Height: { type: "number" }, Color: { type: "select" } };
  const state = "<data-source-state>" + JSON.stringify({ schema }) + "</data-source-state>";
  const properties = { Plant: "Iris", Height: 3, Color: "Blue" };
  const queries: unknown[] = [];
  const writes: unknown[] = [];
  const seen = await fakeNotion(page, (name, args) => {
    if (name === "notion-search") return { results: [{ id: database, title: "Greenhouse", type: "database" }] };
    if (name === "notion-fetch" && args.id === database) return {
      metadata: { type: "database" }, title: "Greenhouse",
      text: '<database><data-source url="' + source + '">' + state + '</data-source></database>',
    };
    if (name === "notion-query-data-sources") {
      queries.push(args);
      return { results: [{ id: row, ...properties }] };
    }
    if (name === "notion-fetch" && args.id === source) return { text: state };
    if (name === "notion-fetch" && args.id === row) return {
      title: "Iris", text: '<page><ancestor-path><parent-data-source url="' + source + '" /></ancestor-path>' +
        "<properties>" + JSON.stringify(properties) + "</properties><content>Spring growth</content></page>",
    };
    if (name === "notion-update-page") {
      writes.push(args);
      if (writes.length === 1) return { success: false, error: "validation_error" };
      Object.assign(properties, args.properties);
      return { success: true };
    }
    throw new Error("Unexpected fake Notion call " + name);
  });
  await open(page, "#connections");
  await page.evaluate(() => { (globalThis as unknown as { __based: Record<string, unknown> }).__based.oauthOpen = async () => "fake-code"; });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Connect Notion").click();
  await button("Sign in with Notion").click();
  await button("Open Notion").click();
  const view = page.getByTestId("notion-live");
  await view.getByLabel("Find a page or database").fill("Greenhouse");
  await button("Greenhouse · Database").click();
  const table = view.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["Page", "Plant", "Height", "Color"]);
  await expect(table.getByRole("cell")).toHaveText(["Open row", "Iris", "3", "Blue"]);
  expect(queries).toEqual([{ data: { mode: "rows", data_source_url: source, limit: 25 } }]);
  await button("Open row").click();
  await button("Edit Height").click();
  const field = view.getByLabel("New Height");
  const values = view.getByRole("region", { name: "Notion changes" }).locator("pre");
  const update = (Height: number) => ({ page_id: row, command: "update_properties", properties: { Height } });
  await field.fill("8.5");
  await button("Review change").click();
  await expect(values).toHaveText(["3", "8.5"]);
  expect(writes).toEqual([]);
  await button("Approve change").click();
  await expect(view.getByRole("alert")).toContainText("Notion refused");
  await expect(field).toHaveValue("8.5");
  await field.fill("4.25");
  await button("Review change").click();
  await expect(values).toHaveText(["3", "4.25"]);
  expect(writes).toEqual([update(8.5)]);
  await button("Approve change").click();
  await expect(view.locator("dd").filter({ has: button("Edit Height") })).toContainText("4.25");
  await expect(button("Edit Color")).toHaveCount(0);
  expect(writes).toEqual([update(8.5), update(4.25)]);
  expect(seen.register).toBe(1);
});
