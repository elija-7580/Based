// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { Script } from "node:vm";
import { afterEach, expect, it } from "vitest";
import { addTemplate, addView, createDatabase, personLabel, plainText, rowsOf, setDatabaseLocked, setDefaultTemplate, setQuestionRequired, updateView } from "@based/core";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

const root = "/forms/v1/links";
let app: App;
afterEach(async () => { await app?.close(); });
let made = 0;
const newKey = () => "k".repeat(20) + String(made++);

function fixture(shareURL = "https://share.example") {
  let now = Date.UTC(2027, 0, 10, 10);
  app = createApp({ token: TOKEN, db: ":memory:", compactEvery: false, scheduleEvery: false, log: silentLogger, shareURL, nowMillis: () => now });
  const store = app.sync.store;
  const { databaseID, blockID } = createDatabase(store, { parent: "w", title: "Secret internal name" });
  const db = () => store.databases.get(databaseID)!;
  const properties = [
    db().properties.find((p) => p.type === "title")!,
    { id: "mail", name: "Email", type: "email" }, { id: "site", name: "Website", type: "url" },
    { id: "team", name: "Team <b>", type: "select", options: [{ id: "o1", name: "Design", color: "blue" }, { id: "o2", name: "Code", color: "red" }] },
    { id: "days", name: "Days", type: "multiSelect", options: [{ id: "d1", name: "Mon", color: "blue" }, { id: "d2", name: "Tue", color: "red" }] },
    { id: "when", name: "When", type: "date" }, { id: "ok", name: "Agree", type: "checkbox" }, { id: "note", name: "Notes", type: "text" },
    { id: "hidden", name: "Internal score", type: "number" },
  ];
  store.transact("props", (tx) => tx.put({ kind: "database", data: { ...db(), properties } as never }));
  const viewID = addView(store, blockID, "form")!;
  updateView(store, viewID, (v) => { v.properties = properties.map((p) => ({ id: p.id, visible: p.id !== "hidden" })) as never; });
  const titleID = properties[0]!.id;
  const call = async (method: string, url: string, value?: unknown, scope: "owner" | "none" | "public" = "owner") => {
    const req = Object.assign(Readable.from(value === undefined ? [] : [Buffer.from(JSON.stringify(value))]), { method, url, headers: scope === "owner" ? { authorization: "Bearer " + TOKEN } : {} });
    let status = 0, body = "";
    const headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      setHeader(key: string, v: string) { headers[key] = v; }, writeHead(code: number) { status = code; }, end(v: Buffer) { body = v?.toString() ?? ""; },
    });
    await (scope === "public" ? app.router.handlePublic : app.router.handle)(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return { status, body, headers, data: () => JSON.parse(body) };
  };
  const share = async () => {
    const r = await call("POST", `${root}/${viewID}`);
    expect(r.status).toBe(201);
    return new URL(r.data().link.url).pathname;
  };
  const send = (path: string, answers: unknown, key = newKey()) => call("POST", path, { key, answers }, "public");
  const rows = () => rowsOf(store, databaseID).map((r) => store.blocks.get(typeof r === "string" ? r : r.id)!);
  return { store, databaseID, blockID, viewID, titleID, call, share, send, rows, advance: (ms: number) => { now += ms; } };
}

