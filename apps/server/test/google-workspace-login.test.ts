// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectionLogin } from "../src/google-workspace-login.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { get, post, startApp } from "./helpers.js";

const client = { client_id: "example.apps.googleusercontent.com", client_secret: "test-application-secret" };
const redirect = "https://based.test/oauth/callback";
const docs = "https://www.googleapis.com/auth/documents";
const tools = [{ id: randomUUID(), service: "google-docs" }, { id: randomUUID(), service: "google-sheets" }];
const tokens = { access_token: "test-access", refresh_token: "test-refresh", token_type: "Bearer" };
afterEach(() => vi.unstubAllEnvs());

it("keeps the Workspace agent client separate from mail and rejects a partial override", async () => {
  const agentID = "agent.apps.googleusercontent.com";
  vi.stubEnv("BASED_GMAIL_CLIENT_ID", client.client_id).stubEnv("BASED_GMAIL_CLIENT_SECRET", client.client_secret)
    .stubEnv("BASED_GOOGLE_WORKSPACE_CLIENT_ID", agentID).stubEnv("BASED_GOOGLE_WORKSPACE_CLIENT_SECRET", "");
  const app = await startApp();
  try {
    const base = app.url + "/connections/v1/google/start";
    expect((await post(base, { redirect, tools })).status).toBe(400);
    vi.stubEnv("BASED_GOOGLE_WORKSPACE_CLIENT_SECRET", "test-agent-secret");
    const agent = await post(base, { redirect, tools });
    const mail = await post(app.url + "/mail/v1/gmail/start", { redirect });
    expect(new URL(String(agent.body?.url)).searchParams.get("client_id")).toBe(agentID);
    expect(new URL(String(mail.body?.url)).searchParams.get("client_id")).toBe(client.client_id);
    expect(JSON.stringify([agent, mail])).not.toContain("test-agent-secret");
  } finally { await app.close(); }
});

it("offers only configured sign-in, exchanges one code and keeps all credentials on the server", async () => {
  vi.stubEnv("BASED_GMAIL_CLIENT_ID", client.client_id).stubEnv("BASED_GMAIL_CLIENT_SECRET", "");
  let exchange: URLSearchParams | undefined;
  const scope = docs + " https://www.googleapis.com/auth/spreadsheets";
  const app = await startApp({ mail: { googleFetch: async (target, init) => {
    expect(target).toBe("https://oauth2.googleapis.com/token");
    exchange = init?.body as URLSearchParams;
    return Response.json({ ...tokens, scope });
  } } });
  try {
    const base = app.url + "/connections/v1";
    const start = () => post(base + "/google/start", { redirect, tools });
    expect((await get(base)).body?.googleWorkspace).toBe(false);
    expect((await start()).status).toBe(400);
    vi.stubEnv("BASED_GMAIL_CLIENT_SECRET", client.client_secret);
    expect((await get(base)).body?.googleWorkspace).toBe(true);
    const begun = await start();
    const url = new URL(String(begun.body?.url));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(scope);
    expect(url.searchParams.get("client_id")).toBe(client.client_id);
    const finish = () => post(base + "/google/finish", { state: begun.body?.state, code: "consent" });
    const answer = await finish();
    expect(answer.status).toBe(200);
    expect(exchange?.get("client_secret")).toBe(client.client_secret);
    expect(createHash("sha256").update(exchange!.get("code_verifier")!).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
    expect((await finish()).status).toBe(400);
    const list = (await get(base)).body;
    expect(list?.connections).toHaveLength(2);
    expect(JSON.stringify([begun, answer, list])).not.toMatch(/test-application-secret|test-access|test-refresh/);
    expect(await app.mail.accounts()).toEqual([]);
  } finally { await app.close(); }
});

it("limits consent to catalog tools and commits nothing on cancellation, partial consent or a device change", async () => {
  const shared = new SharedAccounts();
  const request = vi.fn(async () => Response.json({ ...tokens, scope: docs }));
  const login = new ConnectionLogin(shared, () => client, request);
  const start = () => login.start({ redirect, tools }, "one");
  const finish = (state: string, device = "one", active = true) => login.finish({ state, code: "test" }, device, () => active, new AbortController().signal);
  try {
    expect(() => login.start({ redirect, tools: [{ id: randomUUID(), service: "notion" }] }, "one")).toThrow();
    expect(() => login.start({ redirect: "http://based.test/oauth/callback", tools }, "one")).toThrow();
    expect(() => login.start({ redirect, tools: [...tools, tools[0]!] }, "one")).toThrow();
    const { state } = start();
    await expect(finish(state, "two")).rejects.toThrow(/this device/);
    expect(request).not.toHaveBeenCalled();
    await expect(finish(state)).rejects.toThrow(/Nothing was added/);
    const single = () => login.start({ redirect, tools: tools.slice(0, 1) }, "one").state;
    await expect(finish(single(), "one", false)).rejects.toMatchObject({ status: 403 });
    const canceled = new AbortController();
    canceled.abort();
    await expect(login.finish({ state: single(), code: "test" }, "one", () => true, canceled.signal)).rejects.toThrow();
    expect(shared.connections()).toEqual([]);
  } finally { shared.close(); }
});

it("renews at Google, then reconnects a revoked grant once without replacing another connection", async () => {
  const url = "https://docsmcp.googleapis.com/mcp/v1";
  let revoked = false;
  const shared = new SharedAccounts({ fetch: async (target, init) => {
    if (target === url) return new Response(null, { status: !revoked && new Headers(init?.headers).get("authorization") === "Bearer renewed" ? 200 : 401 });
    expect(target).toBe("https://oauth2.googleapis.com/token");
    expect((init?.body as URLSearchParams).get("grant_type")).toBe("refresh_token");
    return revoked ? new Response(null, { status: 400 }) : Response.json({ access_token: "renewed", scope: docs });
  } });
  const login = new ConnectionLogin(shared, () => client, async () => Response.json({ ...tokens, scope: docs }));
  const start = () => login.start({ redirect, tools: tools.slice(0, 1) }, "one").state;
  const finish = (state: string) => login.finish({ state, code: "test" }, "one", () => true, new AbortController().signal);
  const call = () => shared.fetchFor(tools[0]!.id)(url, { method: "POST", body: "{}" });
  try {
    await finish(start());
    expect((await call()).status).toBe(200);
    expect(() => start()).toThrow(/already exists/);
    revoked = true;
    await expect(call()).rejects.toMatchObject({ signIn: true });
    const first = start(), second = start();
    await finish(second);
    await expect(finish(first)).rejects.toThrow(/changed/);
    expect(shared.connections()).toMatchObject([{ id: tools[0]!.id, signIn: false }]);
  } finally { shared.close(); }
});
