// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { plainText } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { OWNER } from "../src/share.js";
import { TOKEN } from "./helpers.js";

it("three independent stores retain scoped offline changes across a server restart and revocation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-team-pilot-"));
  const start = () => createApp({ db: join(dir, "team.sqlite"), token: TOKEN, scheduleEvery: false, compactEvery: false, log: silentLogger });
  let app = start();
  const files = [0, 1, 2].map(n => openNodeDatabase(join(dir, n + ".sqlite")));
  try {
    const { port } = await app.listen(0, "127.0.0.1");
    const make = () => app.pages.create({ title: "Lunora", markdown: "" });
    const first = make(), second = make(), personal = make();
    const editor = app.share.createUser("Ari"), viewer = app.share.createUser("Jo");
    app.share.setGrant(editor.id, first, "edit", OWNER);
    app.share.setGrant(viewer.id, second, "view", OWNER);
    const device = (n: number, token: string) => {
      const { store, persistence } = openWorkspace(files[n]!, { node: "pilot-" + n });
      const client = new SyncClient(store, persistence, { baseURL: "http://127.0.0.1:" + port, token });
      return { store, sync: () => client.syncOnce(), title: (id: string) => plainText(store.blocks.get(id)?.text ?? "") };
    };
    const owner = device(0, TOKEN), a = device(1, app.share.issueUserToken(editor.id)!), b = device(2, app.share.issueUserToken(viewer.id)!);
    await Promise.all([owner.sync(), a.sync(), b.sync()]);
    expect(a.title(first)).toBe("Lunora");
    expect(b.title(second)).toBe("Lunora");
    expect(a.store.blocks.has(second)).toBe(false);
    expect(b.store.blocks.has(first)).toBe(false);
    for (const user of [a, b]) expect(user.store.blocks.has(personal)).toBe(false);
    await app.close();
    a.store.setText(first, "Customer review");
    owner.store.setText(second, "Team review");
    app = start();
    await app.listen(port, "127.0.0.1");
    await Promise.all([owner.sync(), a.sync()]);
    await Promise.all([owner.sync(), b.sync()]);
    expect(owner.title(first)).toBe("Customer review");
    expect(b.title(second)).toBe("Team review");
    app.share.setGrant(viewer.id, second, null, OWNER);
    owner.store.setText(second, "Private update");
    await owner.sync();
    await b.sync();
    expect(b.title(second)).not.toBe("Private update");
    expect(owner.title(personal)).toBe("Lunora");
  } finally {
    await app.close();
    for (const file of files) file.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("retains offline edits across an address reassignment and resumes only in the original organisation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-address-pilot-"));
  const start = (name: string) => createApp({ db: join(dir, name + ".sqlite"), token: TOKEN, scheduleEvery: false, compactEvery: false, log: silentLogger });
  const file = openNodeDatabase(join(dir, "client.sqlite"));
  let app = start("first");
  try {
    const { port } = await app.listen(0, "127.0.0.1");
    const id = app.pages.create({ title: "Lunora", markdown: "" });
    const { store, persistence } = openWorkspace(file, { node: "pilot" });
    const connect = (token = TOKEN) => new SyncClient(store, persistence, { baseURL: "http://127.0.0.1:" + port, token });
    await connect().syncOnce();
    await app.close();
    store.setText(id, "Private offline edit");
    app = start("second");
    await app.listen(port, "127.0.0.1");
    const other = app.pages.create({ title: "Lunora", markdown: "" });
    const before = app.sync.seq;
    await expect(connect().syncOnce()).rejects.toThrow("Workspace or account changed");
    expect(app.sync.seq).toBe(before);
    expect(store.blocks.has(other)).toBe(false);
    await app.close();
    app = start("first");
    await app.listen(port, "127.0.0.1");
    const guest = app.share.createUser("Ari");
    app.share.setGrant(guest.id, id, "edit", OWNER);
    await expect(connect(app.share.issueUserToken(guest.id)!).syncOnce()).rejects.toThrow("Workspace or account changed");
    expect(plainText(store.blocks.get(id)!.text)).toBe("Private offline edit");
    const prior = app.sync.seq;
    await connect().syncOnce();
    expect(app.sync.seq).toBeGreaterThan(prior);
    const fresh = openNodeDatabase(join(dir, "second-device.sqlite"));
    try {
      const second = openWorkspace(fresh, { node: "pilot-other" });
      await new SyncClient(second.store, second.persistence, { baseURL: "http://127.0.0.1:" + port, token: TOKEN }).syncOnce();
      expect(plainText(second.store.blocks.get(id)!.text)).toBe("Private offline edit");
      expect(second.store.blocks.has(other)).toBe(false);
    } finally { fresh.close(); }
  } finally {
    await app.close();
    file.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Ein Server auf der Platte und je Person eine eigene Gerätedatei. Nach `restart` antwortet er unter derselben Adresse. */
async function team(name: string) {
  const dir = mkdtempSync(join(tmpdir(), `based-${name}-pilot-`));
  const start = () => createApp({ db: join(dir, "team.sqlite"), token: TOKEN, scheduleEvery: false, compactEvery: false, log: silentLogger });
  const files: ReturnType<typeof openNodeDatabase>[] = [];
  let app = start();
  const { port } = await app.listen(0, "127.0.0.1");
  return {
    get app() { return app; },
    device(node: string, token: string) {
      const file = openNodeDatabase(join(dir, node + ".sqlite"));
      files.push(file);
      const { store, persistence } = openWorkspace(file, { node });
      const connect = (as: string) => new SyncClient(store, persistence, { baseURL: "http://127.0.0.1:" + port, token: as });
      let client = connect(token);
      return {
        store,
        sync: () => client.syncOnce(),
        signInAgain(next: string) { client = connect(next); },
        text: (id: string) => plainText(store.blocks.get(id)?.text ?? ""),
      };
    },
    offline: () => app.close(),
    async restart() {
      app = start();
      await app.listen(port, "127.0.0.1");
    },
    async end() {
      await app.close();
      for (const file of files) file.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

it("refuses a reader twice, also after a new sign-in, and an editor whose access ended while offline", async () => {
  const pilot = await team("roles");
  try {
    const page = pilot.app.pages.create({ title: "Lunora", markdown: "" });
    const editor = pilot.app.share.createUser("Ari"), reader = pilot.app.share.createUser("Jo");
    pilot.app.share.setGrant(editor.id, page, "edit", OWNER);
    pilot.app.share.setGrant(reader.id, page, "view", OWNER);
    const a = pilot.device("owner", TOKEN);
    const b = pilot.device("editor", pilot.app.share.issueUserToken(editor.id)!);
    const c = pilot.device("reader", pilot.app.share.issueUserToken(reader.id)!);
    for (const d of [a, b, c]) await d.sync();
    for (const d of [a, b, c]) expect(d.text(page)).toBe("Lunora");

    for (const attempt of ["first", "second"]) {
      if (attempt === "second") c.signInAgain(pilot.app.share.issueUserToken(reader.id)!);
      const before = pilot.app.sync.seq;
      c.store.setText(page, `Reader, ${attempt} attempt`);
      await c.sync();
      expect(pilot.app.sync.seq, attempt).toBe(before);
      expect(c.text(page), attempt).toBe("Lunora");
    }

    b.store.setText(page, "Written before the access ended");
    pilot.app.share.setGrant(editor.id, page, null, OWNER);
    const revoked = pilot.app.sync.seq;
    await b.sync();
    expect(pilot.app.sync.seq).toBe(revoked);
    for (const d of [a, c]) await d.sync();
    for (const d of [a, c]) expect(d.text(page)).toBe("Lunora");
  } finally { await pilot.end(); }
});

it.each(["owner", "editor"] as const)("keeps both offline contributions across a restart when the %s reconnects first", async (first) => {
  const pilot = await team("offline");
  try {
    const shared = pilot.app.pages.create({ title: "Lunora launch", markdown: "Shared plan" });
    const notes = pilot.app.pages.create({ title: "Lunora notes", markdown: "" });
    const editor = pilot.app.share.createUser("Ari"), reader = pilot.app.share.createUser("Jo");
    for (const page of [shared, notes]) {
      pilot.app.share.setGrant(editor.id, page, "edit", OWNER);
      pilot.app.share.setGrant(reader.id, page, "view", OWNER);
    }
    const a = pilot.device("owner", TOKEN);
    const b = pilot.device("editor", pilot.app.share.issueUserToken(editor.id)!);
    const c = pilot.device("reader", pilot.app.share.issueUserToken(reader.id)!);
    for (const d of [a, b, c]) await d.sync();
    const line = a.store.children("b:" + shared)[0]!;
    expect(b.text(line)).toBe("Shared plan");

    await pilot.offline();
    // Erst verschiedene Seiten, dann dieselbe Zeile. Der Abstand hält die Zeitstempel auseinander.
    a.store.setText(shared, "Lunora launch in May");
    b.store.setText(notes, "Lunora interview notes");
    a.store.setText(line, "Shared plan with budget");
    await new Promise((resolve) => setTimeout(resolve, 5));
    b.store.setText(line, "Draft: Shared plan");
    await pilot.restart();

    const order = first === "owner" ? [a, b, c] : [b, a, c];
    for (let round = 0; round < 3; round++) for (const d of order) await d.sync();
    for (const d of order) {
      expect(d.text(shared)).toBe("Lunora launch in May");
      expect(d.text(notes)).toBe("Lunora interview notes");
      expect(d.text(line)).toBe("Draft: Shared plan with budget");
    }
    const settled = pilot.app.sync.seq;
    for (const d of order) await d.sync();
    expect(pilot.app.sync.seq).toBe(settled);
  } finally { await pilot.end(); }
});
