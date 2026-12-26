// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Import ohne Token (`describe`): keine Anfrage, derselbe Ordner samt Bericht und Bestand, Fortsetzen nur mit derselben
// Beschreibung, Ablehnen vor dem Anlegen; dazu die beiden Befehle zum Sammeln.
import type { NotionTransport } from "@based/core";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkDescribe, listDatabases } from "../src/offline.js";
import { runImport, type RunOptions } from "../src/run.js";
import { describedLab } from "./described-lab.js";

let root: string, home: string;
const fetched = vi.fn(() => { throw new Error("no network in this mode"); });
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "based-notion-describe-"))); home = join(root, "home"); mkdirSync(home); vi.stubGlobal("fetch", fetched); });
afterEach(() => { vi.unstubAllGlobals(); fetched.mockClear(); rmSync(root, { recursive: true, force: true }); });

const save = (name: string, data: Uint8Array | string) => { const p = join(root, name); writeFileSync(p, data); return p; };
const never: NotionTransport = { send: () => { fetched(); return Promise.reject(new Error("no network")); } };
const options = (lab = describedLab(), o: Partial<RunOptions> = {}): RunOptions => ({
  zips: [save("Export.zip", lab.zip)], describe: save("databases.jsonl", lab.text), out: join(root, "out"), transport: never, safety: { home, env: {} }, free: () => 100 * 1024 ** 3, ...o,
});
const read = (name: string) => readFileSync(join(root, "out", name), "utf8");

