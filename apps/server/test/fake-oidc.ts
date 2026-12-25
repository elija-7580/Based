// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Test-Anbieter für den Firmen-Login: ein kleiner OpenID-Connect-Server auf Loopback mit erfundenen Personen. Er
// prüft wie ein echter: Client-Secret, Rückkehradresse, PKCE, jeder Code genau einmal. Nur für Tests.
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";

export interface FakePerson { sub: string; name: string; email?: string; email_verified?: boolean; [claim: string]: unknown }

export async function fakeOidc(opts: { clientID?: string; clientSecret?: string; port?: number } = {}) {
  const clientID = opts.clientID ?? "based-test", clientSecret = opts.clientSecret ?? "test-client-secret";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map<string, { person: FakePerson; nonce: string; redirect: string; challenge: string }>();
  const state = {
    people: [] as FakePerson[],
    /** Tests verbiegen damit das ID-Token oder unterschreiben es falsch. */
    claims: undefined as ((c: JWTPayload) => JWTPayload) | undefined,
    sign: undefined as ((c: JWTPayload) => Promise<string>) | undefined,
    issuer: "",
    tokenRequests: 0,
  };
  const body = async (req: IncomingMessage) => { let s = ""; for await (const c of req) s += String(c); return new URLSearchParams(s); };

  const server = createServer((req, res) => void (async () => {
    const url = new URL(req.url ?? "/", state.issuer);
    const json = (value: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (url.pathname === "/.well-known/openid-configuration") {
      return json({ issuer: state.issuer, authorization_endpoint: state.issuer + "/authorize", token_endpoint: state.issuer + "/token", jwks_uri: state.issuer + "/keys", token_endpoint_auth_methods_supported: ["client_secret_basic"] });
    }
    if (url.pathname === "/keys") return json({ keys: [jwk] });
    if (url.pathname === "/authorize") {
      const q = url.searchParams, sub = q.get("as");
      if (q.get("client_id") !== clientID || q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !q.get("nonce")) return json({ error: "invalid_request" }, 400);
      const person = state.people.find((p) => p.sub === sub) ?? (state.people.length === 1 ? state.people[0] : undefined);
      if (!person || (!sub && q.get("ask"))) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><title>Test company</title><h1>Test company sign-in</h1>${state.people.map((p) => `<p><a href="?${new URLSearchParams([...q.entries(), ["as", p.sub]]).toString().replace(/&/g, "&amp;")}">Sign in as ${p.name}</a></p>`).join("")}`);
        return;
      }
      const code = randomUUID(), back = new URL(q.get("redirect_uri")!);
      codes.set(code, { person, nonce: q.get("nonce")!, redirect: q.get("redirect_uri")!, challenge: q.get("code_challenge")! });
      back.searchParams.set("code", code);
      back.searchParams.set("state", q.get("state") ?? "");
      res.writeHead(302, { Location: back.href });
      res.end();
      return;
    }
    if (url.pathname === "/token") {
      state.tokenRequests++;
      const f = await body(req);
      if (req.headers.authorization !== "Basic " + Buffer.from(`${clientID}:${clientSecret}`).toString("base64")) return json({ error: "invalid_client" }, 401);
      const c = codes.get(f.get("code") ?? "");
      codes.delete(f.get("code") ?? "");
      if (!c || c.redirect !== f.get("redirect_uri") || createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") !== c.challenge) return json({ error: "invalid_grant" }, 400);
      const now = Math.floor(Date.now() / 1000);
      const plain: JWTPayload = { ...c.person, iss: state.issuer, aud: clientID, iat: now, exp: now + 300, nonce: c.nonce };
      const claims = state.claims?.(plain) ?? plain;
      return json({ token_type: "Bearer", access_token: "unused", id_token: await (state.sign?.(claims) ?? new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).sign(privateKey)) });
    }
    json({ error: "not_found" }, 404);
  })().catch(() => { res.writeHead(500); res.end(); }));
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  state.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return Object.assign(state, { clientID, clientSecret, wrongKey: other.privateKey, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) });
}
