// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { databaseOfRow, pv, setValue } from "@based/core";
import { domain, WorkspaceTools } from "@based/brain";
import { doneValue, dueState } from "@based/brain/home";
import { mailSourceID, mailTaskSet } from "@based/brain/mail";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import type { RouteContext } from "../src/router.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { accountInput, ME, until } from "./mail-helpers.js";
import { TOKEN } from "./helpers.js";

it("requires the reviewed mail tasks even after completion and accepts an intentional follow-up", async () => {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.org", subject: "Private subject", text: "Confidential details." });
  const app = createApp({ token: TOKEN, log: silentLogger, scheduleEvery: false, compactEvery: false, mail: { transport } });
  try {
    await app.mail.addAccount(accountInput());
    const thread = await until(async () => (await app.mail.threads()).threads[0]);
    const store = app.sync.store;
    const source = mailSourceID(thread.accountId, thread.id);
    const route = app.router.routes.find(r => r.path === "/mail/v1/task" && r.method === "POST")!;
    const make = async (set?: string) => {
      const url = new URL("http://localhost/mail/v1/task");
      if (set !== undefined) url.searchParams.set("taskSet", set);
      const body = Buffer.from(JSON.stringify({ accountID: thread.accountId, threadID: thread.id, title: "Check quote" }));
      return route.handler({ url, body } as RouteContext);
    };
    const empty = mailTaskSet(source, []);
    expect((await make(mailTaskSet(mailSourceID("other", thread.id), [])))?.status).toBe(409);
    const before = [...store.blocks.keys()];
    for (const failure of ["RAISE(ABORT, 'link failed')", "RAISE(IGNORE)"]) {
      app.mail.store.db.exec(`CREATE TEMP TRIGGER fail_link BEFORE INSERT ON server_mail_links
        BEGIN SELECT ${failure}; END;`);
      expect((await make(empty))?.status).toBe(409);
      expect([...store.blocks.keys()]).toEqual(before);
      expect(domain.objectLinks(store)).toHaveLength(0);
      expect(app.mail.store.db.all("SELECT * FROM server_mail_links")).toHaveLength(0);
      app.mail.store.db.exec("DROP TRIGGER fail_link");
    }
    const [first, repeated] = await Promise.all([make(empty), make(empty)]);
    expect(first?.status).toBe(200);
    expect(repeated?.status).toBe(409);
    const rowID = (first?.json as { rowID: string }).rowID;
    const tools = new WorkspaceTools(store, { groups: ["team"] });
    const inOverview = () => {
      const { text, isError } = tools.callSync("overview", { home: true });
      expect(isError).toBe(false);
      expect(text).not.toMatch(/Private subject|Confidential details/);
      return text.split("row id: " + rowID).length - 1;
    };
    expect(inOverview()).toBe(1);
    store.setText(rowID, "Changed title");
    expect(inOverview()).toBe(1);
    const done = doneValue(databaseOfRow(store, rowID)!)!;
    setValue(store, rowID, done.propertyID, pv(done.kind, done.value));
    expect(dueState(store, rowID)?.done).toBe(true);
    expect((await make(empty))?.status).toBe(409);
    expect(inOverview()).toBe(0);
    expect(domain.objectLinks(store)).toHaveLength(1);
    const seen = mailTaskSet(source, [rowID]);
    expect((await make(seen))?.status).toBe(200);
    expect((await make(seen))?.status).toBe(409);
    expect(domain.objectLinks(store)).toHaveLength(2);
    expect(dueState(store, rowID)).toMatchObject({ title: "Changed title", done: true });
    expect((await make())?.status).toBe(200); // existing clients
    expect(box.sent).toHaveLength(0);
  } finally { await app.close(); }
});
