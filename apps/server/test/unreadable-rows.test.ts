// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeilen, die der Server selbst nicht lesen kann (seine Datei stammt von einer neueren Version): Er kann sie nicht
// ausliefern. Ein Gerät im Voll-Pull darf daraus nicht schließen, der Record sei weg, und seine gültige Kopie löschen.
// Der Besitzer bekommt die Schlüssel (`unreadable`), ein Gast nur den Hinweis `incomplete` – ob er die Zeile sehen
// dürfte, lässt sich ohne ihren Inhalt nicht prüfen, also erfährt er auch keinen Schlüssel.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPage, keyOf, type WorkspaceStore } from "@based/core";
import { FULL_PULL_OWED_KEY, openWorkspace, PULLED_KEY, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const device = () => openWorkspace(openNodeDatabase());
const deleteForever = (s: WorkspaceStore, id: string) => s.transact("Delete forever", (tx) => tx.remove(keyOf("block", id)));
const FAR = () => Date.now() + 200 * 86_400_000;

/** Server neu starten; dazwischen wird die Zeile so umgeschrieben, wie eine spätere Version sie hinterlassen könnte. */
async function restartWithUnreadable(file: string, close: () => Promise<void>, ids: string[]) {
  await close();
  const raw = openNodeDatabase(file);
  for (const id of ids) raw.run("UPDATE records SET data = ? WHERE kind = 'block' AND id = ?", [new TextEncoder().encode(JSON.stringify({ id, type: 7, v: 9 })), id]);
  raw.close();
  const app = await startApp({ db: file });
  cleanup.push(() => app.close());
  return app;
}

describe("Zeilen, die der Server nicht lesen kann", () => {
  it("Besitzer: die Pull-Seite nennt die Schlüssel; ein Voll-Pull behält die lokale Kopie und bleibt geschuldet", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "based-unr-")), "server.sqlite");
    const first = await startApp({ db: file });
    const a = device(), b = device();
    const ids = ["one", "two", "three"].map((t) => createPage(a.store, { title: t }));
    const [p1, p2, p3] = ids as [string, string, string];
    const sync = (d: ReturnType<typeof device>, url: string) => new SyncClient(d.store, d.persistence, { baseURL: url, token: TOKEN }).syncOnce();
    await sync(a, first.url);
    await sync(b, first.url);
    deleteForever(a.store, p2);
    await sync(a, first.url);
    expect(first.sync.compactTombstones(90, FAR())).toBeGreaterThan(0);
    const app = await restartWithUnreadable(file, () => first.close(), [p1]);

    const page = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`);
    expect(page.body!.unreadable).toEqual([{ kind: "block", id: p1 }]);
    expect((page.body!.records as { data: { id: string } }[]).some((r) => r.data.id === p1)).toBe(false);

    // B liegt hinter oldestSeq: Voll-Pull. Die Adresse ist neu (anderer Port) – das ist hier nicht das Thema.
    b.persistence.setMeta("sync.v2.server", app.url);
    const r = await sync(b, app.url);
    expect(r.fullPull).toBe(true);
    expect(b.store.blocks.get(p1)).toBeDefined(); // der Server hat sie, nur nicht lesbar
    expect(b.store.blocks.get(p2)).toBeUndefined(); // wirklich gelöscht
    expect(b.store.blocks.get(p3)).toBeDefined();
    expect(b.persistence.meta(FULL_PULL_OWED_KEY)).toBe("1");
    expect(b.persistence.metaInt(PULLED_KEY)).toBeGreaterThan(0);
  });

  it("Dateien aufräumen: solange Zeilen unlesbar sind, wird keine Datei gelöscht", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "based-unr-")), "server.sqlite");
    const first = await startApp({ db: file });
    const id = createPage(first.sync.store, { title: "Image" });
    const bytes = Buffer.from("picture"), hash = createHash("sha256").update(bytes).digest("hex");
    await first.assets.write(hash, 0, bytes.length, bytes);
    const app = await restartWithUnreadable(file, () => first.close(), [id]);
    app.collectAssets(Date.now());
    expect(app.collectAssets(FAR()).removed).toBe(0);
    expect(app.assets.locate(hash)).toBeDefined();
  });

  it("ältere Clients: das Feld ist zusätzlich, die Seite sonst unverändert; ohne unlesbare Zeilen fehlt es", async () => {
    const app = await startApp();
    cleanup.push(() => app.close());
    app.pages.create({ title: "Fine" });
    const page = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`);
    expect(Object.keys(page.body!).sort()).toEqual(["deletions", "more", "next", "records"]);
  });

  it("Gast: kein Schlüssel, nur `incomplete` – und sein Voll-Pull löscht nichts auf Verdacht", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "based-unr-")), "server.sqlite");
    const first = await startApp({ db: file });
    const shared = first.pages.create({ title: "Team Wiki", markdown: "Welcome" });
    const inside = first.pages.create({ title: "Onboarding", parent: shared, markdown: "First day" });
    const gone = first.pages.create({ title: "Old page", parent: shared });
    const priv = first.pages.create({ title: "Private Diary", markdown: "secret" });
    const link = await post(`${first.url}/share/v1/links`, { pageID: shared, kind: "access", role: "view" }, auth);
    const secret = (link.body as { secret: string }).secret;
    const guest = device();
    const guestSync = (url: string) => new SyncClient(guest.store, guest.persistence, { baseURL: url, token: secret }).syncOnce();
    await guestSync(first.url);
    expect(guest.store.blocks.get(inside)).toBeDefined();
    expect(guest.store.blocks.get(priv)).toBeUndefined();
    deleteForever(first.sync.store, gone);
    expect(first.sync.compactTombstones(90, FAR())).toBeGreaterThan(0);
    // Eine Zeile im geteilten Bereich und eine private werden unlesbar.
    const app = await restartWithUnreadable(file, () => first.close(), [inside, priv]);

    const page = await get(`${app.url}/sync/v2/pull?after=0&limit=5000`, { Authorization: `Bearer ${secret}` });
    expect(page.status).toBe(200);
    expect(page.body!.unreadable).toBeUndefined();
    expect(page.body!.incomplete).toBe(true);
    expect(JSON.stringify(page.body)).not.toContain(priv);
    expect(JSON.stringify(page.body)).not.toContain(inside);

    guest.persistence.setMeta("sync.v2.server", app.url);
    const r = await guestSync(app.url);
    expect(r.fullPull).toBe(true);
    expect(guest.store.blocks.get(inside)).toBeDefined();
    expect(guest.store.blocks.get(gone)).toBeDefined(); // unvollständiger Stand: keine Löschung, auch nicht die berechtigte
    expect(guest.persistence.meta(FULL_PULL_OWED_KEY)).toBe("1");
  });
});
