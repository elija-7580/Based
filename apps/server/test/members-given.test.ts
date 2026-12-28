// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Was ein Admin anderen gegeben hat (Einladungen, Rechte an Seiten): sehen und mit ihm beenden.
import { createPage } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));
vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = "correct horse battery";
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

async function setup() {
  const app = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, db: ":memory:" });
  const { url } = await app.listen(0, "127.0.0.1");
  closers.push(() => app.close());
  const call = async (method: string, path: string, token = TOKEN, data?: unknown) => {
    const r = await fetch(url + path, { method, headers: token ? { authorization: "Bearer " + token } : {}, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    return { status: r.status, json: (await r.json().catch(() => undefined)) as any };
  };
  await call("POST", "/account/v1/setup", TOKEN, { login: "owner@example.org", password: PASSWORD });
  const join = async (login: string, role = "member", by = TOKEN) => (await call("POST", "/members/v1/join", "", { code: (await call("POST", "/members/v1/invites", by, { login, role })).json.code, password: PASSWORD })).json.token as string;
  const member = async (login: string) => ((await call("GET", "/members/v1")).json.members as { id: string; login: string; shareUser?: string; codeBy?: string }[]).find((m) => m.login === login);
  const grant = async (by: string, login: string, pageID: string, role: string | null) => expect((await call("POST", "/share/v1/grants", by, { userID: (await member(login))!.shareUser, pageID, role })).status).toBe(200);
  const roleOf = (userID: string, pageID: string) => (app.share.grantsOf(userID)).find((g) => g.pageID === pageID)?.role;
  return { app, call, join, member, grant, roleOf };
}

it("shows what an admin gave, and ends only what is chosen", async () => {
  const s = await setup();
  const roadmap = createPage(s.app.sync.store, { title: "Roadmap" }), notes = createPage(s.app.sync.store, { title: "Notes" }), plan = createPage(s.app.sync.store, { title: "Plan" });
  const ada = await s.join("ada@example.org", "admin");
  const mia = await s.join("mia@example.org", "member", ada);
  await s.join("noah@example.org", "member", ada);
  await s.join("paul@example.org");
  await s.grant(ada, "mia@example.org", roadmap, "edit");
  await s.grant(TOKEN, "paul@example.org", notes, "view");
  await s.grant(ada, "paul@example.org", notes, "full"); // angehoben
  await s.grant(TOKEN, "paul@example.org", plan, "view");
  await s.grant(ada, "paul@example.org", roadmap, "view");
  await s.grant(TOKEN, "paul@example.org", roadmap, "edit"); // vom Besitzer bestätigt und angehoben
  const id = (await s.member("ada@example.org"))!.id, paul = (await s.member("paul@example.org"))!.shareUser!, miaUser = (await s.member("mia@example.org"))!.shareUser!;

  const given = await s.call("GET", `/members/v1/accounts/${id}/given`);
  expect(given.json.accounts.map((a: { login: string }) => a.login)).toEqual(["mia@example.org", "noah@example.org"]);
  expect(given.json.access).toEqual([
    { person: "mia", login: "mia@example.org", page: "Roadmap", role: "edit" },
    { person: "paul", login: "paul@example.org", page: "Notes", role: "full", from: "view" },
  ]);
  expect((await s.call("GET", `/members/v1/accounts/${id}/given`, mia)).status).toBe(403);
  const bea = await s.join("bea@example.org", "admin");
  expect((await s.call("GET", `/members/v1/accounts/${id}/given`, bea)).status, "Admins verwaltet nur der Besitzer").toBe(403);
  expect((await s.call("POST", `/members/v1/accounts/${id}/remove`, bea, { endAccess: true })).status).toBe(403);
  expect(s.roleOf(miaUser, roadmap)).toBe("edit");

  const noah = (await s.member("noah@example.org"))!.id, stranger = (await s.member("paul@example.org"))!.id;
  // Nur Konten, die wirklich über diesen Admin kamen.
  expect((await s.call("POST", `/members/v1/accounts/${id}/remove`, TOKEN, { endAccounts: [noah, stranger], endAccess: true })).status).toBe(200);
  expect(await s.member("noah@example.org")).toBeUndefined();
  expect(await s.member("paul@example.org")).toBeDefined();
  expect(await s.member("mia@example.org")).toBeDefined();
  expect([s.roleOf(miaUser, roadmap), s.roleOf(paul, notes), s.roleOf(paul, plan), s.roleOf(paul, roadmap)]).toEqual([undefined, "view", "view", "edit"]);
  const log = (await s.call("GET", "/audit/v1")).json.entries as { action: string; target?: { id?: string } }[];
  expect(log.filter((e) => e.action === "share_access_removed").map((e) => e.target?.id)).toEqual([roadmap]);
  expect(log.filter((e) => e.action === "member_removed")).toHaveLength(2);
});

it("the old way of removing changes nothing else, and a demotion can end it too", async () => {
  const s = await setup();
  const page = createPage(s.app.sync.store, { title: "Roadmap" });
  const setUp = async (admin: string, person: string) => {
    const token = await s.join(admin, "admin");
    await s.join(person, "member", token);
    await s.grant(token, person, page, "edit");
    return { admin: (await s.member(admin))!.id, person: (await s.member(person))! };
  };
  const a = await setUp("ada@example.org", "mia@example.org");
  expect((await s.call("DELETE", `/members/v1/accounts/${a.admin}`)).status).toBe(200);
  expect(s.roleOf(a.person.shareUser!, page)).toBe("edit");
  const b = await setUp("bea@example.org", "noah@example.org");
  expect((await s.call("POST", `/members/v1/accounts/${b.admin}/role`, TOKEN, { role: "member", endAccounts: [b.person.id], endAccess: true })).status).toBe(200);
  expect(await s.member("noah@example.org")).toBeUndefined();
  expect(await s.member("bea@example.org")).toMatchObject({ role: "member" });
});

it("someone who joined through an admin's link loses the page with that admin", async () => {
  const s = await setup();
  const page = createPage(s.app.sync.store, { title: "Roadmap" });
  const ada = await s.join("ada@example.org", "admin");
  const link = (await s.call("POST", "/share/v1/links", ada, { kind: "invite", pageID: page, role: "edit" })).json;
  const guest = s.app.share.acceptInvite(link.secret as string, "Gast");
  const id = (await s.member("ada@example.org"))!.id;
  expect((await s.call("GET", `/members/v1/accounts/${id}/given`)).json.access).toEqual([{ person: "Gast", page: "Roadmap", role: "edit" }]);
  await s.call("POST", `/members/v1/accounts/${id}/remove`, TOKEN, { endAccess: true });
  expect(s.roleOf(guest.user.id, page)).toBeUndefined();
});
