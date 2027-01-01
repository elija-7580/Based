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
