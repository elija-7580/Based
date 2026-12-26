// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPage } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, vi } from "vitest";
import { errorPlace, lifecycle } from "../src/lifecycle.js";
import { createLogger, fileLog } from "../src/log.js";
import { logFolder } from "../src/main.js";
import { get, post, startApp } from "./helpers.js";

const logger = () => { const lines: Record<string, unknown>[] = []; return { lines, log: createLogger({ write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) }) }; };

it("beendet geordnet, einmal, und nach der Zeitgrenze trotzdem", async () => {
  const { lines, log } = logger();
  const exit = vi.fn(), close = vi.fn(() => Promise.resolve());
  const life = lifecycle({ log, close, exit, limitMs: 50 });
  life.stop("SIGTERM");
  life.stop("SIGTERM");
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  expect(close).toHaveBeenCalledTimes(1);
  expect(lines.filter((l) => l.message === "stopping")).toHaveLength(1);

  const hung = vi.fn();
  lifecycle({ log, close: () => new Promise(() => {}), exit: hung, limitMs: 20 }).stop("SIGTERM");
  await vi.waitFor(() => expect(hung).toHaveBeenCalledWith(1));
  expect(lines.at(-1)).toMatchObject({ level: "error", message: "stopping took too long, exiting now" });
});

it("ein vergessenes Promise beendet den Server nicht, ein Absturz geordnet mit Fehlercode, beides ohne Inhalte im Log", async () => {
  const { lines, log } = logger();
  const exit = vi.fn();
  const life = lifecycle({ log, close: () => Promise.resolve(), exit });
  life.rejected(new TypeError("Titel der Seite"));
  expect(exit).not.toHaveBeenCalled();
  life.crashed(new Error("Titel der Seite"));
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  expect(lines[0]).toMatchObject({ level: "error", message: "unhandled rejection", error: "TypeError", at: expect.stringContaining("lifecycle.test") });
  expect(JSON.stringify(lines)).not.toContain("Titel der Seite");
  expect(errorPlace("x")).toEqual({ error: "string" });
});

it("Protokolldatei: wächst weiter, wechselt bei der Grenze und stört bei vollem Speicher nicht", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "logs-")), "logs");
  const write = fileLog(dir, { maxBytes: 100, files: 3 });
  for (let i = 0; i < 12; i++) write(`${i}`.padEnd(39, "."));
  const read = (n: string) => readFileSync(join(dir, n), "utf8");
  expect(read("based.log")).toContain("11.");
  expect(read("based.log.2")).toContain("6.");
  expect(existsSync(join(dir, "based.log.3"))).toBe(false);
  fileLog(dir, { maxBytes: 100, files: 3 })("nach dem Neustart");
  expect(read("based.log")).toContain("nach dem Neustart");
  const blocked = join(mkdtempSync(join(tmpdir(), "logs-")), "file");
  writeFileSync(blocked, "");
  expect(() => fileLog(blocked)("x")).not.toThrow();
  expect(logFolder(undefined, { db: "/data/based.sqlite", local: false })).toBe("/data/logs");
  expect(logFolder(undefined, { db: "/data/based.sqlite", local: true })).toBeUndefined();
  expect(logFolder("off", { db: "/data/based.sqlite", local: false })).toBeUndefined();
});

it("volle Platte: Push meldet 507, der Zustand sagt es, danach nimmt der Server wieder an, ohne Neustart", async () => {
  const db = openNodeDatabase();
  const app = await startApp({ db });
  try {
    const page = createPage(app.sync.store, { title: "Vorlage" });
    const record = structuredClone(app.sync.store.record(`block:${page}`)!);
    record.data.id = "11111111-1111-4111-8111-111111111111";
    const real = db.run.bind(db);
    let full = true;
    db.run = (sql, params) => { if (full) throw new Error("database or disk is full"); real(sql, params); };
    for (let i = 0; i < 2; i++) expect(await post(app.url + "/sync/v2/push", { records: [record], deletions: [] })).toMatchObject({ status: 507, body: { error: expect.stringContaining("disk space") } });
    expect((await get(app.url + "/health")).body).toMatchObject({ ok: true, readOnly: true });
    full = false;
    expect((await post(app.url + "/sync/v2/push", { records: [record], deletions: [] })).status).toBe(200);
    expect(app.sync.store.blocks.has(record.data.id)).toBe(true);
    expect((await get(app.url + "/health")).body).not.toHaveProperty("readOnly");
  } finally { await app.close(); }
});

it("Protokolldatei: eine halbe Zeile bleibt für sich, und eine Lücke wird genannt", () => {
  const dir = mkdtempSync(join(tmpdir(), "logs-")), file = join(dir, "based.log"), failed: string[] = [];
  writeFileSync(file, '{"message":"abgebro');
  const write = fileLog(dir, { failed: (e) => failed.push(e) });
  write('{"message":"danach"}');
  const lines = () => readFileSync(file, "utf8").trimEnd().split("\n");
  expect(JSON.parse(lines()[1]!)).toEqual({ message: "danach" });
  const blocked = join(dir, "nope");
  writeFileSync(blocked, "");
  const other = fileLog(join(blocked, "logs"), { failed: (e) => failed.push(e) });
  other("a"); other("b");
  expect(failed).toHaveLength(1);
  rmSync(blocked);
  other('{"message":"wieder da"}');
  const again = readFileSync(join(blocked, "logs", "based.log"), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  expect(again).toMatchObject([{ message: "log file was not writable", lines: 2 }, { message: "wieder da" }]);
});

it("Protokoll: Felder ersetzen weder Meldung noch Stufe", () => {
  const lines: string[] = [];
  createLogger({ write: (l) => lines.push(l) }).warning("index not saved", { message: "disk", level: "x", category: "y", t: 1 });
  expect(JSON.parse(lines[0]!)).toMatchObject({ message: "index not saved", level: "warning", category: "server", detail: "disk", field_level: "x", field_category: "y", field_t: 1 });
});
