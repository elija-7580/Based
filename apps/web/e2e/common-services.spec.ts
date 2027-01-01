// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Häufige Dienste im Katalog (Elijá, 28.12.2026: „Die häufigsten Dienste“). Asana steht für alle, die keine
// Registrierung zur Laufzeit anbieten: der Nutzer trägt Kennung und Geheimnis seiner eigenen App ein. Der Dienst ist
// nachgestellt; `__based.oauthOpen` liefert den Code, den der Anbieter schicken würde.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/haeufige-dienste-<name>.png.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";

const SHOTS = join("test-results", "screens");
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;

async function fakeAsana(page: Page, secret: string) {
  const seen = { register: 0, secrets: [] as (string | null)[], authorization: [] as string[] };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, DELETE, OPTIONS", "access-control-expose-headers": "*" };
  const json = (body: unknown, status = 200) => ({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  await page.route(/^https:\/\/(mcp|app)\.asana\.com\//, async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return route.fulfill(json({ resource: "https://mcp.asana.com/v2/mcp", authorization_servers: ["https://app.asana.com"] }));
    if (url.pathname.startsWith("/.well-known/oauth-authorization-server")) return route.fulfill(json({ issuer: "https://app.asana.com", authorization_endpoint: "https://app.asana.com/-/oauth_authorize", token_endpoint: "https://app.asana.com/-/oauth_token", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_post"] }));
    if (url.pathname.endsWith("/register")) { seen.register++; return route.fulfill(json({ error: "unsupported" }, 400)); }
    if (url.pathname === "/-/oauth_token") {
      const form = new URLSearchParams(req.postData() ?? "");
      seen.secrets.push(form.get("client_secret"));
      return route.fulfill(form.get("client_secret") === secret ? json({ access_token: "asana-token", token_type: "Bearer", expires_in: 3600, refresh_token: "asana-refresh" }) : json({ error: "invalid_client", error_description: "The client secret is wrong." }, 401));
    }
    if (url.pathname === "/v2/mcp") {
      const auth = req.headers()["authorization"] ?? "";
      if (!auth) return route.fulfill({ status: 401, headers: { ...cors, "www-authenticate": 'Bearer resource_metadata="https://mcp.asana.com/.well-known/oauth-protected-resource/v2/mcp"' }, body: "" });
      seen.authorization.push(auth);
      if (req.method() !== "POST") return route.fulfill({ status: 405, headers: cors, body: "" });
      const msg = JSON.parse(req.postData() ?? "{}") as { id?: number; method: string };
      if (msg.id === undefined) return route.fulfill({ status: 202, headers: cors, body: "" });
      const result = msg.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "asana-test", version: "1" } }
        : msg.method === "tools/list" ? { tools: [{ name: "get_tasks", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "create_task", inputSchema: { type: "object" } }] } : {};
      return route.fulfill(json({ jsonrpc: "2.0", id: msg.id, result }));
    }
    return route.fulfill({ status: 404, headers: cors, body: "" });
  });
  return seen;
}

async function open(page: Page, theme: "light" | "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/#connections");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function shoot(page: Page, browser: string, name: string) {
  if (!process.env.BASED_SCREENSHOTS || browser !== "chromium") return;
  await page.screenshot({ path: join(SHOTS, `haeufige-dienste-${name}.png`) });
}

for (const theme of ["light", "dark"] as const) {
  test(`Häufige Dienste (${theme}): eigene App bei Asana eintragen, falsches Geheimnis erklären, verbinden`, async ({ page, browserName }) => {
    await page.setViewportSize(SIZES[0]);
    const seen = await fakeAsana(page, "right-secret");
    await open(page, theme);
    const market = page.getByTestId("connections-available");
    for (const name of ["Slack", "Jira and Confluence", "Asana", "ClickUp", "Todoist", "HubSpot", "PayPal", "Dropbox"]) {
      await expect(market.getByRole("listitem", { name, exact: true })).toBeVisible();
    }
    // Logos statt Buchstaben (Elijá, 28.12.2026), einfarbig wie mehrfarbig.
    await expect(market.getByRole("listitem", { name: "Slack", exact: true }).locator('[data-service="slack"] path')).toHaveCount(4);
    await expect(market.getByRole("listitem", { name: "Asana", exact: true }).locator('[data-logo="asana"]')).toBeVisible();
    await expect(market.locator(".conn-letter")).toHaveText(["O", "F"]);
    await market.getByRole("listitem", { name: "Slack", exact: true }).scrollIntoViewIfNeeded();
    await shoot(page, browserName, `katalog-${theme}`);

    await page.evaluate(() => { (globalThis as unknown as { __based: Record<string, unknown> }).__based.oauthOpen = async (url: URL) => {
      if (url.searchParams.get("client_id") !== "asana-app") throw new Error("wrong client");
      return "code";
    }; });
    await market.getByRole("button", { name: "Connect Asana" }).click();
    const form = page.getByTestId("connection-dialog"), submit = form.getByRole("button", { name: "Sign in with Asana" });
    await expect(form.getByLabel("Client secret")).toHaveCount(0);
    await form.getByRole("button", { name: "Set up Asana manually" }).click();
    await expect(form.getByTestId("own-app-hint")).toContainText("Asana needs a registered MCP app.");
    await expect(form.getByLabel("Redirect address")).toHaveValue(/^http/);
    await expect(submit).toBeDisabled();
    await form.getByLabel("Client ID").fill("asana-app");
    await form.getByLabel("Client secret").fill("wrong-secret");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await form.scrollIntoViewIfNeeded();
      expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth), `${size.width} px`).toBe(true);
      await shoot(page, browserName, `eigene-app-${theme}-${size.width}`);
    }
    await page.setViewportSize(SIZES[0]);
    await submit.click();
    await expect(form.getByTestId("connection-error")).toHaveText("Asana does not accept this client ID and secret. Check both and try again.");
    // Der abgelehnte Versuch hinterlässt keine Verbindung.
    await expect(page.getByTestId("connection").filter({ hasText: "Asana" })).toHaveCount(0);
    await form.getByLabel("Client secret").fill("right-secret");
    await submit.click();
    const row = page.getByTestId("connection").filter({ hasText: "Asana" });
    await expect(row).toHaveAttribute("data-state", "connected");
    await expect(row).toContainText("2 tools");
    expect(seen.register).toBe(0);
    // Danach kommt höchstens das Erneuern vor dem ersten Verbinden, mit demselben Geheimnis.
    expect([...new Set(seen.secrets)]).toEqual(["wrong-secret", "right-secret"]);
    expect(seen.authorization.every((a) => a === "Bearer asana-token")).toBe(true);
    await expect(page.getByTestId("connections")).not.toContainText("right-secret");
  });
}
