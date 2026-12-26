// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Test-Import gegen die erfundene Notion-Welt des Kerns: Bestand, Anhalten und Fortsetzen, Riegel gegen Schreiben,
// Ablehnungen, Token.
import { loadArchive, writeZip, type NotionTransport } from "@based/core";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDS, smallWorld, type World } from "../../../packages/core/test/fixtures/hybrid-world.js";
import { runImport, RESERVE_BYTES, type RunOptions } from "../src/run.js";
import { RefusedError, checkOutput } from "../src/safety.js";
import { openStore, openTestWorkspace } from "../src/test-workspace.js";
import { TOKEN_ENV, readToken, redactor } from "../src/token.js";
import { viewArchive } from "../src/view-archive.js";
import { ReadOnlyViolation, apiBase, nodeTransport, patientTransport, readOnlyTransport } from "../src/transport.js";

const TOKEN = "ntn_geheim_123456";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
let root: string, home: string;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "based-notion-import-"))); home = join(root, "home"); mkdirSync(home); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function files(w: World): NotionTransport {
  const world = w.transport();
  return { send: (method, url, headers, body, signal) => (url.startsWith("https://files.example/")
    ? Promise.resolve(url.includes("gone") ? { status: 403, headers: {}, body: new Uint8Array(0) } : { status: 200, headers: {}, body: PNG })
    : world.send(method, url, headers, body, signal)) };
}
const save = (name: string, data: Uint8Array) => { const p = join(root, name); writeFileSync(p, data); return p; };
const options = (w: World, o: Partial<RunOptions> = {}): RunOptions => ({
  zips: [save("Export.zip", w.zip())], out: join(root, "out"), token: TOKEN, requestsPerSecond: 0, transport: files(w), safety: { home, env: {} }, free: () => 100 * 1024 ** 3, sleep: async () => {}, ...o,
});
const everything = (dir: string): string => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), "latin1")).join("\n");

