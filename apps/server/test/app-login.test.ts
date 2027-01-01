// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { registeredApps } from "../src/google-workspace-login.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { get, post, startApp } from "./helpers.js";

const redirect = "https://based.test/oauth/callback";
afterEach(() => vi.unstubAllEnvs());

it.each(registeredApps)("connects $name with one server registration and renews only at its token endpoint", async entry => {
  const id = randomUUID(), tools = [{ id, service: entry.id }];
  const prefix = "BASED_" + entry.id.toUpperCase() + "_CLIENT_";
  vi.stubEnv(prefix + "ID", "test-app").stubEnv(prefix + "SECRET", "");
  const calls: URLSearchParams[] = [];
  const shared = new SharedAccounts({ fetch: async (target, init) => {
    if (target === entry.url) return new Response(null, { status: new Headers(init?.headers).get("authorization") === "Bearer renewed" ? 200 : 401 });
    expect(target).toBe(entry.ownApp!.token);
    expect(init?.redirect).toBe("error");
    const params = init?.body as URLSearchParams;
    calls.push(params);
    return Response.json({ access_token: calls.length > 1 ? "renewed" : "test-access", token_type: "bearer",
      refresh_token: "test-refresh", ...(entry.scopes ? { scope: entry.scopes.join(",") } : {}) });
  } });
  const app = await startApp({ shared });
  try {
    const base = app.url + "/connections/v1", path = base + "/apps/" + entry.id;
    const start = () => post(path + "/start", { redirect, tools });
    expect((await get(base)).body?.appSignIns).not.toContain(entry.id);
    expect((await start()).status).toBe(400);
    vi.stubEnv(prefix + "SECRET", "test-secret");
    expect((await get(base)).body?.appSignIns).toContain(entry.id);
    expect((await post(path + "/start", { redirect, tools: [{ id, service: "google-docs" }] })).status).toBe(400);
    expect((await post(path + "/start", { redirect, tools, url: entry.url })).status).toBe(400);
    const begun = await start();
    expect(begun.status).toBe(200);
    const auth = new URL(String(begun.body?.url));
    expect(auth.origin + auth.pathname).toBe(entry.ownApp!.authorize);
    expect(auth.searchParams.get("client_id")).toBe("test-app");
    expect(auth.searchParams.get("redirect_uri")).toBe(redirect);
    expect(auth.searchParams.get("scope")).toBe(entry.scopes?.join(" ") ?? null);
    if (entry.id === "dropbox") expect(auth.searchParams.get("token_access_type")).toBe("offline");
    const body = { state: begun.body?.state, code: "consent" };
    expect((await post(base + "/google/finish", body)).status).toBe(400);
    const finish = await post(path + "/finish", body);
    expect(finish.status).toBe(200);
    expect((await post(path + "/finish", body)).status).toBe(400);
    expect(calls).toHaveLength(1);
    expect(createHash("sha256").update(calls[0]!.get("code_verifier")!).digest("base64url")).toBe(auth.searchParams.get("code_challenge"));
    expect((await shared.fetchFor(id)(entry.url!, { method: "POST", body: "{}" })).status).toBe(200);
    expect(calls.map(c => c.get("client_secret"))).toEqual(["test-secret", "test-secret"]);
    expect(calls[1]!.get("refresh_token")).toBe("test-refresh");
    expect((await start()).status).toBe(400);
    expect(JSON.stringify([begun, finish, (await get(base)).body])).not.toMatch(/test-secret|test-access|test-refresh|renewed/);
  } finally { await app.close(); }
});
