// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server für apps/web/e2e/shared-accounts.spec.ts: der echte Based-Server, nur das Netz dahinter ist nachgestellt
// (ein MCP-Dienst mit Token, ein Modell-Anbieter). Meldet Adresse und Token, danach auf Zuruf, wer zuletzt anfragte.
import { addConnection, connectionFromCatalog, MCP_CATALOG } from "@based/brain";
import { DRIVE_MCP_URL } from "../src/google-drive.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { ServerAgents } from "../src/agent-engine.js";
import { FakeKDrive } from "./fake-kdrive.js";
import { startApp, TOKEN } from "./helpers.js";

process.env.BASED_ASANA_CLIENT_ID = "test-asana-app";
process.env.BASED_ASANA_CLIENT_SECRET = "test-asana-secret";
const seen: string[] = [];
let token = "good";
const kdrive = new FakeKDrive().put("Offers/").put("Offers/Berlin.md", "# Offer").put("Contracts/").put("Notes.txt", "Hello");
/** Dienst „Tracker“ unter https://tracker.example/mcp. */
const mcp = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url) === "https://app.asana.com/-/oauth_token") {
    const form = init?.body as URLSearchParams;
    if (form.get("code") !== "test-consent" || form.get("client_secret") !== "test-asana-secret" || !form.get("code_verifier"))
      return new Response(null, { status: 400 });
    token = "good";
    return Response.json({ access_token: "test-asana-access", refresh_token: "test-asana-refresh", token_type: "Bearer" });
  }
  if (kdrive.handles(String(url))) { seen.push(`kdrive ${init?.method}`); return kdrive.fetch(url, init); }
  // Google Drive: Dateiansicht (REST) und MCP-Server mit derselben Anmeldung.
  if (String(url).startsWith("https://www.googleapis.com/drive/v3/files")) {
    seen.push(`www.googleapis.com ${new Headers(init?.headers).get("authorization")}`);
    return Response.json({ files: [{ id: "deals", name: "Deals", mimeType: "application/vnd.google-apps.folder" }, { id: "offer", name: "Offer Berlin.pdf", mimeType: "application/pdf", size: "24000" }] });
  }
  const auth = new Headers(init?.headers).get("authorization");
  seen.push(`${new URL(String(url)).host} ${auth}`);
  const expected = String(url) === "https://mcp.asana.com/v2/mcp" && token === "good" ? "test-asana-access" : token;
  if (auth !== `Bearer ${expected}`) return new Response("unauthorized", { status: 401 });
  const msg = JSON.parse(String(init?.body)) as { id?: number; method: string };
  if (msg.id === undefined) return new Response(null, { status: 202 });
  const result = msg.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "tracker", version: "1" } }
    : msg.method === "tools/list" ? { tools: [
      { name: "list_issues", description: "List issues", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
      { name: "create_issue", description: "Create an issue", inputSchema: { type: "object", properties: { title: { type: "string" } } } },
    ] }
    : { content: [{ type: "text", text: "Fix login" }] };
  return Response.json({ jsonrpc: "2.0", id: msg.id, result });
}) as typeof fetch;

/** Anbieter mit der Schnittstelle von OpenAI. */
const model = async (url: string, init: RequestInit) => {
  seen.push(`${new URL(url).host} ${new Headers(init.headers).get("authorization")}`);
  const frame = (v: unknown) => `data: ${JSON.stringify(v)}\n\n`;
  return new Response(frame({ choices: [{ index: 0, delta: { role: "assistant", content: "Hello from the shared key." } }] }) + frame({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
};

const shared = new SharedAccounts({ fetch: mcp });
const app = await startApp({ allowedOrigin: process.argv[2], scheduleEvery: false, shared, agentModels: (store) => new ServerAgents(store, { env: {}, shared, fetch: model }) });
process.on("message", (m: { token?: string; drive?: boolean }) => {
  if (m.token) token = m.token;
  if (m.drive) {
    addConnection(app.sync.store, { ...connectionFromCatalog(MCP_CATALOG.find((e) => e.id === "google-drive")!), exposeToAgents: true }, "drive");
    shared.putConnection("drive", DRIVE_MCP_URL, { auth: "oauth", oauth: { tokens: { access_token: token, token_type: "Bearer" } } });
  }
  process.send?.({ seen: [...seen] }); });
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
process.send?.({ url: app.url, token: TOKEN });