describe("Test-Import", () => {
  it("schreibt Workspace, Dateien, Bericht und Bestand; das Token steht nirgends", async () => {
    const w = smallWorld();
    w.pages.get(IDS.SPEC)!.cover = { type: "file", file: { url: "https://files.example/cover.png?X-Amz-Signature=1" } };
    w.pages.get(IDS.NOTES)!.cover = { type: "file", file: { url: "https://files.example/gone.png?X-Amz-Signature=1" } };
    w.pages.get(IDS.HOME)!.icon = { type: "emoji", emoji: "🏠" };
    // Kommt über die API und enthält einen Block, den Notion nicht herausgibt.
    w.pages.get(IDS.DEEP)!.inZip = false;
    w.pages.get(IDS.DEEP)!.body = [{ t: "raw", id: "0000000c-0000-4000-8000-000000000001", type: "ai_block", body: {} }];
    const lines: string[] = [];
    const r = await runImport(options(w, { log: (l) => lines.push(l) }));
    expect(r.status).toBe("done");
    expect(r.inventory).toMatchObject({
      pages: { total: 6, topLevel: 2, stillWaitingForContent: 0 }, databases: { total: 2, inline: 2, linkedBlocks: 0 }, rows: { total: 4, withContent: 2 },
      views: { total: 3, byType: { table: 2, board: 1 }, withFilter: 1, withSort: 1 },
      relations: { properties: 1, links: 2, linksToMissingPages: 0, withoutTargetDatabase: 0 }, rollups: { properties: 0 }, formulas: { properties: 0 },
      icons: { total: 1, byKind: { emoji: 1 } }, covers: { total: 2, byKind: { asset: 1, url: 1 } }, assets: { referenced: 1, bytes: PNG.length },
      missingFiles: { total: 1, notStored: [], onlyOnNotion: 1 }, deadLinks: { total: 0 }, unsupportedBlocks: { total: 1, byKind: { "ai block": 1 } },
    });
    expect(r.inventory!.perDatabase.find((d) => d.title === "Tasks")).toMatchObject({ rows: 2, rowsWithContent: 1, views: { table: 1, board: 1 }, properties: { relation: 1, checkbox: 1, title: 1 } });
    const inventory = JSON.parse(readFileSync(join(r.dir, "inventory.json"), "utf8")) as { import: unknown };
    expect(inventory.import).toMatchObject({ phase: "done", notion: { pages: 6, rows: 4, databases: 2 }, content: { fromZip: 9, viaApi: 1 }, fileWarnings: 1 });
    expect(readFileSync(join(r.dir, "report.txt"), "utf8")).toContain("Based — Notion hybrid import report");
    expect(readdirSync(join(r.dir, "assets"))).toHaveLength(1);
    expect(everything(r.dir) + lines.join("\n")).not.toContain(TOKEN);
    expect(existsSync(join(r.dir, "lock"))).toBe(false);
  });

  it("angehalten und fortgesetzt ergibt dasselbe wie ein Lauf am Stück; die Struktur wird nicht noch einmal geholt", async () => {
    const whole = await runImport(options(smallWorld(), { out: join(root, "whole") }));
    const w = smallWorld();
    const o = options(w, { zipBatch: 3 });
    const first = await runImport({ ...o, stopAfterBatches: 1 });
    expect(first).toMatchObject({ status: "paused", report: { remaining: 7 } });
    const searches = w.get("search");
    // Ohne Angabe der ZIPs: der Ordner kennt sie.
    const second = await runImport({ ...o, zips: [], resume: true });
    expect(second.status).toBe("done");
    expect(w.get("search")).toBe(searches);
    expect({ ...second.inventory, createdAt: "" }).toEqual({ ...whole.inventory, createdAt: "" });
    // Noch einmal fortsetzen ändert nichts mehr.
    expect((await runImport({ ...o, zips: [], resume: true })).inventory!.blocks).toEqual(whole.inventory!.blocks);
  });

  it("Netz weg mitten in der Struktur: Fehler mit Bericht, danach fortsetzbar", async () => {
    const w = smallWorld();
    w.failAfter = 3;
    const o = options(w);
    await expect(runImport(o)).rejects.toThrow("network down");
    expect(readFileSync(join(root, "out/report.txt"), "utf8")).toContain("network down");
    w.failAfter = undefined;
    expect((await runImport({ ...o, resume: true })).status).toBe("done");
  });

  it("Teile im äußeren ZIP: gespeichert als Bereich gelesen, gepackt einmal entpackt", async () => {
    const w = smallWorld();
    const all = w.files().map((f) => ({ path: "Export/" + f.path, data: f.data }));
    const half = Math.ceil(all.length / 2);
    for (const compress of [false, true]) {
      const outer = writeZip([all.slice(0, half), all.slice(half)].map((part, i) => ({ path: `Export-abc-Part-${i + 1}.zip`, data: writeZip(part, w.exportedAt), compress })), w.exportedAt);
      const r = await runImport(options(w, { zips: [save(`outer-${compress}.zip`, outer)], out: join(root, `parts-${compress}`) }));
      expect(r.status).toBe("done");
      expect(r.report!.state.done.fromZip).toBe(10);
      expect(existsSync(join(r.dir, "parts"))).toBe(false);
    }
  });

  it("--check prüft Token, Export und Platz und legt nichts an", async () => {
    const w = smallWorld();
    const inner = files(w);
    const transport: NotionTransport = { send: (m, url, ...rest) => (url.endsWith("/users/me") ? Promise.resolve({ status: 200, headers: {}, body: new TextEncoder().encode("{}") }) : inner.send(m, url, ...rest)) };
    expect((await runImport(options(w, { check: true, transport }))).status).toBe("checked");
    expect(existsSync(join(root, "out"))).toBe(false);
  });
});

