// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der erste Push eines Geräts mit vielen Seiten dauert auf einer langsamen Leitung. Andere haben die Seiten schon und
// ändern sie, während hier noch auf die Antwort gewartet und weitergearbeitet wird: Beide Änderungen bleiben.
// Gefunden vom Absturz-Dauertest (crash-soak.test.ts): Aus „A-run-1 · B-run-7“ wurde „A-run-123“.
import { addOption, addProperty, createDatabase, createPage, deleteOption, importArchive, insertPage, movePages, renamePage, setPageIcon, writeArchive, type RichText } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

const closing: (() => unknown)[] = [];
afterEach(async () => { for (const end of closing.splice(0).reverse()) await end(); });
async function server() {
  const app = await startApp();
  closing.push(() => app.close());
  return app;
}

/** Der nächste Zeitstempel ist sicher ein späterer. */
const later = () => new Promise((r) => setTimeout(r, 5));

function device(url: string, node: string, db: SqlDatabase = openNodeDatabase(), net: typeof fetch = fetch, ahead = 0) {
  const { store, persistence } = openWorkspace(db, { node });
  if (ahead > 0) store.clock.wallClock = () => Date.now() + ahead;
  const client = new SyncClient(store, persistence, { baseURL: url, token: TOKEN, fetch: net });
  return { store, db, sync: () => client.syncOnce() };
}

/** `reply`: Was geschieht, während die Antwort auf den ersten Push von A unterwegs ist, nachdem B umbenannt hat. */
async function firstPush(others: number, o: { infoFails?: boolean; replyLost?: boolean } = {}) {
  const app = await server();
  const b = device(app.url, "B");
  await b.sync();
  let pushes = 0, page = "", target = "";
  const move = () => movePages(a.store, [page], { kind: "page", id: target });
  let a = device(app.url, "A", undefined, async (input, init) => {
    const path = String(input);
    if (o.infoFails && pushes === 0 && path.includes("/sync/v2/info")) throw new TypeError("fetch failed (test)");
    const res = await fetch(input, init);
    if (!path.includes("/sync/v2/push") || ++pushes > 1) return res;
    await b.sync();
    renamePage(b.store, page, "A-run-1 · B-run-7");
    await b.sync();
    await later();
    if (o.replyLost) throw new TypeError("fetch failed (test)");
    move();
    return res;
  });
  page = createPage(a.store, { title: "A-run-1" });
  target = createPage(a.store, { title: "A-run-2" });
  for (let i = 0; i < others; i++) createPage(a.store, { title: `A-run-${i + 3}` });
  await a.sync().catch((e: unknown) => { if (!o.replyLost) throw e; });
  if (o.replyLost) {
    // Abgestürzt, bevor die Antwort da war: dieselbe Datei, ein neuer Prozess
    a = device(app.url, "A", a.db);
    move();
  }
  const state = (s: typeof b.store) => ({ text: s.blocks.get(page)?.text, parent: s.blocks.get(page)?.parent });
  return { a, b, page, state, server: () => state(app.sync.store), moved: "b:" + target };
}

for (const others of [10, 250]) {
  describe(`Erster Push mit ${others} weiteren Seiten`, () => {
    for (const [what, o] of [["Antwort kommt spät", {}], ["Auskunft des Servers fiel aus", { infoFails: true }], ["Absturz vor der Antwort", { replyLost: true }]] as const) {
      for (const first of ["A", "B"] as const) {
        it(`${what}, danach gleicht ${first} zuerst ab: Umbenennen dort und Verschieben hier bleiben`, async () => {
          const { a, b, page, state, server, moved } = await firstPush(others, o);
          if (first === "A") await a.sync();
          renamePage(b.store, page, "A-run-1 · B-run-23");
          for (let i = 0; i < 3; i++) for (const d of first === "A" ? [a, b] : [b, a]) await d.sync();
          expect(server()).toEqual({ text: "A-run-1 · B-run-23", parent: moved });
          expect(state(a.store)).toEqual(server());
          expect(state(b.store)).toEqual(server());
        });
      }
    }
  });
}

