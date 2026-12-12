// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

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
  const { createApp } = await import("../src/app.js");
  const { FakeMailTransport } = await import("../src/mail/fake-transport.js");
  const { accountInput, ME, until } = await import("./mail-helpers.js");
  const { silentLogger } = await import("../src/log.js");
  const { answerToolRequest, createToolRequest, AgentStore } = await import("@based/brain");
  const db = openNodeDatabase(":memory:");
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  const app = createApp({ db, token: "test-only", compactEvery: false, scheduleEvery: false, log: silentLogger, mail: { transport } });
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