describe("Ablehnen, bevor etwas entsteht", () => {
  it("nicht leerer Ordner nur mit --resume, und dann nur ein eigener mit denselben Export-Dateien", async () => {
    const w = smallWorld();
    const out = join(root, "out");
    mkdirSync(out);
    writeFileSync(join(out, "notes.txt"), "mine");
    await expect(runImport(options(w))).rejects.toThrow(/not empty/);
    await expect(runImport(options(w, { resume: true }))).rejects.toThrow(/no test import/);
    expect(readdirSync(out)).toEqual(["notes.txt"]);
    rmSync(out, { recursive: true });
    await runImport(options(w));
    await expect(runImport(options(w))).rejects.toThrow(/not empty/);
    await expect(runImport(options(w, { resume: true, zips: [save("Other.zip", new Uint8Array(99))] }))).rejects.toThrow(/not the export files/);
  });

  it("echte Based-Orte, Links dorthin, Sync-Ordner, Git-Ordner und das Home selbst", () => {
    const refuse = (p: string, resume = false) => expect(() => checkOutput(p, resume, { home, env: { BASED_DB: join(root, "server/data.sqlite") } }), p).toThrow(RefusedError);
    for (const p of ["Library/WebKit/com.friedrich-ulrich.based.next/x", "Library/Application Support/com.friedrich-ulrich.based.next", "library/Mobile Documents/x", ".local/share/com.friedrich-ulrich.based.beta/x"]) refuse(join(home, p));
    refuse(home);
    refuse("/");
    refuse(join(root, "server/test"));
    mkdirSync(join(home, "Library/WebKit"), { recursive: true });
    symlinkSync(join(home, "Library/WebKit"), join(root, "harmless"));
    refuse(join(root, "harmless/new"));
    symlinkSync(join(root, "nowhere"), join(root, "broken"));
    refuse(join(root, "broken/new"));
    mkdirSync(join(root, "sync/devices/mac"), { recursive: true });
    writeFileSync(join(root, "sync/devices/mac/000000000001.jsonl"), "{}");
    refuse(join(root, "sync/new"));
    refuse(join(root, "sync/devices/mac/new"));
    mkdirSync(join(root, "data"));
    writeFileSync(join(root, "data/based.sqlite"), "");
    refuse(join(root, "data/new"));
    refuse(join(root, "data"), true);
    mkdirSync(join(root, "repo/.git"), { recursive: true });
    refuse(join(root, "repo/new"));
    expect(checkOutput(join(home, "Notion-Test"), false, { home, env: {} }).dir).toBe(join(home, "Notion-Test"));
  });

  it("zu wenig Platz, falscher Export, fehlende Datei: der Ordner entsteht nicht", async () => {
    const w = smallWorld();
    await expect(runImport(options(w, { free: () => RESERVE_BYTES }))).rejects.toThrow(/Not enough disk space/);
    await expect(runImport(options(w, { zips: [save("md.zip", writeZip([{ path: "Home.md", data: PNG }]))] }))).rejects.toThrow(/HTML export/);
    await expect(runImport(options(w, { zips: [join(root, "none.zip")] }))).rejects.toThrow(/not found/);
    expect(existsSync(join(root, "out"))).toBe(false);
  });

  it("zwei Läufe im selben Ordner; ein Schloss ohne lebenden Prozess zählt nicht", () => {
    const ws = openTestWorkspace(join(root, "out"), [], { home, env: {} });
    expect(() => openTestWorkspace(join(root, "out"), undefined, { home, env: {} })).toThrow(/Another run/);
    writeFileSync(join(ws.dir, "lock"), "999999999");
    const again = openTestWorkspace(join(root, "out"), undefined, { home, env: {} });
    openStore(again).close();
    again.release();
  });
});

