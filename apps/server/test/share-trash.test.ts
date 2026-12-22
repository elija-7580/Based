// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme „Gast“, Runde 3 (Elijá: Gäste dürfen eigene gelöschte Unterseiten zurückholen). Ein Gast mit „Can edit“
// sieht im Papierkorb, was er selbst hineingelegt hat, und holt es zurück – auch nach dem Sync. Fremd Gelöschtes, der
// Papierkorb des Besitzers und alles außerhalb des geteilten Teilbaums bleiben unsichtbar und unerreichbar; „Can view“
// und „Can comment“ löschen nicht und holen nichts zurück. Wer gelöscht hat, hält der Server fest (`share_trashed`),
// nicht der Record.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restorePages, trashPages, type Block } from "@based/core";
import { SyncClient, openWorkspace } from "@based/sync";
import { afterEach, describe, expect, it } from "vitest";
import { get, post, startApp } from "./helpers.js";

let apps: { close: () => Promise<void> }[] = [];
let dirs: string[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const T = 700_000_000;

async function setup(opts: Parameters<typeof startApp>[0] = {}) {
  const app = await startApp(opts);
  apps.push(app);
  const shared = app.pages.create({ title: "Team Wiki", markdown: "Welcome to the wiki" });
  const sub = app.pages.create({ title: "Onboarding", parent: shared, markdown: "First day" });
  const other = app.pages.create({ title: "Handbook", parent: shared, markdown: "Rules" });
  const priv = app.pages.create({ title: "Private Diary", markdown: "secret thoughts" });
  const store = app.sync.store;
  const link = (role: "view" | "comment" | "edit") => app.share.createLink("access", shared, role, { kind: "owner" });
  const edit = link("edit");
  const guest = bearer(edit.secret!);
  let tick = 0;
  /** Der Record, wie ein Gerät ihn nach einer Änderung schickt (neuerer Stempel). */
  const later = (b: Block, change: Partial<Block>, restored = false): Block => {
    const next: Block = { ...structuredClone(b), ...change, stamp: { ...b.stamp!, millis: b.stamp!.millis + 1000 * ++tick, node: "guest" } };
    if (restored) delete next.trashedAt;
    return next;
  };
  const push = (records: Block[], headers = guest, deletions: string[] = []) =>
    post(`${app.url}/sync/v2/push`, { records: records.map((data) => ({ kind: "block", data })), deletions: deletions.map((id) => ({ kind: "block", id })) }, headers);
  const trash = (id: string, headers = guest, at = T) => push([later(store.blocks.get(id)!, { trashedAt: at })], headers);
  const restore = (id: string, headers = guest) => push([later(store.blocks.get(id)!, {}, true)], headers);
  const snapshot = async (headers = guest) => ((await get(`${app.url}/share/v1/snapshot`, headers)).body!.records as { kind: string; data: Block }[]).filter((r) => r.kind === "block").map((r) => r.data);
  const sees = async (id: string, headers = guest) => (await snapshot(headers)).some((b) => b.id === id);
  return { app, store, shared, sub, other, priv, edit, guest, link, later, push, trash, restore, snapshot, sees };
}

const rejectedIDs = (r: { body: Record<string, unknown> | undefined }) => ((r.body!.rejected ?? []) as { id: string }[]).map((d) => d.id);

describe("Gast legt eine Unterseite in den Papierkorb und holt sie zurück", () => {
  it("die Seite bleibt bei ihm (Pull und Snapshot bringen sie mit Inhalt, im Papierkorb), für andere ist sie weg", async () => {
    const { app, store, sub, guest, link, trash, snapshot, sees } = await setup();
    const first = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`, guest);
    expect(rejectedIDs(await trash(sub))).toEqual([]);
    expect(store.blocks.get(sub)?.trashedAt).toBe(T);
    // Pull nach dem eigenen Push: die Seite kommt als Record, nicht als Löschung
    const next = await get(`${app.url}/sync/v2/pull?after=${first.body!.next as number}`, guest);
    expect((next.body!.records as { data: Block }[]).map((r) => r.data.id)).toContain(sub);
    expect((next.body!.deletions as { id: string }[]).map((d) => d.id)).not.toContain(sub);
    // ein frisch geöffneter Tab desselben Links: Seite samt Inhalt, als gelöscht markiert
    const mine = await snapshot();
    expect(mine.find((b) => b.id === sub)?.trashedAt).toBe(T);
    expect(mine.map((b) => b.id)).toContain(store.children("b:" + sub)[0]);
    expect(app.share.ownTrash({ kind: "link", link: app.share.link(guest.Authorization.slice(7))! })).toEqual([sub]);
    // andere Gäste (zweiter Bearbeiten-Link, Lesen-Link) sehen sie nicht mehr
    for (const role of ["edit", "view"] as const) {
      const someone = bearer(link(role).secret!);
      expect(await sees(sub, someone)).toBe(false);
      expect((await snapshot(someone)).some((b) => b.parent === "b:" + sub)).toBe(false);
    }
    // die Leseansicht im Browser zeigt nichts aus dem Papierkorb, auch dem Löschenden nicht
    const html = await fetch(`${app.url}/s/${guest.Authorization.slice(7)}/${sub}`);
    expect(await html.text()).not.toContain("First day");
  });

  it("Zurückholen: ein Push ohne `trashedAt` wird angenommen, die Seite ist für alle wieder da", async () => {
    const { app, store, sub, link, trash, restore, sees } = await setup();
    const someone = bearer(link("view").secret!);
    const before = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`, someone);
    await trash(sub);
    const gone = await get(`${app.url}/sync/v2/pull?after=${before.body!.next as number}`, someone);
    expect((gone.body!.deletions as { id: string }[]).map((d) => d.id)).toContain(sub);
    expect(rejectedIDs(await restore(sub))).toEqual([]);
    expect(store.blocks.get(sub)?.trashedAt).toBeUndefined();
    expect(app.sync.persistence.db.all("SELECT id FROM share_trashed")).toEqual([]);
    expect(await sees(sub)).toBe(true);
    // der andere Gast bekommt Seite und Inhalt zurück, obwohl nur der Seiten-Record geändert wurde
    const back = await get(`${app.url}/sync/v2/pull?after=${gone.body!.next as number}`, someone);
    const ids = (back.body!.records as { data: Block }[]).map((r) => r.data.id);
    expect(ids).toEqual(expect.arrayContaining([sub, store.children("b:" + sub)[0]]));
  });

  it("über den echten Client: löschen, synchronisieren, die Seite liegt noch im Papierkorb des Gastes; zurückholen kommt beim Besitzer an", async () => {
    const { app, store, sub, other, edit } = await setup();
    const { openNodeDatabase } = await import("@based/sync/node");
    const ws = openWorkspace(openNodeDatabase());
    const client = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: edit.secret! });
    await client.syncNow();
    trashPages(ws.store, [sub]);
    await client.syncNow();
    await client.syncNow();
    expect(store.blocks.get(sub)?.trashedAt).toBeDefined();
    expect(ws.store.blocks.get(sub)?.trashedAt).toBeDefined();
    expect(ws.store.children("b:" + sub)).toHaveLength(1);
    // was der Besitzer löscht, verschwindet beim Gast wie bisher
    trashPages(store, [other]);
    await client.syncNow();
    expect(ws.store.blocks.has(other)).toBe(false);
    restorePages(ws.store, [sub]);
    await client.syncNow();
    expect(store.blocks.get(sub)?.trashedAt).toBeUndefined();
    expect(ws.store.blocks.get(sub)?.trashedAt).toBeUndefined();
    // … und holt der Besitzer seine Seite zurück, ist sie beim Gast ohne neuen Tab wieder da, mit Inhalt
    restorePages(store, [other]);
    await client.syncNow();
    expect(ws.store.blocks.get(other)?.trashedAt).toBeUndefined();
    expect(ws.store.children("b:" + other)).toHaveLength(1);
    client.stop();
  });

  it("holt der Besitzer nur den Seiten-Record zurück (Undo ohne neue Stempel), bringt der Pull den Inhalt trotzdem mit", async () => {
    const { app, store, sub, guest } = await setup();
    const first = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`, guest);
    store.transact("Trash", (tx) => tx.update(sub, (b) => { b.trashedAt = T; }));
    const gone = await get(`${app.url}/sync/v2/pull?after=${first.body!.next as number}`, guest);
    expect((gone.body!.deletions as { id: string }[]).map((d) => d.id)).toEqual(expect.arrayContaining([sub, store.children("b:" + sub)[0]]));
    store.transact("Undo", (tx) => tx.update(sub, (b) => { delete b.trashedAt; }));
    const back = await get(`${app.url}/sync/v2/pull?after=${gone.body!.next as number}`, guest);
    expect((back.body!.records as { data: Block }[]).map((r) => r.data.id)).toEqual(expect.arrayContaining([sub, store.children("b:" + sub)[0]]));
  });

  it("eine eingeladene Person (Geräte-Token) ebenso; der Eintrag übersteht einen Neustart des Servers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-share-trash-"));
    dirs.push(dir);
    const db = join(dir, "based.sqlite");
    const first = await setup({ db });
    const inv = first.app.share.createLink("invite", first.shared, "edit", { kind: "owner" });
    const ada = bearer(first.app.share.acceptInvite(inv.secret!, "Ada").token);
    expect(rejectedIDs(await first.trash(first.sub, ada))).toEqual([]);
    expect(await first.sees(first.sub, ada)).toBe(true);
    expect(await first.sees(first.sub)).toBe(false); // der Link-Gast hat sie nicht gelöscht
    await first.app.close();
    apps = [];
    const again = await startApp({ db });
    apps.push(again);
    const snap = (await get(`${again.url}/share/v1/snapshot`, ada)).body!.records as { kind: string; data: Block }[];
    expect(snap.find((r) => r.data.id === first.sub)?.data.trashedAt).toBe(T);
    const rec = structuredClone(again.sync.store.blocks.get(first.sub)!);
    delete rec.trashedAt;
    rec.stamp = { ...rec.stamp!, millis: rec.stamp!.millis + 5000, node: "ada" };
    const r = await post(`${again.url}/sync/v2/push`, { records: [{ kind: "block", data: rec }], deletions: [] }, ada);
    expect(rejectedIDs(r)).toEqual([]);
    expect(again.sync.store.blocks.get(first.sub)?.trashedAt).toBeUndefined();
  });

  it("/share/v1/me sagt der Gast-Ansicht, dass dieser Server ihr den eigenen Papierkorb lässt", async () => {
    const { app, guest } = await setup();
    expect((await get(`${app.url}/share/v1/me`, guest)).body).toMatchObject({ kind: "link", ownTrash: true });
  });

  it("endgültig löschen darf er auch die eigene gelöschte Seite nicht (BSD-282)", async () => {
    const { store, sub, push, trash } = await setup();
    await trash(sub);
    expect(rejectedIDs(await push([], undefined, [sub]))).toEqual([sub]);
    expect(store.blocks.has(sub)).toBe(true);
  });
});

describe("Angriffe über Wiederherstellen", () => {
  it("fremd Gelöschtes: nicht zurückholen, nicht übernehmen, nichts herausziehen, nichts darin ändern", async () => {
    const { app, store, shared, sub, guest, later, push, restore, trash, sees } = await setup();
    const inner = app.pages.create({ title: "Inner", parent: sub, markdown: "deep" });
    const para = store.children("b:" + sub).find((id) => id !== inner)!;
    trashPages(store, [sub]); // der Besitzer löscht
    const at = store.blocks.get(sub)!.trashedAt!;
    expect(await sees(sub)).toBe(false);
    // 1. zurückholen
    expect(rejectedIDs(await restore(sub))).toEqual([sub]);
    expect(store.blocks.get(sub)?.trashedAt).toBe(at);
    // 2. mit neuem `trashedAt` zu „seiner“ machen
    const taken = await trash(sub, guest, T + 5);
    expect(rejectedIDs(taken)).toEqual([sub]);
    expect(taken.body!.newer).toEqual([]); // und er bekommt die Server-Kopie nicht zu sehen
    expect(store.blocks.get(sub)?.trashedAt).toBe(at);
    expect(app.sync.persistence.db.all("SELECT id FROM share_trashed")).toEqual([]);
    // 3. dasselbe `trashedAt` noch einmal schicken macht sie auch nicht zu seiner
    await trash(sub, guest, at);
    expect(await sees(sub)).toBe(false);
    // 4. eine Unterseite herausziehen, einen Absatz ändern, etwas Neues hineinlegen, Inhalt endgültig löschen
    expect(rejectedIDs(await push([later(store.blocks.get(inner)!, { parent: "b:" + shared })]))).toEqual([inner]);
    expect(store.blocks.get(inner)?.parent).toBe("b:" + sub);
    expect(rejectedIDs(await push([later(store.blocks.get(para)!, { text: "hacked" })]))).toEqual([para]);
    const fresh: Block = { ...later(store.blocks.get(para)!, { text: "new" }), id: "0A0A0A0A-0000-4000-8000-00000000F00D" };
    expect(rejectedIDs(await push([fresh]))).toEqual([fresh.id]);
    expect(store.blocks.has(fresh.id)).toBe(false);
    expect(rejectedIDs(await push([], guest, [para]))).toEqual([para]);
    expect(store.blocks.has(para)).toBe(true);
    // eine lebende Seite in die fremd gelöschte schieben (sie verschwände ohne eigenen Papierkorb-Eintrag)
    const live = app.pages.create({ title: "Live", parent: shared });
    expect(rejectedIDs(await push([later(store.blocks.get(live)!, { parent: "b:" + sub })]))).toEqual([live]);
  });

  it("was ein anderer Gast gelöscht hat, holt er nicht zurück und sieht er nicht", async () => {
    const { app, store, shared, sub, link, trash, restore, sees } = await setup();
    const second = bearer(link("edit").secret!);
    const inv = app.share.createLink("invite", shared, "full", { kind: "owner" });
    const ada = bearer(app.share.acceptInvite(inv.secret!, "Ada").token);
    await trash(sub);
    for (const someone of [second, ada]) {
      expect(await sees(sub, someone)).toBe(false);
      expect(rejectedIDs(await restore(sub, someone))).toEqual([sub]);
    }
    expect(store.blocks.get(sub)?.trashedAt).toBe(T);
  });

  it("fremde Seiten-ID: eine Seite außerhalb des Bereichs weder löschen noch zurückholen", async () => {
    const { app, store, priv, trash, restore, snapshot } = await setup();
    expect(rejectedIDs(await trash(priv))).toEqual([priv]);
    expect(store.blocks.get(priv)?.trashedAt).toBeUndefined();
    trashPages(store, [priv]);
    const at = store.blocks.get(priv)!.trashedAt;
    const r = await restore(priv);
    expect(rejectedIDs(r)).toEqual([priv]);
    expect(r.body!.newer).toEqual([]);
    expect(store.blocks.get(priv)?.trashedAt).toBe(at);
    expect((await snapshot()).map((b) => b.id)).not.toContain(priv);
    expect(app.sync.persistence.db.all("SELECT id FROM share_trashed")).toEqual([]);
  });

  it("Seite außerhalb des Teilbaums: liegt die eigene gelöschte Seite nicht mehr im Bereich, ist sie weg; zurückholen nach draußen geht nie", async () => {
    const { store, sub, priv, later, push, trash, restore, sees } = await setup();
    await trash(sub);
    // beim Zurückholen gleich nach oben („w“) oder in eine private Seite legen
    expect(rejectedIDs(await push([later(store.blocks.get(sub)!, { parent: "w" }, true)]))).toEqual([sub]);
    expect(rejectedIDs(await push([later(store.blocks.get(sub)!, { parent: "b:" + priv }, true)]))).toEqual([sub]);
    expect(store.blocks.get(sub)?.trashedAt).toBe(T);
    // der Besitzer zieht die gelöschte Seite aus dem geteilten Bereich
    store.transact("Move", (tx) => tx.update(sub, (b) => { b.parent = "b:" + priv; }));
    expect(await sees(sub)).toBe(false);
    expect(rejectedIDs(await restore(sub))).toEqual([sub]);
    expect(store.blocks.get(sub)?.trashedAt).toBe(T);
  });

  it("löscht der Besitzer die Seite neu oder die Seite darüber, ist der Eintrag des Gastes hinfällig", async () => {
    const { store, shared, sub, trash, restore, sees } = await setup();
    await trash(sub);
    restorePages(store, [sub]);
    trashPages(store, [sub]);
    expect(await sees(sub)).toBe(false);
    expect(rejectedIDs(await restore(sub))).toEqual([sub]);
    // eigene gelöschte Seite, darüber löscht der Besitzer die geteilte Seite
    restorePages(store, [sub]);
    await trash(sub);
    expect(await sees(sub)).toBe(true);
    trashPages(store, [shared]);
    expect(await sees(sub)).toBe(false);
    expect(rejectedIDs(await restore(sub))).toEqual([sub]);
  });

  it("Rolle inzwischen herabgestuft: „Can view“ und „Can comment“ sehen den eigenen Papierkorb nicht mehr und holen nichts zurück", async () => {
    const { app, store, sub, edit, trash, restore, sees } = await setup();
    await trash(sub);
    for (const role of ["view", "comment"] as const) {
      app.share.setLinkRole(edit.link.id, role, { kind: "owner" });
      expect(await sees(sub)).toBe(false);
      expect(rejectedIDs(await restore(sub))).toEqual([sub]);
      expect(store.blocks.get(sub)?.trashedAt).toBe(T);
    }
    // wieder „Can edit“: die Seite liegt wieder in seinem Papierkorb
    app.share.setLinkRole(edit.link.id, "edit", { kind: "owner" });
    expect(await sees(sub)).toBe(true);
    expect(rejectedIDs(await restore(sub))).toEqual([]);
  });

  it("„Can view“ und „Can comment“ legen nichts in den Papierkorb", async () => {
    const { app, store, sub, link, trash } = await setup();
    for (const role of ["view", "comment"] as const) {
      expect(rejectedIDs(await trash(sub, bearer(link(role).secret!)))).toEqual([sub]);
      expect(store.blocks.get(sub)?.trashedAt).toBeUndefined();
    }
    expect(app.sync.persistence.db.all("SELECT id FROM share_trashed")).toEqual([]);
  });

  it("Link widerrufen: kein Papierkorb, kein Zurückholen", async () => {
    const { app, store, sub, edit, guest, trash, restore } = await setup();
    await trash(sub);
    app.share.revokeLink(edit.link.id, { kind: "owner" });
    expect((await get(`${app.url}/share/v1/snapshot`, guest)).status).toBe(401);
    expect((await restore(sub)).status).toBe(401);
    expect(store.blocks.get(sub)?.trashedAt).toBe(T);
  });

  it("Datenbank im fremden Papierkorb: ihre Records gehen nicht mehr an den Gast", async () => {
    const { app, store, shared, guest } = await setup();
    const { dbops } = await import("@based/core");
    const made = dbops.createDatabase(store, { parent: "b:" + shared, title: "Tasks" });
    const first = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`, guest);
    trashPages(store, [store.databases.get(made.databaseID)!.blockID]);
    const gone = await get(`${app.url}/sync/v2/pull?after=${first.body!.next as number}`, guest);
    store.transact("Rename", (tx) => tx.put({ kind: "database", data: { ...structuredClone(store.databases.get(made.databaseID)!), title: "Secret plans" } }));
    const next = await get(`${app.url}/sync/v2/pull?after=${gone.body!.next as number}`, guest);
    expect(JSON.stringify(next.body!.records)).not.toContain("Secret plans");
  });
});
