// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Befehl zum Abgleich (tools/notion-plan.ts): liest echte Workspace-Dateien, ohne sie oder ihren Ordner zu ändern.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, createPage, writeArchivePackage, type Block, type ReimportPlan, type WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "../src/drivers/node.js";
import { openWorkspace } from "../src/index.js";
import { runPlan } from "../tools/notion-plan.js";
import { readWorkspace } from "../tools/read-only.js";

const REF = 978_307_200_000, IMPORT = Date.parse("2026-01-10T10:05:00Z"), LATER = IMPORT + 86_400_000;
let dir: string, now: number;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "based-plan-test-")); now = IMPORT; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function build(name: string, fill: (s: WorkspaceStore) => void, keepOpen = false) {
  mkdirSync(join(dir, name));
  const path = join(dir, name, "based.sqlite"), db = openNodeDatabase(path);
  const { store } = openWorkspace(db, { node: name });
  store.now = () => (now - REF) / 1000;
  fill(store);
  if (!keepOpen) db.close();
  return { path, db, store };
}
function page(s: WorkspaceStore, title: string, lines: string[]): string {
  const id = createPage(s, { title });
  s.transact("fill", (tx) => lines.forEach((t, i) => tx.put({ kind: "block", data: { id: `${id}-${i}`, type: "text", parent: "b:" + id, sk: `a${i}`, text: t, createdAt: s.now(), updatedAt: s.now() } as Block })));
  return id;
}
const print = (folder: string) => readdirSync(folder).sort().map((f) => f + " " + createHash("sha256").update(readFileSync(join(folder, f))).digest("hex"));
const run = (o: string, n: string, out = join(dir, "out"), more: string[] = []) => {
  const lines: string[] = [];
  runPlan(["--old", o, "--new", n, "--from", "2026-01-10T11:00+01:00", "--to", "2026-01-10T11:15+01:00", "--out", out, ...more], (l) => lines.push(l));
  return { log: lines.join("\n"), plan: JSON.parse(readFileSync(join(out, "plan.json"), "utf8")) as ReimportPlan, md: readFileSync(join(out, "plan.md"), "utf8") };
};
const LINES = ["Pack the blue tent and four pegs", "Ask Mira about the ferry timetable"];

describe("notion-plan", () => {
  it("schreibt Plan und Zusammenfassung, beide Dateien und ihre Ordner bleiben Byte für Byte gleich", () => {
    let trip = "", own = "";
    const old = build("old", (s) => {
      trip = page(s, "Camping | trip <b>", LINES);
      page(s, "Unchanged", LINES.map((l) => l + " again"));
      createDatabase(s, { parent: "w", title: "Birds" });
      now = LATER;
      s.transact("edit", (tx) => tx.update(`${trip}-1`, (b) => { b.text = "Ask Mira about the night ferry"; }));
      own = page(s, "Only in Based", ["Mine"]);
      s.transact("delete", (tx) => tx.remove("block:" + `${own}-0` as never));
    });
    const fresh = build("new", (s) => { page(s, "Camping | trip <b>", LINES); page(s, "Unchanged", LINES.map((l) => l + " again")); });
    const before = [print(join(dir, "old")), print(join(dir, "new"))];
    const { plan, md, log } = run(old.path, fresh.path);
    expect([print(join(dir, "old")), print(join(dir, "new"))]).toEqual(before);
    expect(plan.entries.find((e) => e.id === trip)).toMatchObject({ action: "carryOver", items: [{ kind: "edited", old: "Ask Mira about the night ferry", fresh: LINES[1] }] });
    expect(plan.entries.find((e) => e.id === own)).toMatchObject({ action: "keep", change: "created" });
    expect(plan.entries.find((e) => e.title === "Unchanged")).toMatchObject({ action: "replaceable" });
    expect(plan.warnings).toContainEqual({ code: "deletionsAfterImport", count: 1 });
    expect(md).toContain("Es wurde nichts geändert");
    expect(md).toContain("**Camping \\| trip \\<b\\>**: Text geändert");
    expect(md).toContain("geändert: Ask Mira about the night ferry (neue Fassung: Ask Mira about the ferry timetable)");
    expect(log).toContain("plan.md");
    expect(() => run(old.path, fresh.path)).toThrow(/already exists/);
  });

  it("liest auch, was noch im -wal steht, ohne die offene Datei anzufassen", () => {
    const old = build("old", (s) => { page(s, "Still open", LINES); }, true);
    const before = readdirSync(join(dir, "old")).sort();
    expect(before).toContain("based.sqlite-wal");
    const files = ["based.sqlite", "based.sqlite-wal"].map((f) => readFileSync(join(dir, "old", f)));
    const got = [...readWorkspace(old.path).records].filter((r) => r.kind === "block" && r.data.text === "Still open");
    expect(got).toHaveLength(1);
    expect(readdirSync(join(dir, "old")).sort()).toEqual(before);
    expect(["based.sqlite", "based.sqlite-wal"].map((f) => readFileSync(join(dir, "old", f)))).toEqual(files);
    old.db.close();
  });

  it("nimmt ein Based-Archiv und meldet, dass es keine Löschungen kennt", () => {
    const old = build("old", (s) => { page(s, "Archived", LINES); }, true);
    const zip = join(dir, "old.based.zip");
    writeFileSync(zip, writeArchivePackage(old.store, () => undefined).zip);
    old.db.close();
    const { plan } = run(zip, build("new", (s) => { page(s, "Archived", LINES); }).path);
    expect(plan.entries.map((e) => e.action)).toEqual(["replaceable"]);
    expect(plan.warnings.map((w) => w.code)).toContain("deletionsUnknown");
  });

  it("unlesbare Zeilen stehen im Plan, statt still zu fehlen", () => {
    const old = build("old", (s) => { page(s, "Fine", LINES); }, true);
    old.db.run("INSERT INTO records(kind, id, data) VALUES('block', 'broken', '{nope')");
    old.db.close();
    const { plan } = run(old.path, build("new", () => {}).path);
    expect(plan.warnings).toContainEqual({ code: "unreadableOld", count: 1, detail: "block broken" });
  });

  it("lehnt unklare Zeiten, dieselbe Datei und einen Ordner im öffentlichen Repo ab", () => {
    const a = build("a", () => {}).path, b = build("b", () => {}).path, repo = fileURLToPath(new URL("..", import.meta.url));
    expect(() => run(a, b, join(repo, "plan-out"))).toThrow(/outside the repository/);
    expect(() => run(a, a)).toThrow(/same file/);
    expect(() => run(a, b, undefined, ["--from", "2026-01-10T11:00"])).toThrow(/time zone/);
    expect(() => run(join(dir, "none"), b)).toThrow(/does not exist/);
  });
});
