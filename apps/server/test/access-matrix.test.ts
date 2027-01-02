// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zugriffsmatrix (docs/architecture/workspace-scope.md): jede Besitzer-Route dieses Testservers, auch /coding und /backups,
// mit jeder Art von Zugang, dazu die Anmeldung an den beiden WebSockets. Nicht dabei: Routen, die erst mit weiteren
// Optionen entstehen (Sandbox, Ordner-Sync, Transkription, Modellserver, Geräte, Brücke). Offene und geteilte Routen stehen als Liste da. Eine neue Route
// fällt hier auf, bis jemand entschieden hat, wer sie aufrufen darf.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { CodingSessions } from "@based/brain";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import * as Y from "yjs";
import { OWNER } from "../src/share.js";
import { auth, get, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const PASSWORD = "correct horse battery";
type Headers = Record<string, string>;
let app: Awaited<ReturnType<typeof startApp>>;
let admin: Headers, others: Record<string, Headers>, program: Headers;
let shared: string, unshared: string;
/** Leeres Zuhause ohne Programme: Die Coding-Routen sind da, starten aber nichts auf diesem Rechner. */
const home = mkdtempSync(path(tmpdir(), "access-matrix-"));

const join = async (login: string, role: string): Promise<Headers> => {
  const { code } = (await post(app.url + "/members/v1/invites", { login, role })).body!;
  return { Authorization: "Bearer " + String((await post(app.url + "/members/v1/join", { code, password: PASSWORD }, {})).body!.token) };
};
/** Routen, deren Zugriff vom Inhalt abhängt: je Form ein eigener Eintrag. */
const FORMS: Record<string, Record<string, unknown>> = {
  "POST /local/calendar/fetch": { "{url}": { url: "" }, "{id}": { id: "none" } },
};
/** Status je Route; Platzhalter im Pfad zeigen auf nichts, damit auch ein offener Weg nichts verändert. */
async function statuses(headers: Headers, skip: readonly string[] = []): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const { access, method, path: route } of app.router.routes) {
    const name = `${method} ${route}`;
    if (access !== "owner" || skip.includes(name)) continue;
    const read = method === "GET" || method === "HEAD";
    for (const [form, body] of Object.entries(FORMS[name] ?? { "": {} })) {
      const r = await fetch(app.url + route.replace(/:\w+/g, "none"), { method, headers: { ...headers, "Content-Type": "application/json" }, ...(read ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
      await r.body?.cancel();
      out.set(form ? `${name} ${form}` : name, r.status);
    }
  }
  return out;
}

beforeAll(async () => {
  const coding = new CodingSessions({ roots: [home], agents: () => [], connect: async () => { throw new Error("not expected"); } });
  app = await startApp({ scheduleEvery: false, backupDir: path(home, "backups"), coding, codingHost: { home, approvedEnv: {}, env: { HOME: home, PATH: home } } });
  await post(app.url + "/account/v1/setup", { login: "owner@example.org", password: PASSWORD });
  admin = await join("admin@example.org", "admin");
  const page = shared = app.pages.create({ title: "Shared", markdown: "Hi" }), guest = app.share.createUser("Ari");
  app.share.setGrant(guest.id, page, "edit", OWNER);
  const link = (await post(app.url + "/share/v1/links", { pageID: page, kind: "access", role: "edit" })).body as { secret?: string; link?: { secret?: string } };
  others = {
    member: await join("mia@example.org", "member"),
    guest: { Authorization: "Bearer " + app.share.issueUserToken(guest.id)! },
    link: { Authorization: "Bearer " + String(link.secret ?? link.link?.secret) },
  };
  unshared = app.pages.create({ title: "Private", markdown: "Hi" });
  program = { Authorization: "Bearer " + String((await post(app.url + "/devices/mcp", { name: "Editor" })).body!.token) };
}, 120_000);
afterAll(async () => { await app?.close(); rmSync(home, { recursive: true, force: true }); });

const tokenOf = (headers: Headers) => headers.Authorization!.slice("Bearer ".length);
/** Womit `/coding/terminal/<id>` die Anmeldung beendet: 4401 abgewiesen, 4404 angenommen, aber keine solche Sitzung. */
const terminal = (headers: Headers) => new Promise<number>((done, fail) => {
  const ws = new WebSocket(app.url.replace("http", "ws") + "/coding/terminal/none");
  ws.on("open", () => ws.send(JSON.stringify({ type: "auth", token: tokenOf(headers) })));
  ws.on("close", done);
  ws.on("error", fail);
});
/** Nimmt `/collab` die Anmeldung für den Text dieser Seite an? */
const collab = (headers: Headers, page: string) => new Promise<boolean>((done) => {
  const end = (open: boolean) => { done(open); setTimeout(() => provider.destroy(), 0); };
  const provider = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: `text:${page}`, token: tokenOf(headers), document: new Y.Doc(),
    onAuthenticated: () => end(true), onAuthenticationFailed: () => end(false) });
});