type Store = ReturnType<typeof device>["store"];
const look = (s: Store, id: string) => ({ text: s.blocks.get(id)?.text, icon: JSON.stringify(s.blocks.get(id)).match(/📌|🔵/u)?.[0] });
const HOUR = 3_600_000;
const gone = () => { throw new TypeError("fetch failed (test)"); };
const isPush = (input: unknown) => String(input).includes("/sync/v2/push");

/** Dieselbe Datei auf zwei Geräten. B verbindet sich zuerst: Der Server hat „Plan alt“, von A weiß er nichts. */
async function copied(others: number) {
  const app = await server(), dir = mkdtempSync(join(tmpdir(), "based-first-push-"));
  closing.unshift(() => rmSync(dir, { recursive: true, force: true }));
  const files = ["a.db", "b.db"].map((name) => join(dir, name)), db = openNodeDatabase(files[0]!);
  const { store } = openWorkspace(db, { node: "S" });
  const page = createPage(store, { title: "Plan alt" });
  // Für die Aufteilung des Pushs zählt jeder Record. Die Füllseiten brauchen keine 2.300 einzelnen SQLite-Commits.
  store.transact("Testseiten", (tx) => {
    for (let i = 0; i < others; i++) insertPage(store, tx, { title: `S-${i}` });
  });
  const archive = writeArchive(store);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  copyFileSync(files[0]!, files[1]!);
  const open = (file: string) => {
    const opened = openNodeDatabase(file);
    closing.push(() => opened.close());
    return opened;
  };
  const b = device(app.url, "B", open(files[1]!));
  await b.sync();
  expect(app.sync.store.blocks.get(page)?.text).toBe("Plan alt");
  await later();
  return { app, b, page, archive, file: () => open(files[0]!) };
}

/** Alle gleichen sich ab; am Server und überall steht dasselbe. */
async function settle(app: Awaited<ReturnType<typeof server>>, page: string, ...devices: { store: Store; sync: () => Promise<unknown> }[]) {
  for (let i = 0; i < 3; i++) for (const d of devices) await d.sync();
  const end = look(app.sync.store, page);
  for (const d of devices) expect(look(d.store, page)).toEqual(end);
  return end;
}

