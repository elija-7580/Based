// BSD-274: Backups des Server-Stores – Ordner auf der Platte (atomar), „Jetzt sichern“, Vorschau, Wiederherstellen
// nach „Seite gelöscht und Papierkorb geleert“, vorher automatisch ein Stand (rückgängig machbar), Sichern beim Beenden.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ARCHIVE_VERSION, createPage, emptyTrash, encodeArchive, keyOf, readArchive, snapshotName, trashPages, WorkspaceStore, type WireRecord } from "@based/core";
import { AssetStore } from "../src/assets.js";
import { Backups } from "../src/backups.js";
import { silentLogger } from "../src/log.js";
import { parseOptions } from "../src/main.js";
import { startApp, TOKEN } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });
const call = async (url: string, method = "GET") => {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${TOKEN}` } });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

describe("Backups (BSD-274)", () => {
  it("Jetzt sichern, Seite weg, Vorschau, Wiederherstellen; vorher ein Stand; beim Beenden gesichert", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
    const app = await startApp({ backupDir: dir, backupEvery: 3_600_000 });
    const store = app.sync.store;
    const id = createPage(store, { title: "Precious" });
    const made = await call(`${app.url}/backups`, "POST");
    expect(made.status).toBe(201);
    const name = (made.body.snapshot as { name: string }).name;
    expect(readdirSync(join(dir, "snapshots"))).toContain(name);
    expect(readdirSync(join(dir, "snapshots")).some((f) => f.endsWith(".tmp"))).toBe(false);
    trashPages(store, [id]);
    emptyTrash(store);
    expect(store.blocks.has(id)).toBe(false);
    expect((await call(`${app.url}/backups/${name}/preview`)).body.pages).toEqual({ added: 1, changed: 0, removed: 0 });
    expect((await call(`${app.url}/backups/..%2Fx/preview`)).status).toBe(400);
    // eine Sekunde später, damit der Stand vor dem Wiederherstellen einen eigenen Namen hat
    await new Promise((r) => setTimeout(r, 1100));
    const restored = await call(`${app.url}/backups/${name}/restore`, "POST");
    expect(restored.status).toBe(200);
    expect(restored.body.before).toMatch(/\.based\.jsonl$/);
    expect(store.blocks.get(id)?.text).toBe("Precious");
    const list = (await call(`${app.url}/backups`)).body as { snapshots: { name: string }[]; last: { name: string } };
    expect(list.snapshots.length).toBeGreaterThanOrEqual(2);
    // Beenden sichert die Änderung (Wiederherstellen) noch einmal
    await new Promise((r) => setTimeout(r, 1100));
    createPage(store, { title: "After" });
    const before = readdirSync(join(dir, "snapshots")).length;
    await app.close();
    apps.length = 0;
    expect(readdirSync(join(dir, "snapshots")).length).toBe(before + 1);
  });

  it("Die erste Sicherung kommt kurz nach dem Start, nicht mit ihm; wer vorher beendet, verliert keine", async () => {
    const count = (dir: string) => (existsSync(join(dir, "snapshots")) ? readdirSync(join(dir, "snapshots")).length : 0);
    const later = mkdtempSync(join(tmpdir(), "based-backups-"));
    const app = await startApp({ backupDir: later, backupEvery: 3_600_000, backupDelay: 300 });
    apps.push(app);
    createPage(app.sync.store, { title: "First" });
    expect((await call(`${app.url}/backups`)).body.snapshots).toEqual([]);
    await expect.poll(() => count(later), { timeout: 5_000 }).toBe(1);

    const early = mkdtempSync(join(tmpdir(), "based-backups-"));
    const short = await startApp({ backupDir: early, backupEvery: 3_600_000 });
    createPage(short.sync.store, { title: "Short visit" });
    expect(count(early)).toBe(0);
    await short.close();
    expect(count(early)).toBe(1);
  });

  it("Mit Ordner-Sync steht der erste Stand vor dem Einmischen fest: sofort sichern", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
    const app = await startApp({ backupDir: dir, backupEvery: 3_600_000, folderSync: { dir: mkdtempSync(join(tmpdir(), "based-folder-")), device: "mac-a" } });
    apps.push(app);
    await expect.poll(() => existsSync(join(dir, "snapshots")) && readdirSync(join(dir, "snapshots")).length, { timeout: 5_000 }).toBe(1);
  });

  it("Option --backups / BASED_BACKUP_DIR; ohne: keine Routen", async () => {
    expect(parseOptions(["--token", "x".repeat(20), "--backups", "/tmp/b"], {}).backupDir).toBe("/tmp/b");
    expect(parseOptions(["--token", "x".repeat(20)], { BASED_BACKUP_DIR: "/tmp/c" }).backupDir).toBe("/tmp/c");
    const app = await startApp();
    apps.push(app);
    expect((await call(`${app.url}/backups`)).status).toBe(404);
  });

  it("BSD-449: gewählter Ordner – Backup landet dort; fehlt er (Laufwerk ab), sichtbarer Fehler und KEIN stiller Ersatzordner", async () => {
    const drive = mkdtempSync(join(tmpdir(), "based-drive-"));
    const chosen = join(drive, "My Backups");
    mkdirSync(chosen);
    const app = await startApp({ backupDir: chosen, backupCreate: false, backupEvery: 3_600_000 });
    apps.push(app);
    createPage(app.sync.store, { title: "On the drive" });
    const made = await call(`${app.url}/backups`, "POST");
    expect(made.status).toBe(201);
    expect(readdirSync(join(chosen, "snapshots"))).toContain((made.body.snapshot as { name: string }).name);
    expect((await call(`${app.url}/backups`)).body).toMatchObject({ dir: chosen, reachable: true });
    // Laufwerk abgezogen: Ordner weg
    rmSync(drive, { recursive: true, force: true });
    const list = await call(`${app.url}/backups`);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ reachable: false, snapshots: [], error: expect.stringContaining("isn't available") });
    createPage(app.sync.store, { title: "Later" });
    const failed = await call(`${app.url}/backups`, "POST");
    expect(failed).toMatchObject({ status: 409, body: { error: expect.stringContaining("isn't available") } });
    expect(existsSync(chosen)).toBe(false); // nichts still angelegt
    expect(existsSync(drive)).toBe(false);
  });

  it("BSD-449: Standardordner wird angelegt; BASED_BACKUP_CREATE=0 schaltet das ab", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "based-docs-")), "Based Backups");
    const app = await startApp({ backupDir: dir, backupEvery: 3_600_000 });
    apps.push(app);
    expect((await call(`${app.url}/backups`)).body).toMatchObject({ reachable: true });
    createPage(app.sync.store, { title: "x" });
    expect((await call(`${app.url}/backups`, "POST")).status).toBe(201);
    expect(existsSync(join(dir, "snapshots"))).toBe(true);
    expect(parseOptions([], { BASED_TOKEN: "t", BASED_BACKUP_DIR: "/Volumes/X/B", BASED_BACKUP_CREATE: "0" })).toMatchObject({ backupDir: "/Volumes/X/B", backupCreate: false });
    expect(parseOptions([], { BASED_TOKEN: "t", BASED_BACKUP_DIR: "/b" }).backupCreate).toBe(true);
  });
  it("BSD-558: Wiederherstellen eines Stands, den das Aufräumen beim Sichern davor löscht – seine Dateien kommen trotzdem zurück", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
    const app = await startApp({ backupDir: dir, backupEvery: 3_600_000, backupDelay: 0 });
    apps.push(app);
    // erster Stand beim Start abwarten (sonst schreibt er mitten in die vorbereiteten Stände)
    for (let i = 0; i < 50 && ((await call(`${app.url}/backups`)).body.snapshots as unknown[]).length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    const store = app.sync.store;
    const png = Buffer.from("not really a png, but bytes " + Date.now());
    const hash = createHash("sha256").update(png).digest("hex");
    const pageID = createPage(store, { title: "Gallery" });
    store.transact("img", (tx) => tx.put({ kind: "block", data: { id: "img558", type: "image", parent: "b:" + pageID, sk: "b", createdAt: 0, updatedAt: 0, props: { asset: { id: hash, name: "cat.png" } } } } as WireRecord));
    const withImage = store.exportRecords();
    store.transact("weg", (tx) => tx.remove(keyOf("block", "img558")));
    expect(store.blocks.has("img558")).toBe(false);
    const without = store.exportRecords();
    // Stand S (mit Bild, Datei nur im Backup) ist der 10. neueste und nicht der neueste seiner Stunde, seines Tages,
    // seines Monats: der Stand vor dem Wiederherstellen schiebt ihn aus der Aufbewahrung.
    const hour = Math.floor((Date.now() - 12 * 3_600_000) / 3_600_000) * 3_600_000;
    const put = (at: number, records: WireRecord[]) => {
      const name = snapshotName(new Date(at));
      writeFileSync(join(dir, "snapshots", name), encodeArchive(records, "W", ARCHIVE_VERSION, 1, new Date(at)));
      return name;
    };
    const s = put(hour + 60_000, withImage);
    put(hour + 120_000, without);
    for (let h = 1; h <= 7; h++) put(Date.now() - h * 3_600_000, without);
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", hash), png);
    expect(app.assets.locate(hash)).toBeUndefined();
    const list = (await call(`${app.url}/backups`)).body.snapshots as { name: string }[];
    expect(list.map((x) => x.name).indexOf(s)).toBe(9);
    await new Promise((r) => setTimeout(r, 1100)); // eigener Name für den Stand davor
    const restored = await call(`${app.url}/backups/${s}/restore`, "POST");
    expect(restored.status).toBe(200);
    expect(restored.body.missing).toEqual([]);
    expect(store.blocks.get("img558")).toBeDefined();
    expect(app.assets.locate(hash)?.size).toBe(png.length);
    expect(readdirSync(join(dir, "snapshots"))).not.toContain(s); // vom Aufräumen gelöscht – die Datei ist trotzdem da
  });

  it("eine Datei, die erst nach dem Stand ankommt, liegt nach dem nächsten Lauf im Backup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
    const assets = new AssetStore(mkdtempSync(join(tmpdir(), "based-assets-")));
    const bytes = Buffer.from("late picture"), id = createHash("sha256").update(bytes).digest("hex");
    const record: WireRecord = { kind: "block", data: { id: "img", type: "image", parent: "w", sk: "a0", text: "", props: { asset: { id, name: "a.png", size: bytes.length } }, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } } };
    const store = new WorkspaceStore({ node: "A" });
    store.transact("x", (tx) => tx.put(record));
    const backups = new Backups(dir, store, assets, silentLogger);
    expect((await backups.snapshot())?.missing).toEqual([id]);
    await assets.write(id, 0, bytes.length, bytes);
    expect(await backups.snapshot()).toBeUndefined(); // kein neuer Stand, aber die Datei
    expect(readFileSync(join(dir, "assets", id)).equals(bytes)).toBe(true);
  });

  it("BSD-648: Vorschau meldet einen beschädigten Stand (N von M Records lesbar); ein unversehrter hat kein `damaged`", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
    const app = await startApp({ backupDir: dir, backupEvery: 3_600_000, backupDelay: 0 });
    apps.push(app);
    for (let i = 0; i < 50 && ((await call(`${app.url}/backups`)).body.snapshots as unknown[]).length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    const store = app.sync.store;
    for (let i = 0; i < 4; i++) createPage(store, { title: "Kept " + i });
    const records = store.exportRecords();
    const at = Date.now() - 2 * 3_600_000;
    const good = snapshotName(new Date(at));
    const bad = snapshotName(new Date(at + 60_000));
    const text = encodeArchive(records, "W", ARCHIVE_VERSION, 0, new Date(at));
    mkdirSync(join(dir, "snapshots"), { recursive: true });
    writeFileSync(join(dir, "snapshots", good), text);
    writeFileSync(join(dir, "snapshots", bad), text.split("\n").slice(0, 3).join("\n") + "\n"); // Kopf + 2 Records
    const ok = await call(`${app.url}/backups/${good}/preview`);
    expect(ok.status).toBe(200);
    expect(ok.body.damaged).toBeUndefined();
    expect(ok.body.pages).toEqual({ added: 0, changed: 0, removed: 0 });
    const damaged = await call(`${app.url}/backups/${bad}/preview`);
    expect(damaged.status).toBe(200);
    expect(damaged.body.damaged).toEqual({ readable: 2, expected: records.length, skipped: 0 });
    // BSD-649: ein beschädigter Stand entfernt nichts
    expect((damaged.body.pages as { removed: number }).removed).toBe(0);
    // nur gemeldet: die Vorschau ändert nichts
    expect(store.exportRecords()).toHaveLength(records.length);
    // BSD-649: Wiederherstellen bringt den lesbaren Teil zurück, alles andere bleibt
    const extra = createPage(store, { title: "Written after the backup" });
    const restored = await call(`${app.url}/backups/${bad}/restore`, "POST");
    expect(restored.status).toBe(200);
    expect((restored.body.pages as { removed: number }).removed).toBe(0);
    const after = store.exportRecords();
    expect(after.length).toBeGreaterThanOrEqual(records.length + 1);
    expect(store.blocks.has(extra)).toBe(true);
  });

  it("Laufzeit (20.11.): ohne Änderung seit dem letzten Stand wird nicht der ganze Workspace ausgegeben", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
    const store = new WorkspaceStore({ node: "BACKUPREV0000001" });
    const backups = new Backups(dir, store, new AssetStore(mkdtempSync(join(tmpdir(), "based-backup-assets-"))), silentLogger);
    createPage(store, { title: "One" });
    let exports = 0;
    const exportRecords = store.exportRecords.bind(store);
    store.exportRecords = () => { exports += 1; return exportRecords(); };
    expect(await backups.snapshot()).toBeDefined();
    let good = 0;
    backups.onResult = (failure) => { if (!failure) good += 1; };
    expect(await backups.snapshot()).toBeUndefined();
    expect(await backups.snapshot()).toBeUndefined();
    expect(exports).toBe(1);
    // „nichts geändert“ zählt als gesichert, solange der Stand noch da ist
    expect(good).toBe(2);
    rmSync(join(dir, "snapshots"), { recursive: true });
    expect(await backups.snapshot()).toBeUndefined();
    expect(good).toBe(2);
    backups.onResult = undefined;
    createPage(store, { title: "Two" });
    expect(await backups.snapshot()).toBeDefined();
    expect(exports).toBe(2);
    // „Jetzt sichern“ (force) sichert immer
    expect(await backups.snapshot(true)).toBeDefined();
    expect(exports).toBe(3);
  });

  describe("in Portionen", () => {
    /** Store mit `pages` Seiten und einem Dienst, der an jeder möglichen Stelle unterbricht und dort `between` ruft. */
    function setup(pages: number) {
      const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
      const store = new WorkspaceStore({ node: "BACKUPSTEP000001" });
      const ids = Array.from({ length: pages }, (_, i) => createPage(store, { title: "Page " + i }));
      const hook: { between?: (() => void) | undefined } = {};
      const backups = new Backups(dir, store, new AssetStore(mkdtempSync(join(tmpdir(), "based-backup-assets-"))), silentLogger, true,
        { sliceMs: 0, pause: async () => { hook.between?.(); await new Promise<void>((r) => setImmediate(r)); } });
      const titles = (name: string) => readArchive(readFileSync(join(dir, "snapshots", name), "utf8")).records.filter((r) => r.kind === "block").map((r) => String(r.data.text)).sort();
      const now = () => [...store.blocks.values()].map((b) => String(b.text)).sort();
      return { dir, store, ids, hook, backups, titles, now, files: () => readdirSync(join(dir, "snapshots")) };
    }
    const nextSecond = () => new Promise((r) => setTimeout(r, 1100));

    it("Wiederherstellen, während weitergeschrieben wird: der Stand davor enthält alles bis direkt vor der Transaktion", async () => {
      const { store, ids, hook, backups, titles, now, files } = setup(400);
      const original = now();
      const saved = (await backups.snapshot(true))!;
      store.setText(ids[7]!, "Edited after the backup");
      await nextSecond();
      let restored = false, n = 0, state: string[] = [];
      store.observe((c) => { if (c.name === "Restore from backup") restored = true; });
      hook.between = () => {
        if (restored) return;
        if (++n % 5 === 0) { createPage(store, { title: "Written meanwhile " + n }); store.setText(ids[n % 400]!, "Typed meanwhile " + n); }
        state = now();
      };
      const result = await backups.restore(saved.name);
      expect(n).toBeGreaterThan(50);
      expect(now()).toEqual(original);
      expect(titles(result.before!)).toEqual(state);
      expect(state).toContain("Edited after the backup");
      expect(files()).toHaveLength(2);
      // und zurück: nichts von dem, was währenddessen kam, ist verloren
      hook.between = undefined;
      await nextSecond();
      await backups.restore(result.before!);
      expect(now()).toEqual(state);
    });

    it("scheitert der Stand davor, wird nichts eingespielt; scheitert nur das Nachtragen, holt es die nächste Sicherung nach", async () => {
      const { store, ids, hook, backups, titles, now, files } = setup(200);
      const original = now();
      const saved = (await backups.snapshot(true))!;
      store.setText(ids[1]!, "Later");
      const later = now();
      const writeChunks = backups.target.writeChunks!;
      let writes = 0, failOn = 1;
      backups.target.writeChunks = async (p, chunks) => writeChunks(p, (async function* () { writes += 1; for await (const c of chunks) { yield c; if (writes === failOn) throw new Error("disk full"); } })());
      await nextSecond();
      await expect(backups.restore(saved.name)).rejects.toThrow("disk full");
      expect(now()).toEqual(later);
      expect(files()).toEqual([saved.name]); // kein Rest, auch keine .tmp
      failOn = 3;
      hook.between = () => { if (writes === 2) { hook.between = undefined; createPage(store, { title: "While writing" }); } };
      const result = await backups.restore(saved.name);
      expect(writes).toBe(3);
      expect(now()).toEqual(original);
      expect(titles(result.before!)).toEqual(later);
      expect(backups.lastError).toBe("disk full");
      await backups.snapshot();
      expect(titles(result.before!)).toEqual([...later, "While writing"].sort());
      expect(files().filter((f) => f.endsWith(".tmp"))).toEqual([]);
    });

    it("nicht beschreibbare Datenbank: Wiederherstellen meldet den Fehler, statt Erfolg zu behaupten", async () => {
      const { store, ids, backups } = setup(3);
      const saved = (await backups.snapshot(true))!;
      store.setText(ids[1]!, "Later");
      await nextSecond();
      Object.assign(store, { persistence: { write: () => { throw new Error("disk is full"); }, tombstone: () => undefined, loadAll: () => [] } });
      await expect(backups.restore(saved.name)).rejects.toThrow("disk is full");
      expect(store.blocks.get(ids[1]!)?.text).toBe("Later");
    });

    it("Sichern wartet auf ein laufendes Wiederherstellen (auch beim Beenden) und sichert dessen Ergebnis", async () => {
      const { store, ids, backups, titles, now } = setup(300);
      const original = now();
      const saved = (await backups.snapshot(true))!;
      store.setText(ids[1]!, "Later");
      await nextSecond();
      const restoring = backups.restore(saved.name);
      const last = (await backups.snapshot())!;
      expect(titles(last.name)).toEqual(original);
      expect((await restoring).pages).toEqual({ added: 0, changed: 1, removed: 0 });
    });

    it("der Server antwortet, während er sichert, vergleicht und einspielt", async () => {
      const app = await startApp({ backupDir: mkdtempSync(join(tmpdir(), "based-backups-")), backupEvery: 3_600_000 });
      apps.push(app);
      const store = app.sync.store;
      store.transact("many", (tx) => { for (let i = 0; i < 20_000; i++) tx.put({ kind: "block", data: { id: "p" + i, type: "paragraph", parent: "w", sk: "a" + i, text: "Text ".repeat(20) + i, createdAt: 0, updatedAt: 0 } } as WireRecord); }, { undoable: false });
      /** Wie viele Anfragen kommen durch, solange `path` arbeitet? */
      const during = async (path: string, method = "GET") => {
        let on = true, answers = 0;
        const work = call(app.url + path, method).then((r) => { on = false; return r; });
        while (on) { expect((await fetch(app.url + "/health")).status).toBe(200); if (on) answers += 1; }
        return { ...(await work), answers };
      };
      const made = await during("/backups", "POST");
      expect(made.status).toBe(201);
      expect(made.answers).toBeGreaterThan(0);
      const name = (made.body.snapshot as { name: string }).name;
      const preview = await during(`/backups/${name}/preview`);
      expect(preview.body.pages).toEqual({ added: 0, changed: 0, removed: 0 });
      expect(preview.answers).toBeGreaterThan(0);
      const restored = await during(`/backups/${name}/restore`, "POST");
      expect(restored.status).toBe(200);
      expect(restored.answers).toBeGreaterThan(0);
    });
  });
});
