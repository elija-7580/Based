import { expect, test, type Page, type Route } from "@playwright/test";

// BSD-222: MCP-Connections – eigenen Server in den Einstellungen einrichten (Token verschlüsselt), Zustand
// „Connected · 2 tools“, dann ruft der Chat ein Werkzeug des Servers auf: schreibend → Freigabe-Karte → Allow.
// Seit 11.12.2026 auf der Seite „Connections“ (eine Liste für alle Verbindungen).
// Der Server ist ein Fake über page.route (Streamable HTTP mit JSON-Antworten, verlangt `Bearer good`).

const URL = "https://mcp.test/mcp";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "mcp-session-id",
};

async function fakeServer(page: Page) {
  const created: string[] = [];
  await page.route("https://mcp.test/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.headers()["authorization"] !== "Bearer good") return route.fulfill({ status: 401, headers: CORS, body: "unauthorized" });
    if (req.method() !== "POST") return route.fulfill({ status: 405, headers: CORS });
    const msg = req.postDataJSON() as { id?: number; method: string; params?: { name?: string; arguments?: { title?: string } } };
    if (msg.id === undefined) return route.fulfill({ status: 202, headers: CORS });
    const reply = (result: unknown) => route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) });
    switch (msg.method) {
      case "initialize": return reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "tracker", version: "1" } });
      case "tools/list": return reply({ tools: [
        { name: "list_issues", description: "List issues", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
        { name: "create_issue", description: "Create an issue", inputSchema: { type: "object", properties: { title: { type: "string" } } } },
      ] });
      case "tools/call":
        created.push(msg.params?.arguments?.title ?? "");
        return reply({ content: [{ type: "text", text: `Created issue #${created.length}: ${msg.params?.arguments?.title ?? ""}` }] });
      default: return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unknown" } }) });
    }
  });
  return created;
}

const mod = process.platform === "darwin" ? "Meta" : "Control";

test("eigener MCP-Server: einrichten, verbinden, Werkzeug im Chat mit Freigabe", async ({ page }) => {
  const created = await fakeServer(page);
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/#prefs-connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const section = page.getByTestId("connections");
  await expect(section.getByRole("heading", { name: "Connect your apps" })).toBeVisible();

  // Erst mit falschem Token: die Zeile sagt „Not connected“ und bietet „Reconnect“ an; Edit setzt das richtige.
  await section.getByRole("button", { name: "Connect Custom MCP server" }).click();
  const dialog = page.getByTestId("connection-dialog");
  await dialog.getByLabel("Name").fill("Tracker");
  await dialog.getByLabel("Server address").fill(URL);
  await dialog.getByLabel("Token").fill("bad");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  const row = section.getByTestId("connections-tools").getByRole("listitem", { name: "Tracker" });
  const manage = async (item: string) => {
    await row.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await expect(row.getByTestId("connection-state")).toHaveText("Not connected");
  await expect(row.getByRole("button", { name: "Reconnect Tracker" })).toBeVisible();
  await expect(page.getByTestId("connections-count")).toHaveText("1 needs attention");
  await manage("Edit…");
  await dialog.getByLabel("Token").fill("good");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(row.getByTestId("connection-state")).toHaveText("Connected");
  await expect(row.getByTestId("connection-detail")).toHaveText("mcp.test · 2 tools · chat only");
  // Läuft sie, stehen Zustand und Werkzeugzahl nur im Tooltip und für Vorlesehilfen da.
  await expect(row.getByTestId("connection-state")).toHaveClass("sr-only");
  await expect(page.getByTestId("connections-count")).toHaveCount(0);

  await section.getByRole("radio", { name: "MCP servers" }).click();
  await expect(section.getByRole("button", { name: "Add MCP server" })).toBeVisible();
  await expect(section.getByRole("button", { name: "Connect iCloud Mail and Calendar", exact: true })).toHaveCount(0);
  await expect(section.getByTestId("connections-available")).toHaveCount(0);
  await section.getByRole("button", { name: "Browse integrations" }).click();
  await expect(section.getByTestId("connections-available")).toBeVisible();
  await section.getByRole("button", { name: "Hide integrations" }).click();
  await expect(row.getByRole("button", { name: "Manage Tracker" })).toBeVisible();
  await row.getByText("Tracker", { exact: true }).click();
  await expect(dialog.getByLabel("Server address")).toHaveValue(URL);
  await expect(dialog.getByTestId("mcp-access")).toContainText("Chat only");
  await page.keyboard.press("Escape");
  await section.getByRole("radio", { name: "All connections" }).click();

  // Chat: das Skript ruft das schreibende Werkzeug; „Ask before edits“ fragt.
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(s: unknown): void } }).__basedChat.useScript([
    { text: "I'll file it." },
    { tool: "mcp__tracker__create_issue", input: { title: "From chat" } },
    { text: "Filed." },
  ]));
  await page.keyboard.press(`${mod}+j`);
  const panel = page.getByTestId("chat-panel");
  await panel.getByLabel("Ask Based").fill("File an issue");
  await panel.getByLabel("Ask Based").press("Enter");
  const card = panel.getByTestId("tool-card");
  await expect(card).toHaveAttribute("data-status", "waiting");
  expect(created).toEqual([]);
  await card.getByRole("button", { name: "Allow" }).click();
  await expect(card).toHaveAttribute("data-status", "done");
  expect(created).toEqual(["From chat"]);
  await expect(panel.getByTestId("assistant-message").last()).toHaveAttribute("data-done", "");

  // Ausschalten trennt; Entfernen löscht die Zeile.
  await page.keyboard.press(`${mod}+j`);
  await manage("Pause");
  await expect(row.getByTestId("connection-state")).toHaveText("Paused");
  await manage("Remove");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  await section.getByRole("radio", { name: "MCP servers" }).click();
  const empty = section.getByTestId("connections-empty");
  await expect(empty.getByRole("heading")).toHaveText("No MCP servers yet");
  // Der Knopf steht genau einmal da: im Leerzustand, nicht noch einmal in der Leiste.
  await expect(section.getByRole("button", { name: "Add MCP server" })).toHaveCount(1);
  await empty.getByRole("button", { name: "Add MCP server" }).click();
  await expect(dialog.getByLabel("Server address")).toBeVisible();
});
