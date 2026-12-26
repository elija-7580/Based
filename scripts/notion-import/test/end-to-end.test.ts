// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die echten Befehle als Prozesse gegen ein falsches Notion auf diesem Rechner. Das Ansehen im Browser baut die Web-App
// und braucht Chromium; es läuft nur mit BASED_NOTION_VIEW=1 (Bilder danach im Ordner BASED_NOTION_VIEW_OUT).
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { IDS } from "../../../packages/core/test/fixtures/hybrid-world.js";
import { describedLab } from "./described-lab.js";
import { TOKEN, richWorld, startFakeNotion } from "./fake-notion.js";

const BIN = fileURLToPath(new URL("../bin/", import.meta.url));
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "based-notion-e2e-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(command: string, args: string[], env: Record<string, string> = {}, during?: (stdout: string, child: ReturnType<typeof spawn>) => void): Promise<{ code: number | null; output: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(BIN, command + ".mjs"), ...args], { env: { ...process.env, NODE_COMPILE_CACHE: "", ...env } });
    let output = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d: Buffer) => { output += d.toString(); during?.(output, child); });
    child.on("close", (code) => done({ code, output }));
  });
}

it("import.mjs: prüfen, anhalten mit ⌃C, fortsetzen; die Ausgabe nennt weder Token noch Seitentitel", async () => {
  const fake = await startFakeNotion(richWorld);
  try {
    const zip = join(root, "Export.zip"), out = join(root, "test-import");
    writeFileSync(zip, fake.world.zip());
    const env = { BASED_NOTION_TEST_API: fake.api, BASED_NOTION_TEST_TOKEN: TOKEN, HOME: root };
    expect(await run("import", ["--out", out, zip, "--check"], env)).toMatchObject({ code: 0, output: expect.stringContaining("Ready.") });
    const wrong = await run("import", ["--out", out, zip, "--check"], { ...env, BASED_NOTION_TEST_TOKEN: "ntn_wrong_token" });
    expect(wrong).toMatchObject({ code: 1, output: expect.stringContaining("rejected the integration token") });
    let stopped = false;
    const first = await run("import", ["--out", out, zip], env, (text, child) => { if (!stopped && text.includes("Structure: ")) { stopped = true; child.kill("SIGINT"); } });
    expect(first).toMatchObject({ code: 3, output: expect.stringContaining("--resume") });
    const second = await run("import", ["--out", out, "--resume"], env);
    expect(second.output).toContain("Done: 6 pages, 2 databases, 4 rows, 0 pages still waiting");
    expect(second.code).toBe(0);
    const inventory = JSON.parse(readFileSync(join(out, "inventory.json"), "utf8")) as Record<string, unknown>;
    expect(inventory).toMatchObject({ rollups: { properties: 1, broken: 0 }, formulas: { properties: 1 }, relations: { properties: 2 }, unsupportedBlocks: { total: 1 }, assets: { referenced: 2 }, missingFiles: { notStored: [], onlyOnNotion: 1 } });
    for (const text of [first.output, second.output]) for (const secret of [TOKEN, "Notes", "Write docs"]) expect(text).not.toContain(secret);
    expect(fake.requests.filter((r) => r.method !== "GET" && !/\/(search|query|queries)(\/|$)/.test(r.path))).toEqual([]);
    expect(statSync(out).mode & 0o077).toBe(0);
  } finally { fake.close(); }
}, 120_000);

it("import.mjs ohne Token: Datenbanken auflisten, Beschreibung prüfen, importieren", async () => {
  const lab = describedLab();
  const zip = join(root, "Export.zip"), text = join(root, "databases.jsonl"), out = join(root, "test-import");
  writeFileSync(zip, lab.zip);
  writeFileSync(text, lab.text);
  // Eine Adresse, die nicht antwortet: jede Anfrage fiele auf.
  const env = { BASED_NOTION_TEST_API: "http://127.0.0.1:9/v1", BASED_NOTION_TEST_TOKEN: "", HOME: root };
  const list = await run("import", ["--list-databases", zip], env);
  expect(list).toMatchObject({ code: 0, output: expect.stringContaining(lab.ids.milestones) });
  expect((await run("import", ["--check-describe", text], env)).code).toBe(0);
  expect((await run("import", ["--check-describe", text, zip], env)).code).toBe(1);
  expect((await run("import", ["--out", out, "--describe", text, zip, "--check"], env))).toMatchObject({ code: 0, output: expect.stringContaining("Ready.") });
  const done = await run("import", ["--out", out, "--describe", text, zip], env);
  expect(done).toMatchObject({ code: 0, output: expect.stringContaining("Done: 5 pages, 7 databases, 20 rows, 0 pages still waiting") });
  expect((await run("import", ["--out", out, "--resume"], env)).code).toBe(0);
  for (const t of lab.titles) expect(list.output + done.output).not.toContain(t);
}, 120_000);

it.runIf(process.env.BASED_NOTION_VIEW === "1")("view.mjs: der Import ohne Token im Browser", async () => {
  const lab = describedLab();
  const zip = join(root, "Export.zip"), text = join(root, "databases.jsonl"), out = join(root, "test-import");
  writeFileSync(zip, lab.zip);
  writeFileSync(text, lab.text);
  expect((await run("import", ["--out", out, "--describe", text, zip], { HOME: root, BASED_NOTION_TEST_TOKEN: "" })).code).toBe(0);
  const { hq, notes, projects, tasks, alpha, emptyRow } = lab.ids;
  const r = await run("view", ["--out", out, hq, notes, projects, tasks, alpha, emptyRow, ...(process.env.BASED_WEB_DIST ? ["--web-dist", process.env.BASED_WEB_DIST] : [])]);
  if (process.env.BASED_NOTION_VIEW_OUT) cpSync(out, process.env.BASED_NOTION_VIEW_OUT + "-describe", { recursive: true });
  expect(r).toMatchObject({ code: 0, output: expect.stringContaining("Screenshot 6 of 6.") });
}, 300_000);

it.runIf(process.env.BASED_NOTION_VIEW === "1")("view.mjs: Bildschirmfotos aus dem getrennten Profil", async () => {
  const fake = await startFakeNotion(richWorld);
  const zip = join(root, "Export.zip"), out = join(root, "test-import");
  try {
    writeFileSync(zip, fake.world.zip());
    expect((await run("import", ["--out", out, zip], { BASED_NOTION_TEST_API: fake.api, BASED_NOTION_TEST_TOKEN: TOKEN, HOME: root })).code).toBe(0);
  } finally { fake.close(); }
  const before = readFileSync(join(out, "inventory.json"), "utf8");
  const r = await run("view", ["--out", out, IDS.HOME, IDS.SPEC.replaceAll("-", ""), IDS.NOTES, IDS.OTHER, IDS.TASKS, IDS.T1, ...(process.env.BASED_WEB_DIST ? ["--web-dist", process.env.BASED_WEB_DIST] : [])]);
  if (process.env.BASED_NOTION_VIEW_OUT) cpSync(out, process.env.BASED_NOTION_VIEW_OUT, { recursive: true });
  expect(r).toMatchObject({ code: 0, output: expect.stringContaining("Screenshot 6 of 6.") });
  const shots = JSON.parse(readFileSync(join(out, "screens/index.json"), "utf8")) as { page: string; height: number; cut: boolean }[];
  expect(shots.find((s) => s.page === IDS.SPEC)!.height).toBeGreaterThan(1500);
  expect(shots.every((s) => !s.cut)).toBe(true);
  expect(readFileSync(join(out, "inventory.json"), "utf8")).toBe(before);
}, 300_000);
