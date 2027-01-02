// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EMPTY } from "@based/brain";
import { createApp } from "../src/app.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { accountInput, ME, until } from "./mail-helpers.js";
import { silentLogger } from "../src/log.js";
import { answerToolRequest, createToolRequest, AgentStore } from "@based/brain";
import { expect, it } from "vitest";
import { openNodeDatabase } from "@based/sync/node";
import { OwnerDevices } from "../src/devices.js";
import { EffectLedger } from "../src/effect-ledger.js";

it("binds a one-time effect to the exact payload and a still-authorized device", () => {
  const db = openNodeDatabase(":memory:");
  try {
    let now = 123456;
    const devices = new OwnerDevices(db);
    const { device } = devices.add("App", "mcp");
    const ledger = new EffectLedger(db, () => now);
    const args = { text: "private-body", to: "a@example.test" };
    for (const id of ["ok", "revoked", "stale"]) ledger.record(id, id === "stale" ? undefined : device.id, "mail_send", args);
    expect(ledger.claim("missing", "mail_send", args)).toBe(false);
    expect(ledger.claim("ok", "calendar_invite", args)).toBe(false);
    expect(ledger.claim("ok", "mail_send", { ...args, to: "other@example.test" })).toBe(false);
    expect(ledger.claim("ok", "mail_send", { to: args.to, text: args.text })).toBe(true);
    const reopened = new EffectLedger(db, () => now);
    expect(reopened.claim("ok", "mail_send", args)).toBe(false);
    reopened.finish("ok", "done");
    expect(ledger.claim("ok", "mail_send", args)).toBe(false);
    devices.remove(device.id);
    expect(ledger.claim("revoked", "mail_send", args)).toBe(false);
    now += 86400001;
    expect(ledger.claim("stale", "mail_send", args)).toBe(false);
    expect(JSON.stringify(db.all("SELECT * FROM server_effects"))).not.toMatch(/private-body|example.test/);
  } finally { db.close(); }
});

it("executes only registered and approved requests and keeps separate app requests separate", async () => {
  const db = openNodeDatabase(":memory:");
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  const app = createApp({ db, token: "test-only", compactEvery: false, scheduleEvery: false, log: silentLogger, mail: { transport }, otherServerMs: 0 });
  try {
    await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");
    const ledger = new EffectLedger(db);
    const store = app.sync.store;
    const input = { to: "a@example.test", subject: "Example", text: "Test" };
    const register = (name: string, registered: boolean) => {
      let run = "";
      createToolRequest(store, {
        name: "mail_send", title: "Test", input, actor: { kind: "agent", name },
        onCreated: (id) => {
          run = id;
          if (registered) ledger.record(id, undefined, "mail_send", input);
        },
      });
      return run;
    };
    const allowed = register("one", true);
    const missing = register("two", false);
    expect(allowed).not.toEqual(missing);
    expect(box.sent).toHaveLength(0);
    answerToolRequest(store, allowed, true);
    answerToolRequest(store, missing, true);
    const runs = new AgentStore(store);
    await until(() => runs.runs().find((r) => r.id === missing)?.data.status === "failed");
    await until(() => runs.runs().find((r) => r.id === allowed)?.data.status === "done");
    expect(box.sent).toHaveLength(1);
  } finally { await app.close(); }
});

it("the first answer counts: after a decline, a later approval finds nothing to run", async () => {
  const db = openNodeDatabase(":memory:");
  const app = createApp({ db, token: "test-only", compactEvery: false, scheduleEvery: false, log: silentLogger });
  try {
    const store = app.sync.store, agents = new AgentStore(store), ledger = new EffectLedger(db);
    const state = (id: string) => db.all("SELECT state FROM server_effects WHERE id=?", [id])[0]?.state;
    // Rückfrage eines Werkzeugs
    let asked = "";
    createToolRequest(store, { name: "mail_send", title: "Test", input: { to: "a@example.test" }, actor: { kind: "agent", name: "one" }, onCreated: (id) => { asked = id; ledger.record(id, undefined, "mail_send", { to: "a@example.test" }); } });
    const approval = agents.run(asked)!.data.approval!;
    answerToolRequest(store, asked, false);
    expect(() => answerToolRequest(store, asked, true)).toThrow("already answered");
    await until(() => state(asked) === "cancelled");
    // Auch ein verspäteter Stand von einem anderen Gerät ändert daran nichts.
    agents.updateRun(asked, { status: "queued", resume: { ...approval, ok: true } });
    await until(() => agents.run(asked)?.data.status === "failed");
    expect(state(asked)).toBe("cancelled");
    // Rückfrage eines Laufs
    const question = { callID: "c", name: "mail_send", arguments: {}, server: "run:one" };
    ledger.record("run:one", undefined, "mail_send", {});
    const run = agents.createRun({ kind: "subagent", status: "needsYou", agentID: "main", title: "Run", approval: question } as unknown as Parameters<AgentStore["createRun"]>[0]);
    expect(agents.updateRun(run.id, { expectedApproval: question, status: "failed", approval: null, resume: null })).toBeDefined();
    expect(agents.updateRun(run.id, { expectedApproval: question, status: "queued", approval: null, resume: { ...question, ok: true } })).toBeUndefined();
    await until(() => state("run:one") === "cancelled");
    expect(ledger.claim("run:one", "mail_send", {})).toBe(false);
  } finally { await app.close(); }
});

it("leaves an approval alone that another server of the same workspace asked for", async () => {
  const servers = [1, 2].map(() => {
    const db = openNodeDatabase(":memory:"), transport = new FakeMailTransport(), box = transport.mailbox(ME);
    return { db, box, app: createApp({ db, token: "test-only", compactEvery: false, scheduleEvery: false, log: silentLogger, mail: { transport }, otherServerMs: 400 }) };
  });
  try {
    const [asking, other] = servers.map((s) => ({ ...s, store: s.app.sync.store, runs: new AgentStore(s.app.sync.store) })) as [never, never] as { app: ReturnType<typeof createApp>; db: ReturnType<typeof openNodeDatabase>; box: { sent: unknown[] }; store: ReturnType<typeof createApp>["sync"]["store"]; runs: AgentStore }[];
    await asking!.app.mail.addAccount(accountInput());
    await until(async () => (await asking!.app.mail.accounts())[0]?.state === "connected");
    const input = { to: "a@example.test", subject: "Example", text: "Test" };
    let id = "";
    createToolRequest(asking!.store, { name: "mail_send", title: "Test", input, actor: { kind: "agent", name: "one" }, onCreated: (run) => { id = run; new EffectLedger(asking!.db).record(run, undefined, "mail_send", input); } });
    // Ein Gerät trägt die Anfrage und die Zustimmung zu beiden Servern; der andere sieht sie zuerst.
    other!.runs.createRun(structuredClone({ ...asking!.runs.run(id)!.data, instructions: EMPTY, system: EMPTY }), id);
    answerToolRequest(other!.store, id, true);
    await new Promise((r) => setTimeout(r, 150));
    expect(other!.runs.run(id)!.data.status).toBe("queued");
    answerToolRequest(asking!.store, id, true);
    await until(() => asking!.runs.run(id)?.data.status === "done");
    expect(asking!.box.sent).toHaveLength(1);
    // Kommt kein Ergebnis, endet das Warten.
    await until(() => other!.runs.run(id)?.data.status === "failed");
    expect(other!.box.sent).toHaveLength(0);
  } finally { for (const s of servers) await s.app.close(); }
});