it("keeps every owner route closed to members, guests, links and connected programs", async () => {
  for (const [who, headers] of Object.entries(others)) {
    expect((await get(app.url + "/share/v1/me", headers)).status, who).toBe(200);
    const open = [...await statuses(headers)].filter(([, status]) => status !== 403);
    expect(open, who).toEqual([]);
  }
  expect([...await statuses(program, ["POST /mcp"])].filter(([, status]) => status !== 403)).toEqual([]);
}, 120_000);

it("lists every route that needs no sign-in", () => {
  expect(app.router.routes.filter((r) => r.access !== "owner" && r.access !== "shared").map((r) => `${r.access} ${r.method} ${r.path}`).sort()).toMatchInlineSnapshot(`
    [
      "public GET /",
      "public GET /.well-known/oauth-authorization-server",
      "public GET /.well-known/oauth-protected-resource",
      "public GET /.well-known/oauth-protected-resource/mcp",
      "public GET /account/v1/status",
      "public GET /company/callback",
      "public GET /company/v1/status",
      "public GET /contacts/v1/profile/:file",
      "public GET /health",
      "public GET /oauth/authorize",
      "public GET /oauth/callback",
      "public GET /p/:id",
      "public GET /p/:id/:page",
      "public GET /p/:id/:page/html/:block",
      "public GET /p/:id/asset/:hash",
      "public GET /s/:secret",
      "public GET /s/:secret/:page",
      "public GET /s/:secret/:page/html/:block",
      "public GET /s/:secret/asset/:hash",
      "public GET /share/v1/booking",
      "public GET /share/v1/form/:id",
      "public POST /account/v1/login",
      "public POST /account/v1/recover",
      "public POST /company/v1/finish",
      "public POST /company/v1/start",
      "public POST /github/v1/webhook",
      "public POST /members/v1/join",
      "public POST /oauth/authorize",
      "public POST /oauth/register",
      "public POST /oauth/revoke",
      "public POST /oauth/token",
      "public POST /pairing/claim",
      "public POST /pairing/redeem",
      "public POST /s/:secret",
      "public POST /share/v1/booking/reserve",
      "public POST /share/v1/booking/slots",
      "public POST /share/v1/form/:id",
      "public POST /share/v1/invites/accept",
      "public POST /two-factor/v1/enroll",
    ]
  `);
});

it("opens live text by page and the terminal to the owner alone", async () => {
  const all = { owner: auth, admin, ...others, program };
  const seen: Record<string, unknown> = {};
  for (const [who, headers] of Object.entries(all)) seen[who] = [await collab(headers, shared), await collab(headers, unshared), await terminal(headers)];
  expect(seen).toEqual({
    owner: [true, true, 4404], admin: [true, true, 4401],
    member: [false, false, 4401], guest: [true, false, 4401], link: [true, false, 4401], program: [false, false, 4401],
  });
}, 60_000);

it("opens shared routes only where they check the caller themselves", () => {
  expect(app.router.routes.filter((r) => r.access === "shared").map((r) => `${r.method} ${r.path}`).sort()).toMatchInlineSnapshot(`
    [
      "DELETE /share/v1/pages/:page/comments/:comment",
      "GET /company/v1/me",
      "GET /members/v1/me",
      "GET /share/v1/me",
      "GET /share/v1/pages/:page",
      "GET /share/v1/pages/:page/comments",
      "GET /share/v1/snapshot",
      "GET /sync/v2/asset/:hash",
      "GET /sync/v2/asset/:hash/status",
      "GET /sync/v2/info",
      "GET /sync/v2/pull",
      "GET /sync/v2/wait",
      "GET /two-factor/v1",
      "HEAD /sync/v2/asset/:hash",
      "PATCH /share/v1/pages/:page/comments/:comment",
      "POST /company/v1/connect",
      "POST /company/v1/disconnect",
      "POST /members/v1/me/delete",
      "POST /members/v1/me/logout",
      "POST /members/v1/me/password",
      "POST /share/v1/grants",
      "POST /share/v1/links",
      "POST /share/v1/links/:id/embeds",
      "POST /share/v1/links/:id/revoke",
      "POST /share/v1/links/:id/role",
      "POST /share/v1/pages/:page/comments",
      "POST /sync/v2/push",
      "POST /two-factor/v1/codes",
      "POST /two-factor/v1/codes/received",
      "POST /two-factor/v1/confirm",
      "POST /two-factor/v1/off",
      "POST /two-factor/v1/start",
      "PUT /sync/v2/asset/:hash",
    ]
  `);
});

