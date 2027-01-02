// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Organisationen mit gleichnamigen Einträgen, je ein Besitzer, zwei Mitglieder, ein Gast und ein Link: Jeder Weg,
// auf dem ein Zugang Inhalte bekommt, nennt nur den eigenen Bereich (docs/architecture/workspace-scope.md).
import { createHash } from "node:crypto";
import { AgentStore, MAIN_AGENT_ID } from "@based/brain";
import { addRow, createDatabase } from "@based/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { OWNER } from "../src/share.js";
import { auth, get, post, protocolHeader, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const PASSWORD = "correct horse battery";
type Headers = Record<string, string>;
type Organisation = Awaited<ReturnType<typeof organisation>>;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Alle Titel sind in beiden Organisationen gleich; nur `mark` und die IDs unterscheiden sie. */
async function organisation(mark: string) {
  const app = await startApp({ scheduleEvery: false });
  await post(app.url + "/account/v1/setup", { login: "owner@example.org", password: PASSWORD });
  const member = async (login: string) => {
    const { code } = (await post(app.url + "/members/v1/invites", { login, role: "member" })).body!;
    const headers: Headers = { ...protocolHeader(), Authorization: "Bearer " + String((await post(app.url + "/members/v1/join", { code, password: PASSWORD }, {})).body!.token) };
    const { members } = (await get(app.url + "/members/v1")).body as { members: { login: string; shareUser: string }[] };
    return { headers, user: members.find((m) => m.login === login)!.shareUser };
  };
  const a = await member("ari@example.org"), b = await member("bo@example.org");
  const forA = app.pages.create({ title: "Customer Lunora", markdown: `Team A ${mark}` });
  const forB = app.pages.create({ title: "Customer Lunora", markdown: `Team B ${mark}` });
  const secret = app.pages.create({ title: "Board salaries", markdown: `Private ${mark} [Customer](based://page/${forA})` });
  const database = createDatabase(app.sync.store, { parent: secret, title: "Customers" });
  for (let n = 0; n < 3; n++) addRow(app.sync.store, database.databaseID, { title: `Private customer ${mark}` });
  const run = new AgentStore(app.sync.store).createRun({ kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: `Private run ${mark}`, result: `Private result ${mark}` }).id;
  const file = `Private file ${mark}`;
  await fetch(`${app.url}/sync/v2/asset/${sha(file)}`, { method: "PUT", headers: auth, body: file });
  const guest = app.share.createUser("Ari");
  app.share.setGrant(a.user, forA, "edit", OWNER);
  app.share.setGrant(b.user, forB, "edit", OWNER);
  app.share.setGrant(guest.id, forB, "view", OWNER);
  const link = (await post(app.url + "/share/v1/links", { pageID: forB, kind: "access", role: "edit" })).body as { secret?: string; link?: { secret?: string } };
  const secretLink = String(link.secret ?? link.link?.secret);
  const people: Record<string, { headers: Headers; page: string }> = {
    "member A": { headers: a.headers, page: forA },
    "member B": { headers: b.headers, page: forB },
    guest: { headers: { ...protocolHeader(), Authorization: "Bearer " + app.share.issueUserToken(guest.id)! }, page: forB },
    link: { headers: { ...protocolHeader(), Authorization: "Bearer " + secretLink }, page: forB },
  };
  return { app, mark, forA, forB, secret, database: database.databaseID, run, file: sha(file), people, secretLink };
}

let first: Organisation, second: Organisation;
beforeAll(async () => { first = await organisation("north"); second = await organisation("south"); }, 120_000);
afterAll(async () => { await Promise.all([first?.app.close(), second?.app.close()]); });

const text = async (url: string, headers: Headers) => (await fetch(url, { headers })).text();
const WHO = ["member A", "member B", "guest", "link"];

describe.each(WHO)("%s", (who) => {
  const each = async (check: (own: Organisation, foreign: Organisation) => Promise<void>) => { await check(first, second); await check(second, first); };

  it("gets its own page and no content, page or run of anyone else", () => each(async (own, foreign) => {
    const { headers, page } = own.people[who]!, { app } = own;
    const other = page === own.forA ? own.forB : own.forA;
    for (const path of ["/sync/v2/pull", "/share/v1/snapshot", "/share/v1/me", `/share/v1/pages/${page}/comments`]) {
      const full = await text(app.url + path, headers), { deletions = [], ...seen } = JSON.parse(full) as { deletions?: object[] };
      const body = JSON.stringify(seen);
      // Löschmarken räumen das Gerät nach einem Entzug auf. Sie tragen nur Art und Kennung, nie Inhalt.
      for (const mark of deletions) expect(Object.keys(mark).sort()).toEqual(["id", "kind"]);
      for (const hidden of ["Private", "salaries", foreign.mark]) expect(full, path).not.toContain(hidden);
      if (!path.endsWith("/comments")) expect(body, path).toContain(page);
      for (const hidden of [other, own.secret, own.database, own.run, own.file, "Private", "salaries", foreign.mark, foreign.forA, foreign.forB]) expect(body, `${path} names ${hidden}`).not.toContain(hidden);
    }
  }));

  it("cannot tell a hidden page or file from one that does not exist", () => each(async (own) => {
    const { headers } = own.people[who]!, { app } = own;
    for (const id of [own.secret, own.people[who]!.page === own.forA ? own.forB : own.forA]) {
      const hidden = await get(`${app.url}/share/v1/pages/${id}/comments`, headers), missing = await get(`${app.url}/share/v1/pages/none/comments`, headers);
      expect([hidden.status, hidden.body]).toEqual([missing.status, missing.body]);
    }
    for (const suffix of ["", "/status"]) {
      const hidden = await fetch(`${app.url}/sync/v2/asset/${own.file}${suffix}`, { headers }), missing = await fetch(`${app.url}/sync/v2/asset/${sha("nothing")}${suffix}`, { headers });
      expect([hidden.status, await hidden.text()], suffix).toEqual([missing.status, await missing.text()]);
    }
  }));

  it("is refused by search, queries, export, runs and tools", () => each(async (own) => {
    const { headers } = own.people[who]!, { app } = own, before = app.sync.seq;
    const call = (name: string, args: object) => post(app.url + "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { ...headers, Accept: "application/json, text/event-stream" });
    for (const [name, args] of [["search", { query: "Lunora" }], ["query_database", { id: own.database }], ["backlinks", { id: own.forA }], ["export_workspace", {}], ["list_runs", {}], ["delegate_task", { task: "Read the mail" }], ["create_page", { title: "x" }]] as const)
      expect((await call(name, args)).status, name).toBe(403);
    expect((await post(app.url + "/agents/v1/runs/claim", { run: own.run, attempt: "0.0", owner: "app" }, headers)).status).toBe(403);
    expect((await get(app.url + "/audit/v1/export", headers)).status).toBe(403);
    expect(app.sync.seq).toBe(before);
  }));

  it("cannot write outside its page, start work or use its access at the other organisation", () => each(async (own, foreign) => {
    const { headers, page } = own.people[who]!, { app } = own;
    const block = (id: string, parent: string, type: string, props: object) => ({ kind: "block", data: { id, type, parent, sk: "a5", createdAt: 0, updatedAt: 0, stamp: { millis: Date.now() + 1000, counter: 0, node: "x" }, props } });
    const secretRecord = structuredClone(app.sync.store.record(`block:${own.secret}`)!) as { data: { stamp: { millis: number }; parent: string } };
    secretRecord.data.stamp.millis += 100_000;
    secretRecord.data.parent = "b:" + page;
    const runRecord = structuredClone(app.sync.store.record(`block:${own.run}`)!) as { data: { stamp: { millis: number } } };
    runRecord.data.stamp.millis += 100_000;
    const id = `${who}-${own.mark}`.replace(" ", "-");
    const pushed = await post(app.url + "/sync/v2/push", { deletions: [{ kind: "block", id: own.forA === page ? own.forB : own.forA }], records: [secretRecord, runRecord, block(`${id}-run`, "w", "agentRun", { run: { kind: "subagent", status: "queued", title: "x", agentID: MAIN_AGENT_ID } }), block(`${id}-in`, "b:" + own.secret, "paragraph", {})] }, headers);
    expect(pushed.status).toBe(200);
    for (const hidden of ["Private", "salaries"]) expect(JSON.stringify(pushed.body)).not.toContain(hidden);
    expect(app.sync.store.blocks.get(own.secret)!.parent).toBe("w");
    expect(app.sync.store.blocks.has(own.forA) && app.sync.store.blocks.has(own.forB)).toBe(true);
    expect(app.sync.store.blocks.has(`${id}-run`) || app.sync.store.blocks.has(`${id}-in`)).toBe(false);
    for (const path of ["/sync/v2/pull", "/share/v1/me", "/share/v1/snapshot"]) expect((await get(foreign.app.url + path, headers)).status, path).toBe(401);
  }));
});

it("shows only the shared page behind a link's preview", async () => {
  for (const own of [first, second]) {
    const at = `${own.app.url}/s/${own.secretLink}`;
    expect(await text(at, {})).toContain(`Team B ${own.mark}`);
    for (const id of [own.forA, own.secret]) {
      const body = await text(`${at}/${id}`, {});
      expect(body).not.toContain("Team A");
      expect(body).not.toContain("salaries");
    }
    expect((await fetch(`${at}/asset/${own.file}`)).status).toBe(404);
  }
});