describe("Import mit Beschreibung", () => {
  it("ohne Token und ohne Netz; die Ausgabe nennt keine Titel, der Bericht jeden Fund", async () => {
    const lab = describedLab(), lines: string[] = [];
    const r = await runImport(options(lab, { log: (l) => lines.push(l) }));
    expect(r.status).toBe("done");
    expect(fetched).not.toHaveBeenCalled();
    expect(r.inventory).toMatchObject({
      pages: { total: 5, topLevel: 2, stillWaitingForContent: 0 }, databases: { total: 7, linkedBlocks: 3 }, rows: { total: 20 }, views: { byType: { board: 1, chart: 1 }, withFilter: 1, withSort: 1 },
      relations: { linksToMissingPages: 0, withoutTargetDatabase: 0 }, missingFiles: { notStored: [], onlyOnNotion: 0 }, deadLinks: { total: 0 }, unsupportedBlocks: { total: 0 },
    });
    const inventory = JSON.parse(read("inventory.json")) as { import: unknown };
    expect(inventory.import).toMatchObject({ source: "export and description", requests: 0, differences: {}, description: { rows: 20, undescribed: 1, notExported: 0, rowsWithoutFile: 1 } });
    const report = read("report.txt");
    for (const x of ["Requests: none", lab.ids.milestones, "Tasks / Compare suppliers", "Projects / Score (formula, kept as number)"]) expect(report).toContain(x);
    expect(report).not.toMatch(/through the API/);
    for (const t of lab.titles) expect(lines.join("\n")).not.toContain(t);
    expect(JSON.parse(read("notion-test-import.json"))).toMatchObject({ describe: { path: join(root, "databases.jsonl"), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });
  });

  it("angehalten und fortgesetzt ergibt dasselbe wie ein Lauf am Stück", async () => {
    const whole = await runImport(options(undefined, { out: join(root, "whole") }));
    const o = options(undefined, { zipBatch: 4 });
    expect((await runImport({ ...o, stopAfterBatches: 1 })).status).toBe("paused");
    const { describe: _, ...rest } = o;
    const second = await runImport({ ...rest, zips: [], resume: true });
    expect(second.status).toBe("done");
    expect({ ...second.inventory, createdAt: "" }).toEqual({ ...whole.inventory, createdAt: "" });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("lehnt ab, bevor etwas entsteht: kaputte oder fehlende Beschreibung", async () => {
    const lab = describedLab();
    await expect(runImport(options(lab, { describe: save("cut.jsonl", lab.text.slice(0, -40)) }))).rejects.toThrow(/1 problem\(s\):\n {2}Line \d+: not valid JSON/);
    await expect(runImport(options(lab, { describe: join(root, "none.jsonl") }))).rejects.toThrow(/not found/);
    const { describe: _, ...rest } = options(lab);
    await expect(runImport(rest)).rejects.toThrow(/No Notion token/);
    expect(existsSync(join(root, "out"))).toBe(false);
    expect((await runImport(options(lab, { check: true }))).status).toBe("checked");
    expect(existsSync(join(root, "out"))).toBe(false);
  });

  it("Fortsetzen: nur dieselbe Beschreibung, und nie mit und ohne Token im selben Ordner", async () => {
    const o = options(undefined, { zipBatch: 4 });
    await runImport({ ...o, stopAfterBatches: 1 });
    const before = read("import-state.json");
    await expect(runImport({ ...o, resume: true, describe: save("other.jsonl", describedLab().text + "\n") })).rejects.toThrow(/not the description file/);
    // Mit Token fortgesetzt bleibt es beim Weg des Ordners: das Token wird nicht benutzt.
    expect(read("import-state.json")).toBe(before);
    expect((await runImport({ ...o, resume: true, token: "ntn_geheim_123456" })).status).toBe("done");
    expect(fetched).not.toHaveBeenCalled();
    const marker = JSON.parse(read("notion-test-import.json")) as { describe?: unknown };
    delete marker.describe;
    writeFileSync(join(root, "out/notion-test-import.json"), JSON.stringify(marker));
    await expect(runImport({ ...o, resume: true })).rejects.toThrow(/started with a Notion token/);
  });
});

describe("Beschreibung sammeln", () => {
  it("--list-databases: Kennungen auf die Ausgabe, Zahlen daneben, keine Titel", async () => {
    const lab = describedLab(), out: string[] = [], notes: string[] = [];
    await listDatabases([save("Export.zip", lab.zip)], (l) => out.push(l), (l) => notes.push(l));
    expect(out).toEqual([...lab.lines.map((l) => l.id), lab.ids.milestones].sort());
    expect(notes.join()).toMatch(/^10 database containers/);
    for (const t of lab.titles) expect([...out, ...notes].join("\n")).not.toContain(t);
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith("based-notion-export-"))).toEqual([]);
  });

  it("--check-describe: gut, kaputt, unvollständig gegenüber dem Export, unbekannte Schlüssel", async () => {
    const lab = describedLab(), zip = save("Export.zip", lab.zip);
    const check = async (text: string, zips: string[] = []) => { const out: string[] = []; return { good: await checkDescribe(save("d.jsonl", text), zips, (l) => out.push(l)), out: out.join("\n") }; };
    expect(await check(lab.text)).toMatchObject({ good: true });
    const missing = await check(lab.text, [zip]);
    expect(missing).toMatchObject({ good: false, out: expect.stringContaining(lab.ids.milestones) });
    for (const t of lab.titles) expect(missing.out).not.toContain(t);
    expect(await check(lab.text + "{\"kind\":")).toMatchObject({ good: false, out: expect.stringContaining("not valid JSON") });
    expect((await check(lab.text.replace('"type":"chart"', '"type":"chart","newKey":1'))).out).toContain("view[chart].newKey");
    // Welche Spalten noch einzeln abzufragen sind: nur Kennung und Anzahl.
    const columns = (await check(lab.text)).out;
    expect(columns).toMatch(/columns that have no line of their own[^\n]*\n(?:.*\n)*? {2}[0-9a-f-]{36}: \d+ column\(s\), 1 of them formulas/);
    for (const t of lab.titles) expect(columns).not.toContain(t);
    // Ein Relationsziel ohne eigene Zeile: die Kennung sagt, was noch zu holen ist.
    const partial = lab.lines.filter((l) => l.title === "Lab Journal").map((l) => JSON.stringify(l)).join("\n");
    expect((await check(partial)).out).toMatch(/without a schema here \(1\)/);
  });
});
