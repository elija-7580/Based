// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agentenläufe und Routinen, während der Server immer wieder mit SIGKILL stirbt: Mails treffen ein, Uhr-Routinen
// werden fällig, jeder Lauf hängt eine Zeile an eine freigegebene Seite. Danach gilt für jeden Anlass: genau ein Lauf, und
// höchstens eine Zeile. Ein fertiger Lauf hat genau eine Zeile; ein gescheiterter sagt es, statt zu verschwinden.
// Länger mit BASED_SOAK_KILLS=12.
import { afterEach, expect, it } from "vitest";
import type { MailAccount } from "@based/brain/mail";
import { fromMs, retryWaits, toMs } from "@based/brain";
import { createPage, plainText } from "@based/core";
import { chainDevice, chainDir, ChainServer, eventually, freePort, pause, startMailbox, startModel } from "./chain-stack.js";

const KILLS = Number(process.env.BASED_SOAK_KILLS ?? 2);
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });

it("jeder Anlass führt zu genau einem Lauf und höchstens einem Ergebnis, auch wenn der Server ständig abstürzt", async () => {
  const box = await startMailbox();
  closers.push(() => box.close());
  let pageID = "";
  // Der Anlass steht im Auftrag: die Mail am Betreff, die Uhr-Routine an ihrer Nummer.
  const topic = (text: string) => /Offer (m\d+)/.exec(text)?.[1] ?? /routine (t\d+)/.exec(text)?.[1] ?? "unknown";
  const model = await startModel(async (r) => {
    await pause(150 + Math.random() * 350);
    if (!r.done.includes("append_markdown")) return { tool: "append_markdown", input: { id: pageID, markdown: "Result " + topic(r.text) } };
    return { text: "Filed " + topic(r.text) };
  });
  closers.push(() => model.close());
  const { dir, remove } = chainDir();
  const env: Record<string, string> = {};
  const server = new ChainServer({ dir, port: await freePort(), model: model.url, env });
  closers.push(async () => { await server.stop(); remove(); });
  await server.start();
  const app = chainDevice(server);
  await app.sync();
  pageID = createPage(app.store, { title: "Results" });
  app.agents.saveMain((d) => { d.permissions.mode = "free"; d.writeScope = { pages: [pageID], databases: [] }; });
  await server.post<{ account: MailAccount }>("/mail/v1/accounts", box.account());
  await eventually(async () => (await server.get<{ accounts: MailAccount[] }>("/mail/v1/accounts")).accounts[0]?.state === "connected", "the mail account to connect");
  app.agents.createSchedule("File offers", "", "File the new mail as one line.", { trigger: { kind: "event", event: "mail.received", titleContains: "Offer" } });
  const expected = new Set<string>();
  for (let i = 1; i <= KILLS * 2; i++) {
    const s = app.agents.createSchedule(`Timer ${i}`, "daily 07:00", `Do routine t${i}: add one line.`, { timeZone: "Europe/Berlin" });
    app.store.transact("due soon", (tx) => tx.update(s.id, (b) => {
      const props = b.props as unknown as Record<string, Record<string, unknown>>;
      for (const v of Object.values(props)) if (v && typeof v === "object" && "nextAt" in v) v.nextAt = fromMs(Date.now() + i * 1500);
    }));
    expected.add("t" + i);
  }
  await app.sync();

  let mails = 0;
  for (let k = 0; k < KILLS; k++) {
    for (let i = 0; i < 2; i++) {
      const name = "m" + ++mails;
      const id = box.deliver({ from: "Bob <bob@example.test>", subject: `Offer ${name}`, text: "Please file this." });
      // Jede dritte meldet der Anbieter doppelt.
      if (mails % 3 === 0) box.deliver({ from: "Bob <bob@example.test>", subject: `Offer ${name}`, text: "Please file this.", id });
      expected.add(name);
      await pause(300 + Math.random() * 900);
    }
    await server.kill9();
    await pause(Math.random() * 500);
    await server.start();
  }

  const read = () => {
    const rows = app.store.children("b:" + pageID).map((id) => plainText(app.store.blocks.get(id)!.text)).filter((t) => t.startsWith("Result "));
    const runs = app.agents.runs().filter((r) => r.data.scheduleID);
    return { rows, runs };
  };
  // Trifft der Absturz denselben Lauf zweimal, wartet er nach Plan fünf Minuten (TEMPORARY_PAUSES). Der Termin gehört dem
  // Server, ein Gerät kann ihn nicht ändern (`taskDecisions` in sync.ts). Wartet nur noch so etwas, startet der Server
  // deshalb einmal geordnet neu, mit einer Uhr, die so weit vorgeht; anlaufen und enden muss der Lauf weiter von selbst.
  const skipPause = async () => {
    if (env.NODE_OPTIONS) return;
    const open = read().runs.filter((r) => !["done", "failed", "cancelled"].includes(r.data.status));
    if (!open.length || !open.every((r) => retryWaits(r.data, Date.now() + 5000))) return;
    const ahead = Math.ceil(Math.max(...open.map((r) => toMs(r.data.retryAt!))) - Date.now());
    const clock = `const D = Date; globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + ${ahead}])); } static now() { return D.now() + ${ahead}; } };`;
    await server.stop();
    env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(clock)}`;
    await server.start();
  };
  await eventually(async () => {
    await app.sync();
    await skipPause();
    const { runs } = read();
    const open = runs.filter((r) => !["done", "failed", "cancelled"].includes(r.data.status));
    if (runs.length < expected.size || open.length) throw new Error(`${runs.length}/${expected.size} runs, open: ${JSON.stringify(open.map((r) => [r.data.title, r.data.status, r.data.autoRetries, r.data.error]))} ${server.log.slice(-400)}`);
    return true;
  }, "every run to end", 240_000);
  await pause(1500);
  await app.sync();
  const { rows, runs } = read();
  if (rows.length === 0) throw new Error("no rows: " + JSON.stringify(model.requests.slice(-3).map((r) => [r.calls, r.results])).slice(0, 1500));
  expect(runs).toHaveLength(expected.size);
  expect(new Set(rows).size, rows.join(", ")).toBe(rows.length);
  const done = runs.filter((r) => r.data.status === "done"), failed = runs.filter((r) => r.data.status !== "done");
  for (const r of done) expect(rows).toContain("Result " + String(r.data.result).replace("Filed ", ""));
  expect(new Set(done.map((r) => r.data.result)).size).toBe(done.length);
  // Gescheitert wird nur, wer schon geschrieben hatte (sonst ginge es von selbst weiter), und immer mit Grund.
  for (const r of failed) expect(r.data.result ?? "", JSON.stringify(r.data).slice(0, 600)).toMatch(/interrupted/i);
  expect(rows.length).toBeGreaterThanOrEqual(done.length);
  if (process.env.BASED_SOAK_KILLS) process.stderr.write(`chain-crash-runs: ${KILLS} kills, ${runs.length} runs, ${done.length} done, ${failed.length} failed, ${rows.length} rows\n`);
}, 400_000);