describe("Riegel: in Notion wird nur gelesen", () => {
  const API = "https://api.notion.com/v1";
  const setup = () => {
    const sent: string[] = [];
    const t = readOnlyTransport({ send: async (m, url) => { sent.push(`${m} ${url}`); return { status: 200, headers: {}, body: new TextEncoder().encode(JSON.stringify({ id: "q1" })) }; } });
    return { sent, t, send: (m: string, url: string, body?: string, headers: Record<string, string> = {}) => t.send(m, url, headers, body) };
  };

  it("lässt die Anfragen des Imports durch", async () => {
    const { send, sent } = setup();
    await send("GET", `${API}/blocks/a1/children?page_size=100`);
    await send("POST", `${API}/search`, "{}");
    await send("POST", `${API}/data_sources/a1/query`, "{}");
    await send("POST", `${API}/views/v1/queries`, "{}");
    await send("DELETE", `${API}/views/v1/queries/q1`);
    await send("GET", "https://files.example/a.png");
    expect(sent).toHaveLength(6);
  });

  it("lehnt alles andere ab, ohne es zu senden", async () => {
    const { t, send, sent } = setup();
    const bad: [string, string, (string | undefined)?, Record<string, string>?][] = [
      ["PATCH", `${API}/pages/a1`, "{}"], ["POST", `${API}/pages`, "{}"], ["PATCH", `${API}/blocks/a1/children`, "{}"], ["DELETE", `${API}/blocks/a1`],
      ["POST", `${API}/comments`, "{}"], ["POST", `${API}/databases`, "{}"], ["PATCH", `${API}/data_sources/a1`, "{}"], ["POST", `${API}/views`, "{}"], ["DELETE", `${API}/views/v1`],
      ["PUT", `${API}/search`, "{}"], ["POST", `${API}/search/../pages`, "{}"], ["POST", `${API}/data_sources/a%2Fb/query`, "{}"], ["get", `${API}/users`],
      // Eine Ansichtsabfrage, die nicht dieser Lauf angelegt hat.
      ["DELETE", `${API}/views/v1/queries/other`],
      ["POST", "https://files.example/a.png", "{}"], ["GET", "http://files.example/a.png"], ["GET", "https://files.example/a.png", undefined, { Authorization: "Bearer x" }], ["GET", "https://api.notion.com/v2/pages"],
    ];
    for (const [m, url, body, headers] of bad) await expect(send(m, url, body, headers), `${m} ${url}`).rejects.toBeInstanceOf(ReadOnlyViolation);
    expect(sent).toEqual([]);
    expect(t.violations).toHaveLength(bad.length);
  });

  it("der ganze Import kommt mit den erlaubten Anfragen aus", async () => {
    const w = smallWorld();
    const seen = new Set<string>();
    const inner = files(w);
    await runImport(options(w, { transport: { send: (m, url, ...rest) => { seen.add(`${m} ${new URL(url).pathname.replaceAll(/q?[0-9a-f]{8}-[0-9a-f-]{27}/g, "*")}`); return inner.send(m, url, ...rest); } } }));
    expect([...seen].filter((x) => !x.startsWith("GET ")).sort()).toEqual(["DELETE /v1/views/*/queries/*", "POST /v1/data_sources/*/query", "POST /v1/search", "POST /v1/views/*/queries"]);
  });

  it("Testadresse nur auf diesem Rechner; Weiterleitungen der API werden nicht verfolgt", async () => {
    expect(apiBase(undefined)).toBe(API);
    expect(apiBase("http://127.0.0.1:9/v1/")).toBe("http://127.0.0.1:9/v1");
    for (const x of ["https://evil.example/v1", "http://notion.test/v1", "https://127.0.0.1/v1"]) expect(() => apiBase(x)).toThrow();
    const f = vi.fn(async (..._a: Parameters<typeof fetch>) => new Response("{}", { headers: { "content-length": "2" } }));
    await nodeTransport(API, 1, f).send("GET", `${API}/users`, {}, undefined);
    expect(f.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
    expect((await nodeTransport(API, 1, f).send("GET", "https://files.example/big", {}, undefined)).status).toBe(413);
  });

  it("Aussetzer: Netzfehler und 5xx werden wiederholt, eine tote Datei gilt als fehlend, Abbrechen wirkt sofort", async () => {
    const waits: number[] = [];
    const flaky = (fails: number, status?: number) => { let n = 0; return patientTransport({ send: async () => { if (n++ < fails) { if (status) return { status, headers: {}, body: PNG }; throw new TypeError("fetch failed"); } return { status: 200, headers: {}, body: PNG }; } }, API, { sleep: async (ms) => { waits.push(ms); } }); };
    expect((await flaky(3).send("GET", `${API}/users`, {}, undefined)).status).toBe(200);
    expect(waits).toEqual([2000, 5000, 10000]);
    expect((await flaky(2, 503).send("GET", `${API}/users`, {}, undefined)).status).toBe(200);
    await expect(flaky(99).send("GET", `${API}/users`, {}, undefined)).rejects.toThrow("fetch failed");
    expect((await flaky(99).send("GET", "https://files.example/a", {}, undefined)).status).toBe(424);
    const abort = new AbortController();
    const waiting = patientTransport({ send: async () => { throw new TypeError("fetch failed"); } }, API).send("GET", `${API}/users`, {}, undefined, abort.signal);
    setTimeout(() => abort.abort(), 10);
    await expect(waiting).rejects.toThrow(/abort/);
  });
});

describe("Token", () => {
  it("aus dem Schlüsselbund, im Test aus der Umgebung (und dort danach weg), Fehler ohne Inhalt", () => {
    const env: Record<string, string | undefined> = { [TOKEN_ENV]: ` ${TOKEN}\n` };
    expect(readToken(env)).toBe(TOKEN);
    expect(env).toEqual({});
    const run = vi.fn(() => TOKEN + "\n");
    expect(readToken({}, run as never)).toBe(TOKEN);
    expect(run).toHaveBeenCalledWith("/usr/bin/security", ["find-generic-password", "-a", "notion", "-s", "based-notion-import", "-w"], expect.anything());
    expect(() => readToken({}, (() => { throw new Error("secret detail"); }) as never)).toThrow(/^No Notion token in the keychain/);
    expect(redactor(TOKEN)(`x ${TOKEN} y`)).toBe("x [token] y");
  });
});

describe("Kopie zum Ansehen", () => {
  it("Dateien nur der genannten Seiten; zu großer Workspace: Struktur ganz, Inhalt nur der genannten Seiten", async () => {
    const w = smallWorld();
    for (const id of [IDS.SPEC, IDS.OTHER]) w.pages.get(id)!.cover = { type: "file", file: { url: `https://files.example/${id}.png` } };
    let n = 0;
    const inner = files(w);
    const transport: NotionTransport = { send: async (m, url, ...rest) => { const r = await inner.send(m, url, ...rest); return url.startsWith("https://files.example/") ? { ...r, body: new Uint8Array([...PNG, ++n]) } : r; } };
    const r = await runImport(options(w, { transport }));
    const ws = openTestWorkspace(r.dir, undefined, { home, env: {} });
    const { store, close } = openStore(ws);
    try {
      expect(viewArchive(store, [IDS.SPEC], ws.paths.assets)).toMatchObject({ assets: 1, missing: 0, partial: false });
      expect(viewArchive(store, [], ws.paths.assets, { allAssets: true })).toMatchObject({ assets: 2 });
      const small = viewArchive(store, [IDS.SPEC], ws.paths.assets, { recordBytes: 100 });
      expect(small.partial).toBe(true);
      const blocks = loadArchive(small.zip).read.records.flatMap((x) => (x.kind === "block" ? [x.data] : []));
      const texts = blocks.map((b) => b.text);
      expect(texts).toContain("Spec body");
      expect(texts).not.toContain("Notes body");
      expect(blocks.filter((b) => b.type === "page")).toHaveLength(10);
      expect(viewArchive(store, [IDS.SPEC], ws.paths.assets).print).toBe(viewArchive(store, [IDS.SPEC], ws.paths.assets).print);
    } finally { close(); ws.release(); }
  });
});
