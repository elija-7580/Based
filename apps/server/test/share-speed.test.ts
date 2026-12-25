// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abkürzungen im Server dürfen am Ergebnis nichts ändern. Rechte werden je Elternverweis gemerkt (share.ts `area`):
// hier steht dieselbe Prüfung noch einmal ohne Gedächtnis, und beide müssen nach jeder Änderung übereinstimmen, auch im
// selben Schritt. Ebenso das Verzeichnis der Dateien, das Nachschlagen der Routen und das Protokoll.
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { connect } from "node:net";
import { isTrashed, keyOf, type Block, type WireRecord } from "@based/core";
import { afterEach, describe, expect, it } from "vitest";
import { referencedAssets } from "../src/assets.js";
import { AUDIT_ACTIONS, auditCSV, type AuditCategory, type AuditEntry } from "../src/audit.js";
import { matchPath, RouteTable, type Route } from "../src/router.js";
import { namedIn } from "../src/share-assets.js";
import { OWNER, ShareService, type SharePrincipal, type ShareRole } from "../src/share.js";
import { auth, get, post, startApp } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });
const start = async (opts: Parameters<typeof startApp>[0] = {}) => { const app = await startApp(opts); cleanup.push(() => app.close()); return app; };
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const random = (seed: number) => (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;

const RANK = ["view", "comment", "edit", "full"];
const higher = (a: ShareRole | undefined, b: ShareRole | undefined) => (a === undefined ? b : b === undefined || RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);
/** Die Prüfung ohne jede Abkürzung: Freigaben durchgehen, Weg nach oben gehen, Papierkorb fragen. */
function plain(share: ShareService, p: SharePrincipal, r: WireRecord): { role: ShareRole | undefined; read: boolean } {
  const direct = new Map<string, ShareRole>();
  if (p.kind === "link") direct.set(p.link.pageID, p.link.role);
  else if (p.kind === "user") for (const g of share.state.grants) if (g.userID === p.user.id) direct.set(g.pageID, higher(direct.get(g.pageID), g.role)!);
  if (r.kind === "workspace") return { role: undefined, read: false };
  const chain = share.chainOf(r);
  let role: ShareRole | undefined;
  for (const id of chain) role = higher(role, direct.get(id));
  if (role === undefined) return { role, read: false };
  const marks = (share as unknown as { trashedBy: Map<string, { who: string; at: number }> }).trashedBy, who = ShareService.who(p);
  let own = false;
  for (const id of chain) {
    const at = share.store.blocks.get(id)?.trashedAt;
    if (at === undefined) continue;
    const mark = marks.get(id);
    if (mark?.who !== who || mark?.at !== at) return { role, read: false };
    own = true;
  }
  return { role, read: own ? role === "edit" || role === "full" : !(r.kind === "block" && isTrashed(share.store, r.data.id)) };
}

async function shared() {
  const app = await start();
  const { share, pages } = app, store = app.sync.store;
  const wiki = pages.create({ title: "Wiki", markdown: "Hello\n\n- one\n- two" });
  const sub = pages.create({ title: "Sub", parent: wiki, markdown: "Below" });
  const deep = pages.create({ title: "Deep", parent: sub, markdown: "Deeper" });
  const secret = pages.create({ title: "Secret", markdown: "Diary" });
  const link = (page: string, role: ShareRole) => { const made = share.createLink("access", page, role, OWNER); return { ...made, p: { kind: "link", link: made.link } as SharePrincipal, headers: bearer(made.secret!) }; };
  const person = (page: string, role: ShareRole) => { const r = share.acceptInvite(share.createLink("invite", page, role, OWNER).secret!, "Ann"); return { ...r, p: { kind: "user", user: r.user } as SharePrincipal, headers: bearer(r.token) }; };
  const ids = async (headers: Record<string, string>) => ((await get(`${app.url}/share/v1/snapshot`, headers)).body?.records as { data: { id: string } }[] | undefined)?.map((r) => r.data.id) ?? [];
  const move = (id: string, parent: string) => store.transact("Move", (tx) => tx.update(id, (b) => { b.parent = parent; }));
  const trash = (id: string, at: number | undefined) => store.transact("Trash", (tx) => tx.update(id, (b) => { if (at === undefined) delete b.trashedAt; else b.trashedAt = at; }));
  return { app, share, store, wiki, sub, deep, secret, link, person, ids, move, trash };
}

describe("Rechte: gemerkt wird nur, was noch gilt", () => {
  it("dasselbe Ergebnis wie ohne Gedächtnis, nach jeder von 400 zufälligen Änderungen, auch im selben Schritt", async () => {
    const { app, share, store, wiki, sub, deep, secret, link, person } = await shared();
    const { createDatabase } = await import("@based/core");
    const database = createDatabase(store, { parent: "b:" + sub, title: "Tasks", sampleRows: 3 });
    const pageIDs = [wiki, sub, deep, secret, ...store.children("d:" + database.databaseID)];
    const links = [link(wiki, "edit"), link(sub, "view"), link(deep, "comment")], people = [person(wiki, "edit"), person(sub, "full"), person(secret, "view")], guests = [...links, ...people];
    const rnd = random(7), roles: (ShareRole | null)[] = ["view", "comment", "edit", "full", null];
    const parents = [...pageIDs.map((id) => "b:" + id), "w", "b:gone", "d:gone", "d:" + database.databaseID];
    let readable = 0, hidden = 0;
    const check = (step: string) => {
      // Mit dem Gast beginnen, der zuletzt dran war: für ihn ist noch etwas gemerkt.
      for (const g of guests.reverse()) for (const r of store.allRecords()) {
        const want = plain(share, g.p, r);
        if (want.read) readable++; else hidden++;
        // Nicht `expect` je Record: bei einigen hunderttausend Vergleichen dauerte das Minuten.
        if (share.canRead(g.p, r) !== want.read || share.role(g.p, r) !== want.role) throw new Error(`${step}: ${g.p.kind} ${keyOf(r.kind, r.data.id)} ${JSON.stringify(want)}`);
      }
    };
    check("start");
    for (let i = 0; i < 400; i++) {
      const id = pageIDs[rnd(pageIDs.length)]!, what = rnd(6);
      if (what === 0) store.transact("Move", (tx) => tx.update(id, (b) => { b.parent = parents[rnd(parents.length)]!; })); // auch in sich selbst: Kreise
      else if (what === 1) store.transact("Trash", (tx) => tx.update(id, (b) => { if (b.trashedAt === undefined) b.trashedAt = 700_000_000 + i; else delete b.trashedAt; }));
      else if (what === 2) { const user = people[rnd(3)]!.p; if (user.kind === "user") share.setGrant(user.user.id, id, roles[rnd(5)]!, OWNER); }
      else if (what === 3) { const g = links[rnd(3)]!.p; if (g.kind === "link") share.setLinkRole(g.link.id, (["view", "comment", "edit"] as const)[rnd(3)]!, OWNER); }
      else if (what === 4) {
        // Ein Gast löscht selbst: nur das bleibt ihm sichtbar.
        const b = store.blocks.get(id)!, guest = rnd(2) ? links[0]! : people[0]!;
        const data = { ...structuredClone(b), trashedAt: 710_000_000 + i, stamp: { millis: Date.now() + i * 1_000, counter: 0, node: "guest" } } as Block;
        share.push(guest.p, app.sync, { records: [{ kind: "block", data }], deletions: [], stamps: new Map() });
      } else store.transact("Text", (tx) => tx.update(id, (b) => { b.text = `Text ${i}`; }));
      check(`${i}/${what}`);
    }
    expect(Math.min(readable, hidden)).toBeGreaterThan(1_000);
  }, 60_000);

  it("gilt auch, wenn mitten im selben Schritt verschoben, gelöscht oder widerrufen wird", async () => {
    const { share, store, wiki, sub, deep, secret, person, move, trash } = await shared();
    const ann = person(wiki, "edit"), read = (id: string) => share.canRead(ann.p, { kind: "block", data: store.blocks.get(id)! });
    expect([read(wiki), read(sub), read(deep), read(secret)]).toEqual([true, true, true, false]);
    move(sub, "b:" + secret);
    expect([read(wiki), read(sub), read(deep)]).toEqual([true, false, false]);
    move(sub, "b:" + wiki);
    expect(read(deep)).toBe(true);
    trash(sub, 1);
    expect([read(wiki), read(sub), read(deep)]).toEqual([true, false, false]);
    trash(sub, undefined);
    expect(read(deep)).toBe(true);
    store.undo();
    expect(read(deep)).toBe(false);
    store.undo();
    share.setGrant(ann.user.id, wiki, null, OWNER);
    expect([read(wiki), read(sub), read(deep)]).toEqual([false, false, false]);
    share.setGrant(ann.user.id, deep, "view", OWNER);
    expect([read(wiki), read(sub), read(deep)]).toEqual([false, false, true]);
    expect(share.deleteUser(ann.user.id)).toBe(true);
    expect(read(deep)).toBe(false);
    expect(share.principal(ann.token)).toBeUndefined();
  });

  it("Widerruf, neue Rolle und abgemeldete Tokens gelten ab der nächsten Anfrage", async () => {
    const { app, share, store, wiki, sub, link, person, ids, move } = await shared();
    const site = link(wiki, "edit"), ann = person(wiki, "edit"), second = share.issueUserToken(ann.user.id)!;
    for (const h of [site.headers, ann.headers, bearer(second)]) expect(await ids(h)).toContain(sub);
    const edit = (h: Record<string, string>, text: string) => post(`${app.url}/sync/v2/push`, { records: [{ kind: "block", data: { ...store.blocks.get(sub)!, text, stamp: { millis: Date.now() + 5_000, counter: text.length, node: "guest" } } }], deletions: [] }, h);
    share.setLinkRole(site.link.id, "view", OWNER);
    expect((await edit(site.headers, "No")).body!.rejected).toHaveLength(1);
    share.setLinkRole(site.link.id, "edit", OWNER);
    expect((await edit(site.headers, "Yes!")).body!.rejected).toBeUndefined();
    move(sub, "w");
    for (const h of [site.headers, ann.headers]) expect(await ids(h)).not.toContain(sub);
    share.revokeLink(site.link.id, OWNER);
    expect((await get(`${app.url}/share/v1/snapshot`, site.headers)).status).toBe(401);
    expect((await fetch(`${app.url}/s/${site.secret}`)).status).toBe(404);
    share.dropUserTokens(ann.user.id, { only: second });
    expect((await get(`${app.url}/share/v1/me`, bearer(second))).status).toBe(401);
    expect((await get(`${app.url}/share/v1/me`, ann.headers)).status).toBe(200);
    share.dropUserTokens(ann.user.id);
    expect((await get(`${app.url}/share/v1/me`, ann.headers)).status).toBe(401);
    // Eine veröffentlichte Seite verschwindet mit dem Widerruf ihres Links.
    const open = share.createLink("publish", wiki, "view", OWNER).link;
    expect((await fetch(`${app.url}/p/${open.id}`)).status).toBe(200);
    share.revokeLink(open.id, OWNER);
    expect((await fetch(`${app.url}/p/${open.id}`)).status).toBe(404);
  });

  it("schlägt das Speichern einer Freigabe fehl, gilt trotzdem der neue Stand im Speicher", async () => {
    const { share, wiki, person } = await shared();
    const ann = person(wiki, "view"), write = share.persistence.setMeta.bind(share.persistence);
    expect(share.rolePage(ann.p, wiki)).toBe("view");
    share.persistence.setMeta = () => { throw new Error("disk full"); };
    expect(() => share.deleteUser(ann.user.id)).toThrow("disk full");
    share.persistence.setMeta = write;
    expect(share.rolePage(ann.p, wiki)).toBeUndefined();
    expect(share.principal(ann.token)).toBeUndefined();
  });
});

describe("Dateien", () => {
  const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

  it("findet dieselben Hashes wie der Ausdruck davor", () => {
    const rnd = random(3), byRegex = (s: string) => new Set(s.match(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g) ?? []);
    const pieces = [() => sha(String(rnd(1e6))), () => "a".repeat(60 + rnd(10)), () => "0f".repeat(rnd(80)), () => "x", () => " g".repeat(rnd(40)), () => "G" + sha("x").toUpperCase(), () => "based-asset:", () => "ü"];
    let found = 0;
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + rnd(5) }, () => pieces[rnd(pieces.length)]!()).join("");
      const want = byRegex(text);
      found += want.size;
      expect(namedIn({ a: [text, { b: null, n: 5 }] })).toEqual(want);
      if (i < 200) expect(namedIn({ [text]: 1 })).toEqual(want);
    }
    expect(found).toBeGreaterThan(1_000);
  });

  it("das Verzeichnis nennt nach jeder Änderung genau die Dateien, die alle Records nennen", async () => {
    const app = await start(), store = app.sync.store, page = app.pages.create({ title: "Files", markdown: "x" });
    const put = (id: string, hash: string | undefined, more: object = {}) => store.transact("Put", (tx) => tx.put({ kind: "block", data: { id, type: "image", parent: "b:" + page, sk: "a", createdAt: 0, updatedAt: 0, props: hash ? { asset: { id: hash, name: "a.png" } } : {}, ...more } as unknown as Block }));
    const same = () => expect([...app.share.assets.referenced()].sort()).toEqual([...referencedAssets(store)].sort());
    put("one", sha("1"));
    same();
    put("two", sha("1"));
    put("one", sha("2"));
    same();
    // Nur als Teil eines Textes genannt: kein Verweis für das Aufräumen, vorher wie nachher.
    put("three", undefined, { text: `based-asset:${sha("3")}` });
    same();
    store.transact("Remove", (tx) => tx.remove("block:two"));
    same();
    store.undo();
    same();
    app.sync.pushDecoded({ records: [{ kind: "block", data: { ...store.blocks.get("one")!, props: {}, stamp: { millis: Date.now() + 60_000, counter: 0, node: "x" } } as Block }], deletions: [], stamps: new Map() });
    same();
    store.transact("Workspace", (tx) => tx.put({ kind: "workspace", data: { ...store.workspace, icon: sha("4") } as never }));
    same();
    expect(app.share.assets.referenced()).toContain(sha("4"));
  });

  it("gelöscht wird eine Datei nur, wenn sie auch frisch gelesen niemand nennt", async () => {
    const app = await start(), store = app.sync.store, hash = sha("kept"), day = 86_400_000;
    await fetch(`${app.url}/sync/v2/asset/${hash}`, { method: "PUT", headers: auth, body: "kept" });
    const page = app.pages.create({ title: "Files", markdown: "x" });
    expect(app.collectAssets(0)).toMatchObject({ marked: 1, removed: 0 });
    // Als hätte das Verzeichnis eine Änderung verpasst.
    app.share.assets.changed = () => {};
    store.transact("Put", (tx) => tx.put({ kind: "block", data: { id: "img", type: "image", parent: "b:" + page, sk: "a", createdAt: 0, updatedAt: 0, props: { asset: { id: hash, name: "a.png" } } } as unknown as Block }));
    expect(app.collectAssets(400 * day)).toMatchObject({ marked: 0, removed: 0 });
    store.transact("Remove", (tx) => tx.remove("block:img"));
    expect(app.collectAssets(500 * day)).toMatchObject({ marked: 1, removed: 0 });
    expect(app.collectAssets(900 * day)).toMatchObject({ removed: 1 });
  });

  it("Typ einer veröffentlichten Datei: der erste Block mit Namen zählt; ein abgebrochener Download schließt die Datei", async () => {
    const app = await start(), store = app.sync.store, page = app.pages.create({ title: "Files", markdown: "x" });
    const bytes = Buffer.alloc(8 << 20, "film"), hash = sha(bytes);
    await fetch(`${app.url}/sync/v2/asset/${hash}`, { method: "PUT", headers: auth, body: bytes });
    const put = (id: string, asset: object) => store.transact("Put", (tx) => tx.put({ kind: "block", data: { id, type: "image", parent: "b:" + page, sk: "a", createdAt: 0, updatedAt: 0, props: { asset: { id: hash, ...asset } } } as unknown as Block }));
    const { link } = app.share.createLink("publish", page, "view", OWNER), url = `/p/${link.id}/asset/${hash}`;
    const type = async () => { const r = await fetch(app.url + url); await r.arrayBuffer(); return r.headers.get("content-type"); };
    put("a", {});
    expect(await type()).toBe("application/octet-stream");
    put("b", { name: "x.mp4" });
    expect(await type()).toBe("video/mp4");
    put("c", { name: "x.png", mime: "image/png" });
    expect(await type()).toBe("video/mp4");
    put("a", { name: "x", mime: "IMAGE/GIF" });
    expect(await type()).toBe("image/gif");
    if (process.platform !== "linux") return;
    const { readlinkSync } = await import("node:fs");
    const open = () => readdirSync("/proc/self/fd").filter((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`).endsWith(hash); } catch { return false; } }).length;
    await Promise.all(Array.from({ length: 5 }, () => new Promise<void>((resolve) => {
      const s = connect(app.port, "127.0.0.1", () => s.write(`GET ${url} HTTP/1.1\r\nHost: x\r\n\r\n`));
      s.once("data", () => { s.destroy(); resolve(); });
    })));
    await expect.poll(open).toBe(0);
  });
});

it("Routen: Nachschlagen findet für jeden Pfad dieselben, in derselben Reihenfolge und mit denselben Parametern", async () => {
  const app = await start(), extra = (path: string): Route => ({ method: "GET", path, access: "public", bodyLimit: 1, handler: () => undefined });
  const routes = [...app.router.routes, ...["/:any", "/:any/x", "/p/fixed/asset/:h", "/x/y:z", "/x/:a/:a", "/a", "/a"].map(extra)], table = new RouteTable(routes);
  const paths = [...new Set(routes.flatMap((r) => [r.path, r.path.replace(/:\w+/g, "v1"), r.path.replace(/:\w+/g, ""), r.path + "/more", r.path.split("/").slice(0, -1).join("/")])), "", "/", "//", "/:/x", "/__proto__", "/constructor/x", "/x/1/2"];
  for (const path of paths) {
    const want = routes.flatMap((route) => { const params = matchPath(route.path, path); return params ? [{ route, params }] : []; });
    expect(table.find(path).map(({ route, params }) => ({ route, params })), path).toEqual(want);
  }
  expect((await fetch(`${app.url}/share/v1/links`, { method: "PATCH", headers: auth })).headers.get("allow")).toBe("POST");
});

it("Protokoll: Bereiche und Export liefern dasselbe wie die ganze Tabelle auf einmal", async () => {
  let t = Date.UTC(2026, 11, 25);
  const app = await start({ nowMillis: () => ++t });
  const { AuditLog } = await import("../src/audit.js");
  const log = new AuditLog(app.sync.db, () => ++t), rnd = random(11), actions = Object.values(AUDIT_ACTIONS).flat();
  for (let i = 0; i < 2_300; i++) log.add(actions[rnd(rnd(3) ? 4 : actions.length)]!, { actor: { kind: "owner", label: `[=1+1]\n  ], "x"` }, target: { kind: "page", id: `p${i}` }, detail: i % 3 ? { n: i, s: "a,b" } : {} });
  for (const category of [undefined, ...Object.keys(AUDIT_ACTIONS)] as (AuditCategory | undefined)[]) {
    const all = log.all(category);
    expect(all.length).toBeGreaterThan(0);
    for (const before of [undefined, 1, 900, 2_301]) for (const limit of [1, 50, 200]) {
      const want = all.filter((e) => before === undefined || e.seq < before).reverse();
      expect(log.list({ category, before, limit })).toEqual({ entries: want.slice(0, limit), more: want.length > limit });
    }
    // Als Bytes: `text()` ließe die BOM weg.
    const file = async (format: string) => Buffer.from(await (await fetch(`${app.url}/audit/v1/export?format=${format}${category ? `&category=${category}` : ""}`, { headers: auth })).arrayBuffer()).toString("utf8");
    const csv = await file("csv"), now = log.all(category); // der Export trägt sich selbst ein
    expect(csv).toBe(auditCSV(category === "log" || !category ? now : all));
    const text = await file("json"), entries = log.all(category).map((e: AuditEntry) => ({ ...e, at: new Date(e.at).toISOString() }));
    const { exportedAt } = JSON.parse(text) as { exportedAt: string };
    expect(text).toBe(JSON.stringify({ exportedAt, entries }, null, 2) + "\n");
  }
  expect(await (await fetch(`${(await start()).url}/audit/v1/export?format=json&category=members`, { headers: auth })).json()).toMatchObject({ entries: [] });
}, 30_000);

it("die Mitgliederliste zählt Anmeldungen und Freigaben je Person", async () => {
  const app = await start(), page = app.pages.create({ title: "P", markdown: "x" }), other = app.pages.create({ title: "Q", markdown: "x" });
  const join = async (login: string, role: string) => {
    const invite = (await post(`${app.url}/members/v1/invites`, { login, role })).body as { code: string };
    return (await post(`${app.url}/members/v1/join`, { code: invite.code, password: "a long password 1" }, {})).body as { token: string };
  };
  await join("a@example.com", "admin");
  const m = await join("m@example.com", "member");
  const list = async () => ((await get(`${app.url}/members/v1`)).body!.members as { login: string; signedIn: number; pages?: number; shareUser?: string }[]);
  const user = (await list()).find((x) => x.login === "m@example.com")!.shareUser!;
  for (const p of [page, other]) app.share.setGrant(user, p, "view", OWNER);
  expect(await list()).toMatchObject([{ login: "a@example.com", signedIn: 1 }, { login: "m@example.com", signedIn: 1, pages: 2 }]);
  app.share.setGrant(user, other, null, OWNER);
  await post(`${app.url}/members/v1/me/logout`, {}, bearer(m.token));
  expect((await list())[1]).toMatchObject({ signedIn: 0, pages: 1 });
});

