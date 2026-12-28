// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { BasedOAuthProvider, beginSignIn, finishSignIn, hasOwnApp, hasSignIn, renewSignIn, SignInRequired, storeOwnApp, type FetchLike, type OAuthVault } from "../src/mcp/oauth.js";

const vault = (): OAuthVault & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getSecret: async (k) => data.get(k), setSecret: async (k, v) => { if (v === undefined) data.delete(k); else data.set(k, v); } };
};

const MCP = "https://mcp.example.test/mcp";
const AS = "https://auth.example.test";

/** Ein Anbieter mit Metadaten, Registrierung zur Laufzeit und Token-Endpunkt; zählt, was ankommt. */
function fakeProvider() {
  const seen: { register: unknown[]; token: URLSearchParams[] } = { register: [], token: [] };
  const fetchFn: FetchLike = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.href);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return json({ resource: MCP, authorization_servers: [AS] });
    if (url.origin === AS && url.pathname.startsWith("/.well-known/oauth-authorization-server")) {
      return json({ issuer: AS, authorization_endpoint: `${AS}/authorize`, token_endpoint: `${AS}/token`, registration_endpoint: `${AS}/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none", "client_secret_post"] });
    }
    if (url.origin === AS && url.pathname === "/register") {
      const body = JSON.parse(String(init?.body));
      seen.register.push(body);
      return json({ ...body, client_id: "dyn-1" }, 201);
    }
    if (url.origin === AS && url.pathname === "/token") {
      const p = new URLSearchParams(String(init?.body));
      seen.token.push(p);
      if (p.get("grant_type") === "refresh_token" && p.get("refresh_token") !== "r1") return json({ error: "invalid_grant" }, 400);
      return json({ access_token: p.get("grant_type") === "refresh_token" ? "a2" : "a1", token_type: "Bearer", expires_in: 3600, ...(p.get("grant_type") === "authorization_code" ? { refresh_token: "r1" } : {}) });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchFn, seen };
}

describe("Anmeldung per Browser für MCP-Server", () => {
  it("registriert Based, liefert die Anmelde-Adresse mit PKCE und tauscht den Code gegen Tokens im Gerätespeicher", async () => {
    const v = vault();
    const { fetchFn, seen } = fakeProvider();
    const opts = { key: "mcp-oauth:c1", name: "Example", vault: v, redirectUrl: "http://127.0.0.1:4321/oauth/callback", scopes: ["read", "write"] };
    const begun = await beginSignIn(MCP, opts, fetchFn);
    if ("done" in begun) throw new Error("expected redirect");
    expect(begun.url.origin + begun.url.pathname).toBe(`${AS}/authorize`);
    expect(begun.url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(begun.url.searchParams.get("client_id")).toBe("dyn-1");
    expect(begun.url.searchParams.get("redirect_uri")).toBe(opts.redirectUrl);
    expect(begun.state).not.toBe("");
    expect(seen.register).toHaveLength(1);
    expect(await hasSignIn(v, "mcp-oauth:c1")).toBe(false);

    await finishSignIn(MCP, begun.provider, "code-1", opts.scopes, fetchFn);
    expect(seen.token.at(-1)!.get("code")).toBe("code-1");
    expect(seen.token.at(-1)!.get("code_verifier")).toBeTruthy();
    expect(await hasSignIn(v, "mcp-oauth:c1")).toBe(true);
    // Das Geheimnis steht nur im Gerätespeicher, nie im Klartext anderswo
    expect(JSON.parse(v.data.get("mcp-oauth:c1")!).tokens.refresh_token).toBe("r1");

    // Im Hintergrund erneuern: ohne Browser, das Refresh-Token bleibt erhalten
    const bg = new BasedOAuthProvider({ key: "mcp-oauth:c1", name: "Example", vault: v, redirectUrl: "" });
    await renewSignIn(MCP, bg, undefined, fetchFn);
    expect((await bg.tokens())?.access_token).toBe("a2");
    expect((await bg.tokens())?.refresh_token).toBe("r1");
    expect(seen.register).toHaveLength(1);
  });

  it("ohne gültige Anmeldung meldet das Erneuern „neu anmelden“ statt ein Fenster zu öffnen", async () => {
    const v = vault();
    const { fetchFn } = fakeProvider();
    await v.setSecret("mcp-oauth:c2", JSON.stringify({ tokens: { access_token: "old", token_type: "Bearer", refresh_token: "expired" }, client: { client_id: "dyn-1" }, redirect: "http://127.0.0.1:1/oauth/callback" }));
    const bg = new BasedOAuthProvider({ key: "mcp-oauth:c2", name: "Example", vault: v, redirectUrl: "" });
    await expect(renewSignIn(MCP, bg, undefined, fetchFn)).rejects.toBeInstanceOf(SignInRequired);
  });

  it("fester Client (Google): keine Registrierung, Zusatz-Parameter für das Refresh-Token", async () => {
    const v = vault();
    const { fetchFn, seen } = fakeProvider();
    const begun = await beginSignIn(MCP, { key: "mcp-oauth:g", name: "Google Docs", vault: v, redirectUrl: "http://127.0.0.1:4321/oauth/callback", client: { client_id: "abc.apps.googleusercontent.com", client_secret: "s" }, authParams: { access_type: "offline", prompt: "consent" } }, fetchFn);
    if ("done" in begun) throw new Error("expected redirect");
    expect(seen.register).toHaveLength(0);
    expect(begun.url.searchParams.get("client_id")).toBe("abc.apps.googleusercontent.com");
    expect(begun.url.searchParams.get("access_type")).toBe("offline");
    expect(begun.url.searchParams.get("prompt")).toBe("consent");
  });

  it("eigene App des Nutzers (Slack, Asana …): nie registrieren, auch bei anderem Port; ein falsches Geheimnis löscht sie nicht", async () => {
    const v = vault(), key = "mcp-oauth:own";
    const { fetchFn, seen } = fakeProvider();
    await storeOwnApp(v, key, { client_id: " app-1 ", client_secret: " s3cret " });
    expect(await hasOwnApp(v, key)).toBe(true);
    for (const port of [1, 2]) {
      const redirectUrl = `http://127.0.0.1:${port}/oauth/callback`;
      const begun = await beginSignIn(MCP, { key, name: "Own", vault: v, redirectUrl }, fetchFn);
      if ("done" in begun) throw new Error("expected redirect");
      expect(begun.url.searchParams.get("client_id")).toBe("app-1");
      expect(begun.url.href).not.toContain("s3cret");
      await finishSignIn(MCP, begun.provider, "code", undefined, fetchFn);
      expect(seen.token.at(-1)!.get("client_secret")).toBe("s3cret");
    }
    const refuse: FetchLike = async (input, init) => String(input).endsWith("/token")
      ? new Response(JSON.stringify({ error: "invalid_client", error_description: "Bad secret" }), { status: 401, headers: { "content-type": "application/json" } }) : fetchFn(input, init);
    const bg = new BasedOAuthProvider({ key, name: "Own", vault: v, redirectUrl: "" });
    await expect(renewSignIn(MCP, bg, undefined, refuse)).rejects.toThrow("Own does not accept this client ID and secret.");
    expect(seen.register).toHaveLength(0);
    expect(await hasOwnApp(v, key)).toBe(true);
  });

  it("ein für eine andere Rückkehr-Adresse registrierter Client wird neu registriert (Port des lokalen Servers)", async () => {
    const v = vault();
    await v.setSecret("mcp-oauth:c3", JSON.stringify({ client: { client_id: "old" }, redirect: "http://127.0.0.1:1/oauth/callback" }));
    const p = new BasedOAuthProvider({ key: "mcp-oauth:c3", name: "X", vault: v, redirectUrl: "http://127.0.0.1:2/oauth/callback" });
    expect(await p.clientInformation()).toBeUndefined();
    const bg = new BasedOAuthProvider({ key: "mcp-oauth:c3", name: "X", vault: v, redirectUrl: "" });
    expect(await bg.clientInformation()).toEqual({ client_id: "old" });
  });
});
