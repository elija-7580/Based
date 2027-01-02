// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der erste Push kommt an, seine Antwort nicht. Die Seite darin war geändert worden, bevor er hinausging. Kann der
// Server nicht mehr sagen, welchen Stand er hatte, zählt bei wenigen Seiten der hinausgeschickte Stand.
import { createPage, renamePage, setPageIcon } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

const closing: (() => unknown)[] = [];
afterEach(async () => { for (const end of closing.splice(0).reverse()) await end(); });

/** Der nächste Zeitstempel ist sicher ein späterer. */
const later = () => new Promise((r) => setTimeout(r, 5));
const gone = (): never => { throw new TypeError("fetch failed (test)"); };
const isPush = (input: unknown) => String(input).includes("/sync/v2/push");

type Options = ConstructorParameters<typeof SyncClient>[2];
function device(url: string, node: string, o: Partial<Options> = {}, db: SqlDatabase = openNodeDatabase()) {
  const { store, persistence } = openWorkspace(db, { node });
  const client = new SyncClient(store, persistence, { baseURL: url, token: TOKEN, ...o });
  return { store, persistence, client, db, sync: () => client.syncOnce() };
}
type Store = ReturnType<typeof device>["store"];
const look = (s: Store, id: string) => ({ text: s.blocks.get(id)?.text, icon: JSON.stringify(s.blocks.get(id) ?? null).match(/📌|🔵/u)?.[0] });

/** Ein Server von vor `seen`/`had`: Er versteht die Angaben nicht und macht selbst keine. */
async function asOlderServer(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  const sent = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
  delete sent?.seen;
  const res = await fetch(input, sent ? { ...init, body: JSON.stringify(sent) } : init);
  const body = await res.json() as Record<string, unknown> & { sync?: Record<string, unknown> };
  for (const key of ["had", "blind", "unseen"]) delete body[key];
  delete body.sync?.seen;
  const headers = new Headers(res.headers);
  for (const key of ["content-length", "content-encoding"]) headers.delete(key);
  return new Response(JSON.stringify(body), { status: res.status, headers });
}

const EDITS = ["nach einem Versuch ohne Verbindung angelegt", "während des Datei-Uploads umbenannt"] as const;
const TROUBLES = ["der Server startet neu", "ein älterer Server", "B ist schneller, die Uhr von A geht 2 s vor"] as const;

/** A schickt „Plan“, die Antwort geht verloren. B setzt ein Icon, A benennt um. */
async function unanswered(others: number, edit: (typeof EDITS)[number], trouble: (typeof TROUBLES)[number]) {
  const dir = mkdtempSync(join(tmpdir(), "based-first-push-small-"));
  closing.push(() => rmSync(dir, { recursive: true, force: true }));
  const options = { db: join(dir, "server.sqlite") };
  let app = await startApp(options);
  closing.push(() => app.close());
  const url = app.url, offline = edit === EDITS[0], race = trouble === TROUBLES[2];
  const send: typeof fetch = (input, init) => (trouble === TROUBLES[1] ? asOlderServer : fetch)(String(input).replace(url, app.url), init);
  const b = device(url, "B", { fetch: send });
  await b.sync();

  let online = !offline, pushes = 0, uploads = 0, page = "";
  const a = device(url, "A", {
    fetch: async (input, init) => {
      if (!online) gone();
      if (isPush(input) && ++pushes === 2 && race) {
        setPageIcon(b.store, page, "🔵");
        await b.sync();
        await later();
      }
      const res = await send(input, init);
      return isPush(input) && pushes === 1 ? gone() : res;
    },
    beforePush: async () => {
      if (offline || ++uploads > 1) return;
      renamePage(a.store, page, "Plan");
      await later();
    },
  });
  if (race) a.store.clock.wallClock = () => Date.now() + 2000;
  for (let i = 0; i < others; i++) createPage(a.store, { title: `S-${i}` });
  if (offline) await a.sync().catch(() => undefined);
  page = createPage(a.store, { title: "Pl" });
  await later();
  if (offline) renamePage(a.store, page, "Plan");
  online = true;
  await a.sync().catch(() => undefined);
  await b.sync();
  expect(look(b.store, page)).toEqual({ text: "Plan", icon: undefined });
  await later();
  if (!race) {
    setPageIcon(b.store, page, "🔵");
    await b.sync();
    await later();
  }
  if (trouble === TROUBLES[0]) {
    await app.close();
    app = await startApp(options);
  }
  renamePage(a.store, page, "Plan fertig");
  for (let i = 0; i < 3; i++) for (const d of [a, b]) await d.sync();
  const end = look(app.sync.store, page);
  for (const d of [a, b]) expect(look(d.store, page)).toEqual(end);
  return end;
}

describe("Erster Push mit wenigen Seiten, ohne Antwort und ohne Auskunft des Servers: Das Icon von B und der Titel von A bleiben", () => {
  for (const edit of EDITS) for (const trouble of TROUBLES) {
    it(`Seite ${edit}, ${trouble}`, async () => {
      expect(await unanswered(5, edit, trouble)).toEqual({ text: "Plan fertig", icon: "🔵" });
    });
  }
});

// Heutiger Stand, kein Ziel: Ohne gemerkte Ausgangsstände (über 200 Records) und ohne Auskunft des Servers gilt die
// spätere Seite ganz. Wer das verbessert, ändert diese Erwartung.
describe("Erster Push mit vielen Seiten, ohne Antwort, dann startet der Server neu", () => {
  for (const edit of EDITS) {
    it(`Seite ${edit}: Der Titel von A bleibt, das Icon von B nicht`, async () => {
      expect(await unanswered(250, edit, TROUBLES[0])).toEqual({ text: "Plan fertig", icon: undefined });
    });
  }
});

describe("Kennzeichen des ersten Pushes", () => {
  const FIRST_PUSH = "sync.v2.firstPush", BOUND_TO = "sync.v2.server";

  it("steht, bevor die Datei an einen Server gebunden ist, und überlebt keinen Serverwechsel", async () => {
    const one = await startApp(), two = await startApp();
    closing.push(() => one.close(), () => two.close());
    let online = false;
    const a = device(one.url, "A", { fetch: async (input, init) => (online ? fetch(input, init) : gone()) });
    const page = createPage(a.store, { title: "Plan" });
    await a.sync().catch(() => undefined);
    expect(a.persistence.meta(BOUND_TO)).toBeUndefined();
    expect(a.persistence.meta(FIRST_PUSH)).toBe("1");
    online = true;
    await a.sync();
    expect(a.persistence.meta(BOUND_TO)).toBe(one.url);

    const moved = device(two.url, "A", {}, a.db);
    await moved.sync().catch(() => undefined);
    moved.client.approveServerChange();
    await moved.sync();
    expect(moved.persistence.meta(BOUND_TO)).toBe(two.url);
    expect(moved.persistence.meta(FIRST_PUSH)).toBeUndefined();
    expect(look(two.sync.store, page).text).toBe("Plan");
  });
});