it("keeps managing links private and shows strangers only the questions", async () => {
  const { call, share, viewID, databaseID, store } = fixture();
  updateView(store, viewID, (v) => { (v as { form?: object }).form = { title: "Sign up <script>alert(1)</script>" }; });
  expect((await call("POST", `${root}/${viewID}`, undefined, "none")).status).toBe(401);
  expect((await call("GET", `${root}/${viewID}`, undefined, "public")).status).toBe(404);
  const path = await share();
  expect(path).toMatch(/^\/share\/v1\/form\/[\w-]{32}$/);
  const page = await call("GET", path, undefined, "public");
  expect(page.status).toBe(200);
  expect(page.headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  expect(page.headers["X-Robots-Tag"]).toContain("noindex");
  expect(page.body).toContain("Sign up &lt;script&gt;alert(1)&lt;/script&gt;");
  expect(page.body).toContain("Team &lt;b&gt;");
  expect(page.body.match(/<script/g)).toHaveLength(1);
  for (const secret of ["Internal score", "Secret internal name", databaseID, viewID]) expect(page.body).not.toContain(secret);
  expect(() => new Script(page.body.match(/<script[^>]*>([^]*?)<\/script>/)![1]!)).not.toThrow();
  // Zweimal teilen gibt denselben Link; er lässt sich jederzeit wieder ansehen.
  expect((await call("POST", `${root}/${viewID}`)).data().link.url).toContain(path);
  expect((await call("GET", `${root}/${viewID}`)).data()).toMatchObject({ configured: true, state: "open", link: { responses: 0 } });
});

it("turns a response into one row, also when it is sent twice", async () => {
  const { share, send, rows, titleID, call, viewID, store } = fixture();
  const path = await share(), key = newKey();
  const answers = { [titleID]: "Ada\u202e", mail: "ada@example.com", site: "example.com", team: "o2", days: ["d1", "d2"], when: "2027-02-03", ok: true, note: "one\ntwo" };
  expect((await send(path, answers, key)).status).toBe(201);
  expect((await send(path, answers, key)).status).toBe(200);
  expect(rows()).toHaveLength(1);
  const row = rows()[0]!;
  expect(plainText(row.text ?? [])).toBe("Ada");
  expect(row.createdBy).toBe("g-form");
  expect(personLabel(row.createdBy!)).toBe("Form response");
  expect(row.values).toMatchObject({ team: { select: { _0: "o2" } } });
  expect((await call("GET", `${root}/${viewID}`)).data().link.responses).toBe(1);
  expect(app.sync.info().seq).toBeGreaterThan(0);
  expect(store.blocks.get(row.id)?.values?.hidden).toBeUndefined();
});

it("refuses what a form would not accept", async () => {
  const { share, send, rows, titleID, viewID, store } = fixture();
  const path = await share();
  setQuestionRequired(store, viewID, "mail", true);
  const bad = await send(path, { [titleID]: "x", mail: "nope", site: "javascript://a.b/%0aalert(1)", team: "zzz", days: ["d9"], when: "2027-02-31", ok: "yes", note: "x".repeat(10_001) });
  expect(bad.status).toBe(422);
  expect(Object.keys(bad.data().errors).sort()).toEqual(["note", "ok", "site"]);
  expect(Object.keys((await send(path, { [titleID]: "x", mail: "nope", team: "zzz", days: ["d9"], when: "2027-02-31" })).data().errors).sort()).toEqual(["days", "mail", "team", "when"]);
  expect((await send(path, { [titleID]: "x" })).data().errors.mail).toContain("required");
  // Eine verborgene Property lässt sich nicht von außen setzen.
  expect((await send(path, { [titleID]: "x", mail: "a@b.cc", hidden: "5" })).status).toBe(409);
  setQuestionRequired(store, viewID, "mail", false);
  setQuestionRequired(store, viewID, titleID, false);
  expect((await send(path, { [titleID]: " ", ok: false })).status).toBe(422);
  expect((await send(path, { mail: "a@b.cc" }, "short")).status).toBe(400);
  expect((await send(path, ["x"])).status).toBe(400);
  expect(rows()).toHaveLength(0);
});

it("closes with the link, the lock and the trash, and never revives an old address", async () => {
  const { share, send, call, viewID, databaseID, blockID, store, titleID, rows } = fixture();
  const path = await share(), answers = { [titleID]: "Ada" };
  setDatabaseLocked(store, databaseID, true);
  expect((await send(path, answers)).status).toBe(410);
  expect((await call("GET", path, undefined, "public")).status).toBe(410);
  expect((await call("GET", `${root}/${viewID}`)).data().state).toBe("locked");
  setDatabaseLocked(store, databaseID, false);
  expect((await send(path, answers)).status).toBe(201);
  const trash = (at: number | undefined) => store.transact("Trash", (tx) => tx.update(blockID, (b) => { if (at) b.trashedAt = at; else delete b.trashedAt; }));
  trash(1);
  expect((await send(path, answers)).status).toBe(410);
  trash(undefined);
  await call("DELETE", `${root}/${viewID}`);
  expect((await send(path, answers)).status).toBe(410);
  expect((await call("GET", `/share/v1/form/${"x".repeat(32)}`, undefined, "public")).status).toBe(410);
  expect(await share()).not.toBe(path);
  expect(rows()).toHaveLength(1);
});

it("marks only the row as outside text when a default template is copied", async () => {
  const { share, send, rows, store, databaseID, titleID } = fixture();
  const template = addTemplate(store, databaseID, "Template")!;
  setDefaultTemplate(store, databaseID, template);
  expect((await send(await share(), { [titleID]: "Ada" })).status).toBe(201);
  const row = rows().find((r) => plainText(r.text ?? []) === "Ada")!;
  expect(row.createdBy).toBe("g-form");
  expect(store.blocks.get(template)!.createdBy).not.toBe("g-form");
});

it("limits a flood and needs an HTTPS address", async () => {
  const { share, send, titleID, rows, advance } = fixture();
  const path = await share();
  const codes: number[] = [];
  for (let i = 0; i < 62; i++) codes.push((await send(path, { [titleID]: "n" + i })).status);
  expect(codes.filter((c) => c === 201)).toHaveLength(60);
  expect(codes.at(-1)).toBe(429);
  expect(rows()).toHaveLength(60);
  advance(61_000);
  expect((await send(path, { [titleID]: "later" })).status).toBe(201);
  await app.close();
  const plain = fixture("http://outside.example");
  expect((await plain.call("GET", `${root}/${plain.viewID}`)).data().configured).toBe(false);
  expect((await plain.call("POST", `${root}/${plain.viewID}`)).status).toBe(503);
});