it("lets an admin manage the workspace but not the owner's own connections", async () => {
  const seen = await statuses(admin, ["POST /account/v1/logout"]);
  expect((await get(app.url + "/members/v1", admin)).status).toBe(200);
  expect([...seen].filter(([, status]) => status === 401)).toEqual([]);
  expect([...seen].filter(([, status]) => status !== 403).map(([name]) => name).sort()).toMatchInlineSnapshot(`
    [
      "DELETE /agents/v1/:agentID/memories/:id",
      "DELETE /forms/v1/links/:view",
      "DELETE /github/v1/connection",
      "DELETE /mcp",
      "DELETE /members/v1/accounts/:id",
      "DELETE /members/v1/invites/:id",
      "GET /account/v1",
      "GET /agents/v1/background",
      "GET /agents/v1/browser",
      "GET /agents/v1/capture-ideas",
      "GET /agents/v1/capture-triage",
      "GET /agents/v1/policy",
      "GET /agents/v1/providers",
      "GET /agents/v1/redaction",
      "GET /audit/v1",
      "GET /audit/v1/export",
      "GET /audit/v1/notices",
      "GET /audit/v1/retention",
      "GET /backup-status/v1",
      "GET /backups",
      "GET /backups/:name/preview",
      "GET /coding/agents",
      "GET /coding/chatgpt",
      "GET /coding/claude",
      "GET /coding/models",
      "GET /devices",
      "GET /devices/mcp/:id/commands",
      "GET /devices/mcp/commands",
      "GET /forms/v1/links/:view",
      "GET /github/v1/connection",
      "GET /github/v1/issues/:id",
      "GET /github/v1/repositories",
      "GET /github/v1/status",
      "GET /local/brain",
      "GET /local/oauth/result",
      "GET /mcp",
      "GET /members/v1",
      "GET /members/v1/accounts/:id/given",
      "GET /secrets/v1",
      "GET /server/info",
      "GET /share/v1/resolve",
      "GET /sync/pull",
      "GET /two-factor/v1/policy",
      "GET /web/v1/status",
      "POST /account/v1/token-access",
      "POST /agents/v1/capture-ideas",
      "POST /agents/v1/capture-triage",
      "POST /agents/v1/redaction",
      "POST /agents/v1/runs/claim",
      "POST /agents/v1/runs/reads",
      "POST /backups",
      "POST /backups/:name/restore",
      "POST /devices",
      "POST /devices/mcp",
      "POST /devices/mcp/:id/commands",
      "POST /forms/v1/links/:view",
      "POST /github/v1/comment",
      "POST /github/v1/complete",
      "POST /github/v1/labels",
      "POST /github/v1/sync",
      "POST /local/brain/model",
      "POST /local/calendar/fetch {url}",
      "POST /mcp",
      "POST /members/v1/accounts/:id/remove",
      "POST /members/v1/accounts/:id/reset",
      "POST /members/v1/accounts/:id/role",
      "POST /members/v1/invites",
      "POST /pairing/approve",
      "POST /pairing/cancel",
      "POST /pairing/start",
      "POST /pairing/status",
      "POST /sync/push",
      "POST /two-factor/v1/policy",
      "POST /web/v1/fetch",
      "POST /web/v1/search",
      "PUT /github/v1/connection",
    ]
  `);
}, 120_000);

it("closes nothing to the owner who works alone", async () => {
  const closed = [...await statuses(auth, ["POST /account/v1/logout", "POST /account/v1/delete"])].filter(([, status]) => status === 403).map(([name]) => name);
  expect(closed).toMatchInlineSnapshot(`
    [
      "POST /connections/v1/mcp/:id/proposals",
    ]
  `);
}, 120_000);