describe("Erster Push, der nie ankam: Der ältere Stand am Server nimmt die Änderung hier nicht zurück", () => {
  for (const ahead of [0, 3 * HOUR]) for (const otherIcon of [false, true]) {
    it(`erster Versuch ohne Verbindung${ahead ? ", Uhr geht vor" : ""}${otherIcon ? ", dort danach ein Icon gesetzt" : ""}`, async () => {
      const { app, b, page, file } = await copied(250);
      let online = false;
      const a = device(app.url, "A", file(), async (input, init) => (online ? fetch(input, init) : gone()), ahead);
      renamePage(a.store, page, "Plan neu");
      await a.sync().catch(() => undefined);
      await later();
      if (otherIcon) {
        setPageIcon(b.store, page, "🔵");
        await b.sync();
        await later();
      }
      setPageIcon(a.store, page, "📌");
      online = true;
      expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu", icon: "📌" });
    });
  }

  it("auch der zweite Versuch, nach einer weiteren Änderung, kam nie an", async () => {
    const { app, b, page, file } = await copied(250);
    let online = false;
    const a = device(app.url, "A", file(), async (input, init) => (online || !isPush(input) ? fetch(input, init) : gone()));
    for (const title of ["Plan neu", "Plan neu 2"]) {
      renamePage(a.store, page, title);
      await a.sync().catch(() => undefined);
      await later();
    }
    setPageIcon(b.store, page, "🔵");
    await b.sync();
    await later();
    setPageIcon(a.store, page, "📌");
    online = true;
    expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu 2", icon: "📌" });
  });

  it("eine Option, die nach dem ersten Versuch gelöscht wurde, kommt nicht zurück", async () => {
    const app = await server(), b = device(app.url, "B"), dir = mkdtempSync(join(tmpdir(), "based-first-push-"));
    closing.unshift(() => rmSync(dir, { recursive: true, force: true }));
    const db = openNodeDatabase(join(dir, "a.db")), { store } = openWorkspace(db, { node: "S" });
    for (let i = 0; i < 250; i++) createPage(store, { title: `S-${i}` });
    const { databaseID } = createDatabase(store, { parent: "b:" + createPage(store, { title: "Liste" }) });
    const status = addProperty(store, databaseID, "Status", "select")!, done = addOption(store, databaseID, status, "fertig")!;
    const options = (s: Store) => s.databases.get(databaseID)?.properties.find((x) => x.id === status)?.options?.map((o) => o.name);
    importArchive(b.store, writeArchive(store));
    await b.sync();
    expect(options(app.sync.store)).toEqual(["fertig"]);
    await later();
    let online = false;
    const a = device(app.url, "A", db, async (input, init) => (online ? fetch(input, init) : gone()));
    addOption(a.store, databaseID, status, "neu");
    await a.sync().catch(() => undefined);
    await later();
    deleteOption(a.store, databaseID, status, done);
    online = true;
    for (let i = 0; i < 2; i++) for (const d of [a, b]) await d.sync();
    for (const s of [app.sync.store, a.store, b.store]) expect(options(s)).toEqual(["neu"]);
  });

  it("Push in Teilen: geändert, während Teil 1 läuft, die Seite liegt in Teil 2", async () => {
    const { app, b, page, file } = await copied(2300);
    let pushes = 0;
    let titleAfterFirstPush: RichText | undefined;
    const a = device(app.url, "A", file(), async (input, init) => {
      const res = await fetch(input, init);
      if (isPush(input) && ++pushes === 1) {
        titleAfterFirstPush = app.sync.store.blocks.get(page)?.text;
        setPageIcon(a.store, page, "📌");
      }
      return res;
    });
    renamePage(a.store, page, "Plan neu");
    expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu", icon: "📌" });
    expect(pushes).toBeGreaterThan(1);
    expect(titleAfterFirstPush).toBe("Plan alt");
  });

  it("die Änderung dort wartet noch, während hier abgeglichen wird: Beide bleiben", async () => {
    const { app, b, page, file } = await copied(250);
    let online = false;
    const a = device(app.url, "A", file(), async (input, init) => (online ? fetch(input, init) : gone()));
    renamePage(a.store, page, "Plan neu");
    await a.sync().catch(() => undefined);
    await later();
    setPageIcon(b.store, page, "🔵");
    await later();
    renamePage(a.store, page, "Plan neu 2");
    online = true;
    expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu 2", icon: "🔵" });
  });

  it("dort früher geändert, aber erst später abgeglichen: Die Änderung dort gilt danach nicht als zurückgenommen", async () => {
    const { app, b, page, file } = await copied(250);
    let online = false;
    const a = device(app.url, "A", file(), async (input, init) => (online ? fetch(input, init) : gone()));
    renamePage(a.store, page, "Plan neu");
    await a.sync().catch(() => undefined);
    await later();
    setPageIcon(b.store, page, "🔵");
    await later();
    renamePage(a.store, page, "Plan neu 2");
    await later();
    await b.sync();
    online = true;
    expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu 2", icon: "🔵" });
  });

  it("Holen klappt, Schicken nicht: Wer dort an seinem Titel weiterschreibt, behält ihn", async () => {
    const { app, b, page, file } = await copied(250);
    let line: "aus" | "nur holen" | "an" = "aus";
    const a = device(app.url, "A", file(), async (input, init) => (line === "aus" || (line === "nur holen" && isPush(input)) ? gone() : fetch(input, init)));
    renamePage(a.store, page, "Plan neu");
    await a.sync().catch(() => undefined);
    await later();
    renamePage(b.store, page, "Plan Garten");
    await b.sync();
    await later();
    setPageIcon(a.store, page, "📌");
    line = "nur holen";
    await a.sync().catch(() => undefined);
    await later();
    renamePage(b.store, page, "Plan Garten 2028");
    await b.sync();
    line = "an";
    expect((await settle(app, page, a, b)).text).toContain("Garten 2028");
  });

  it("nach einem Versuch an einer anderen Adresse", async () => {
    const { app, b, page, file } = await copied(250);
    const db = file(), wrong = device("http://127.0.0.1:9", "A", db, async () => gone());
    renamePage(wrong.store, page, "Plan neu");
    await wrong.sync().catch(() => undefined);
    await later();
    const a = device(app.url, "A", db);
    setPageIcon(a.store, page, "📌");
    expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu", icon: "📌" });
  });

  for (const when of ["vor", "nach"] as const) {
    it(`Archiv importiert ${when} dem ersten Versuch (IDs und Stempel bleiben)`, async () => {
      const { app, b, page, archive } = await copied(250);
      // Das Archiv eines dritten Geräts, das dort weitergearbeitet hat
      const c = device(app.url, "C");
      importArchive(c.store, archive);
      renamePage(c.store, page, "Plan neu");
      const newer = writeArchive(c.store);
      let online = false;
      const a = device(app.url, "A", undefined, async (input, init) => (online ? fetch(input, init) : gone()));
      for (let i = 0; i < 250; i++) createPage(a.store, { title: `A-${i}` });
      if (when === "vor") importArchive(a.store, newer);
      await a.sync().catch(() => undefined);
      if (when === "nach") importArchive(a.store, newer);
      expect(a.store.blocks.get(page)?.text).toBe("Plan neu");
      await later();
      setPageIcon(a.store, page, "📌");
      online = true;
      expect(await settle(app, page, a, b)).toEqual({ text: "Plan neu", icon: "📌" });
    });
  }
});

describe("Erster Push, der ankam: Beide Änderungen bleiben", () => {
  it("Teil 1 bestätigt, Antwort auf Teil 2 verloren", async () => {
    const app = await server(), b = device(app.url, "B");
    await b.sync();
    let pushes = 0;
    const a = device(app.url, "A", undefined, async (input, init) => {
      const res = await fetch(input, init);
      return isPush(input) && ++pushes === 2 ? gone() : res;
    });
    const pages = [createPage(a.store, { title: "eins" })];
    for (let i = 0; i < 2300; i++) createPage(a.store, { title: `x${i}` });
    pages.push(createPage(a.store, { title: "zwei" }));
    await a.sync().catch(() => undefined);
    await b.sync();
    for (const p of pages) setPageIcon(b.store, p, "🔵");
    await b.sync();
    await later();
    for (const p of pages) renamePage(a.store, p, "A halb");
    await later();
    for (const p of pages) renamePage(a.store, p, "A fertig");
    for (const p of pages) expect(await settle(app, p, a, b)).toEqual({ text: "A fertig", icon: "🔵" });
  });

  it("nach einem Versuch ohne Verbindung sehr viel auf einmal angelegt, geändert während des Pushs", async () => {
    const app = await server(), b = device(app.url, "B");
    await b.sync();
    let online = false, pushes = 0, page = "";
    const a = device(app.url, "A", undefined, async (input, init) => {
      if (!online) gone();
      const res = await fetch(input, init);
      if (isPush(input) && ++pushes === 1) {
        await b.sync();
        setPageIcon(b.store, page, "🔵");
        await b.sync();
        await later();
        renamePage(a.store, page, "A neu");
      }
      return res;
    });
    createPage(a.store, { title: "vorher" });
    await a.sync().catch(() => undefined);
    a.store.transact("Import", () => {
      page = createPage(a.store, { title: "Import" });
      for (let i = 0; i < 2500; i++) createPage(a.store, { title: `i${i}` });
    });
    online = true;
    expect(await settle(app, page, a, b)).toEqual({ text: "A neu", icon: "🔵" });
  });

  // Der Server stempelt neu, und niemand erfährt es: Die Antwort ging verloren
  for (const renamed of [false, true]) it(`Uhr geht vor, Antwort verloren${renamed ? ", Seite erst nach einem Versuch ohne Verbindung angelegt und geändert" : ""}`, async () => {
    const app = await server(), b = device(app.url, "B");
    await b.sync();
    let online = !renamed, pushes = 0;
    const a = device(app.url, "A", undefined, async (input, init) => {
      if (!online) gone();
      const res = await fetch(input, init);
      return isPush(input) && ++pushes === 1 ? gone() : res;
    }, 3 * HOUR);
    if (renamed) await a.sync().catch(() => undefined);
    const page = createPage(a.store, { title: renamed ? "Entwurf" : "Plan" });
    if (renamed) renamePage(a.store, page, "Plan");
    online = true;
    await a.sync().catch(() => undefined);
    await b.sync();
    setPageIcon(b.store, page, "🔵");
    await b.sync();
    await later();
    renamePage(a.store, page, "Plan A");
    expect(await settle(app, page, a, b)).toEqual({ text: "Plan A", icon: "🔵" });
  });
});
