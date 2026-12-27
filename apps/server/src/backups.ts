// BSD-274: automatische lokale Backups des Server-Stores (der lokale Server der Desktop-App schreibt sie nach
// ~/Documents/Based Backups). BSD-449: oder in einen selbst gewählten Ordner (z. B. externes Laufwerk) – den legt der
// Server nie selbst an (`create: false`): ist er weg (Laufwerk ab), schlägt die Sicherung mit klarer Meldung fehl,
// statt still auf die interne Platte zu schreiben (unter /Volumes entstünde sonst ein gleichnamiger Ordner). Logik in @based/core (`writeSnapshot`, `pruneBackups`, `planRestoreInSteps`); hier nur das
// Dateisystem (atomar: .tmp + rename), der Takt (stündlich, wenn sich etwas geändert hat, und beim Beenden) und
// die Dateien aus dem Asset-Speicher.
import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { applyRestore, listSnapshots, planRestoreInSteps, pruneBackups, readSnapshot, snapshotAssetIDsInSteps, writeSnapshot, type BackupTarget, type SnapshotAssetCache, type SnapshotInfo, type StepOptions, type WireRecord, type WorkspaceStore } from "@based/core";
import type { AssetStore } from "./assets.js";
import type { Logger } from "./log.js";

/** BSD-449: Meldung, wenn der gewählte Backup-Ordner fehlt (Laufwerk nicht angeschlossen, Ordner umbenannt). */
export const unreachableMessage = (dir: string) => `The backup folder isn't available: ${dir}. Connect the drive or choose another folder.`;

/** Datei lesen, ohne sie noch einmal zu kopieren: bei 60 MB hielt allein die Kopie den Server rund 40 ms an. */
async function bytesOf(path: string): Promise<Uint8Array> {
  const b = await readFile(path);
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}

/** Die Sicherung aus der Vorschau liegt so nicht mehr im Ordner (anderer Ordner, ersetzt, weggeräumt). */
export class BackupChanged extends Error {
  constructor() { super("This backup is no longer the one from the preview. Nothing was restored. Choose a backup again."); }
}

/** Kennung einer Sicherung: ihr Inhalt, nicht ihr Name (in einem anderen Ordner kann er etwas anderes meinen). In Stücken, damit der Server dazwischen antwortet. */
async function identityOf(data: Uint8Array): Promise<string> {
  const hash = createHash("sha256");
  for (let at = 0; at < data.length; at += 4 << 20) {
    if (at) await new Promise<void>((r) => setImmediate(r));
    hash.update(data.subarray(at, at + (4 << 20)));
  }
  return hash.digest("hex");
}

/** Abstand der ersten Sicherung zum Start: Zeit für die ersten Anfragen der Geräte, die sich gerade wieder verbinden. */
export const FIRST_SNAPSHOT_MS = 10_000;

export function nodeBackupTarget(root: string, opts: { create?: boolean } = {}): BackupTarget {
  const create = opts.create ?? true;
  /** Wurzel vorhanden? Standardordner wird angelegt, ein gewählter nie. */
  const ensureRoot = async () => {
    const s = await stat(root).catch(() => undefined);
    if (s?.isDirectory()) return;
    if (s || !create) throw new Error(unreachableMessage(root));
    await mkdir(root, { recursive: true });
  };
  const abs = (p: string) => {
    if (p.split("/").some((s) => s === ".." || s === "")) throw new Error("bad backup path");
    return join(root, ...p.split("/"));
  };
  const prepare = async (p: string) => {
    await ensureRoot();
    const file = abs(p);
    await mkdir(dirname(file), { recursive: true });
    return { file, tmp: `${file}.${process.pid}.tmp` };
  };
  return {
    list: async (dir) => { await ensureRoot(); return (await readdir(abs(dir), { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return []; throw e; })).filter((e) => e.isFile() && !e.name.endsWith(".tmp")).map((e) => e.name); },
    exists: async (p) => stat(abs(p)).then(() => true, () => false),
    write: async (p, data) => {
      const { file, tmp } = await prepare(p);
      await writeFile(tmp, data, { flush: true }); // erst auf der Platte, dann der Name
      await rename(tmp, file);
    },
    writeChunks: async (p, chunks) => {
      const { file, tmp } = await prepare(p);
      try {
        const out = await open(tmp, "w");
        try { for await (const c of chunks) await out.writeFile(c); await out.sync(); } finally { await out.close(); }
        await rename(tmp, file);
      } catch (e) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw e;
      }
    },
    read: async (p) => bytesOf(abs(p)),
    remove: async (p) => rm(abs(p), { force: true }),
  };
}

export class Backups {
  readonly target: BackupTarget;
  private digest: string | undefined;
  /** Store-Revision des zuletzt gesicherten Stands. */
  private revision: number | undefined;
  /** Dateien, die der letzte Stand nennt, die hier aber noch fehlten (Hochladen lief noch). */
  private missing: string[] = [];
  /** Inhalt von direkt vor einem Wiederherstellen, der noch in dessen „Stand davor“ gehört (das Schreiben misslang). */
  private late: { records: WireRecord[]; at: number } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private first: NodeJS.Timeout | undefined;
  /** BSD-491: Datei-IDs je Stand – das Aufräumen liest jeden Stand nur einmal je Serverlauf. */
  private readonly assetCache: SnapshotAssetCache = new Map();
  last: { at: number; name: string } | undefined;
  lastError: string | undefined;
  /** Nach jedem Lauf, für den Stand in der App (backup-status.ts). */
  onResult: ((failure?: { error: unknown }) => void) | undefined;

  constructor(readonly dir: string, private readonly store: WorkspaceStore, private readonly assets: AssetStore, private readonly log: Logger, readonly create = true, private readonly steps: StepOptions = {}) {
    this.target = nodeBackupTarget(dir, { create });
  }

  /** BSD-449: Ist der Ordner da (bzw. darf er angelegt werden)? */
  async reachable(): Promise<boolean> {
    const s = await stat(this.dir).catch(() => undefined);
    return s ? s.isDirectory() : this.create;
  }

  /**
   * Stündlich sichern (nur bei Änderungen) und aufräumen. Die erste Sicherung folgt nach `firstMs`: gleich beim Start
   * hielt sie die ersten Anfragen auf (150 000 Records: rund 2 s). Endet der Server vorher, sichert `App.close`.
   * `firstMs` 0 = sofort, für Server, die gleich nach dem Start fremde Änderungen einmischen.
   */
  start(intervalMs = 3_600_000, firstMs = FIRST_SNAPSHOT_MS) {
    const now = () => void this.snapshot().catch(() => undefined);
    if (firstMs <= 0) now();
    else { this.first = setTimeout(now, firstMs); this.first.unref?.(); }
    this.timer = setInterval(() => void this.snapshot().catch(() => undefined), intervalMs);
    this.timer.unref?.();
  }

  stop() { if (this.first) clearTimeout(this.first); if (this.timer) clearInterval(this.timer); }

  /** Jetzt sichern; `force` auch ohne Änderung (z. B. vor dem Wiederherstellen). */
  snapshot(force = false): Promise<SnapshotInfo | undefined> {
    return this.queue(() => this.write(force));
  }

  /**
   * Nacheinander: ein laufender Stand kann älter sein als die Anfrage („Jetzt sichern“ direkt nach einer Änderung), und
   * ein Wiederherstellen läuft in Portionen – das Beenden wartet hierüber darauf, bevor die Datenbank schließt.
   */
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = (this.running ?? Promise.resolve()).catch(() => undefined).then(work);
    this.running = next;
    void next.finally(() => { if (this.running === next) this.running = undefined; }).catch(() => undefined);
    return next;
  }

  /** Einen Stand aus `records` schreiben, samt der Dateien, die sie nennen. */
  private async writeRecords(records: WireRecord[], opts: { force: boolean; now?: Date; replace?: boolean }): Promise<SnapshotInfo | undefined> {
    const workspaceName = this.store.workspace.name;
    const assets = (await snapshotAssetIDsInSteps(records, this.steps)).map((id) => ({ id, read: async () => { const f = this.assets.locate(id); return f ? bytesOf(f.path) : undefined; } }));
    return writeSnapshot(this.target, { records, workspaceName, assets, ...(this.digest !== undefined ? { previousDigest: this.digest } : {}), ...opts, cache: this.assetCache, steps: this.steps });
  }

  /** Den Stand vor einem Wiederherstellen ersetzen; misslingt es, versucht es jede nächste Sicherung wieder. */
  private async writeLate(): Promise<void> {
    const late = this.late;
    if (!late) return;
    await this.writeRecords(late.records, { force: true, now: new Date(late.at), replace: true });
    this.late = undefined;
  }

  private async write(force: boolean): Promise<SnapshotInfo | undefined> {
    // Seit dem letzten Stand hat sich nichts geändert: nicht stündlich den ganzen Workspace ausgeben und hashen, nur um
    // das festzustellen (bei 600 000 Records einige Sekunden je Stunde, auch in der Mac-App im Hintergrund).
    const revision = this.store.revision;
    if (!force && !this.late && this.revision === revision && !this.missing.some((id) => this.assets.locate(id))) return this.unchanged();
    try {
      await this.writeLate();
      // Der Stand dieses Augenblicks; was während des Schreibens dazukommt, steht im nächsten (die Revision ist dann neuer).
      const info = await this.writeRecords(this.store.exportRecords(), { force });
      if (info) {
        this.digest = info.digest;
        this.last = { at: info.at, name: info.name };
        await pruneBackups(this.target, undefined, this.assetCache, this.steps, info.name);
        this.log.info("backup written", { records: info.records, assets: info.assetsWritten, missing: info.missing.length });
      }
      this.missing = info?.missing ?? this.missing.filter((id) => !this.assets.locate(id));
      // Dieser Stand ist gesichert (eben geschrieben oder gleich dem letzten).
      this.revision = revision;
      this.lastError = undefined;
      this.onResult?.();
      return info;
    } catch (e) {
      this.failed(e);
      throw e;
    }
  }

  /** Der letzte Stand gilt weiter und zählt als gesichert, solange er noch im Ordner liegt und nichts offen ist. */
  private async unchanged(): Promise<undefined> {
    if (!this.onResult || this.lastError !== undefined) return undefined;
    const kept = await listSnapshots(this.target).catch(() => []);
    if (kept.length) this.onResult();
    return undefined;
  }

  private failed(e: unknown) {
    this.lastError = e instanceof Error ? e.message : String(e);
    this.onResult?.({ error: e });
    this.log.warning("backup failed", { error: e instanceof Error ? e.name : "unknown" });
  }

  list() { return listSnapshots(this.target); }

  /** Einen Stand lesen, samt seiner Kennung. `expected`: nur genau diesen – geprüft an denselben Bytes, die danach gelten. */
  private async open(name: string, expected?: string) {
    let id = "";
    const read = await readSnapshot({ ...this.target, read: async (p) => {
      const data = await this.target.read(p).catch((e: NodeJS.ErrnoException) => { throw expected !== undefined && e.code === "ENOENT" ? new BackupChanged() : e; });
      id = await identityOf(data);
      if (expected !== undefined && id !== expected) throw new BackupChanged();
      return data;
    } }, name, { reuse: this.store, steps: this.steps });
    return { id, read };
  }

  /**
   * `id`: Kennung dieses Stands, für `restore`.
   * BSD-648: dazu `damaged`, wenn der Stand unvollständig ist (die Rückfrage sagt es).
   * BSD-649: ein beschädigter Stand bringt nur seinen lesbaren Teil zurück und entfernt nichts.
   */
  async preview(name: string) {
    const { id, read } = await this.open(name);
    const live = await planRestoreInSteps(this.store, read.records, { keepUnlisted: !!read.damaged, steps: this.steps });
    try {
      const pages = live.current().pages;
      return read.damaged ? { id, pages, damaged: read.damaged } : { id, pages };
    } finally {
      live.close();
    }
  }

  /**
   * Wiederherstellen (ersetzen; bei beschädigtem Stand nur ergänzen, BSD-649). Vorher wird der aktuelle Stand gesichert – so ist es selbst rückgängig zu machen.
   * `missing`: Dateien, die der Stand nennt, die aber weder hier noch im Backup lesbar sind.
   * `id` aus der Vorschau: liegt unter dem Namen ein anderer Stand, wird nichts eingespielt (`BackupChanged`).
   */
  restore(name: string, id?: string): Promise<{ before: string | undefined; pages: { added: number; changed: number; removed: number }; missing: string[] }> {
    return this.queue(() => this.replace(name, id));
  }

  private async replace(name: string, id?: string) {
    const { read } = await this.open(name, id);
    // BSD-558: fehlende Dateien ZUERST aus dem Backup zurück in den Asset-Speicher. Der Stand davor räumt auf und
    // kann dabei genau diesen Stand samt der Dateien löschen, auf die nur er zeigt (z. B. ein inzwischen gelöschtes Bild).
    const missing: string[] = [];
    for (const id of await snapshotAssetIDsInSteps(read.records, this.steps)) {
      if (!/^[0-9a-f]{64}$/.test(id) || this.assets.locate(id)) continue;
      const data = await this.target.read(`assets/${id}`).catch(() => undefined);
      const ok = data !== undefined && await this.assets.write(id, 0, data.length, Buffer.from(data)).then((s) => s.complete, () => false);
      if (!ok) missing.push(id);
    }
    const live = await planRestoreInSteps(this.store, read.records, { keepUnlisted: !!read.damaged, steps: this.steps });
    let before: SnapshotInfo | undefined, plan, late: WireRecord[] | undefined;
    try {
      // Erst ein vollständiger Stand auf der Platte (scheitert er, wird nichts eingespielt), dann die Transaktion.
      before = await this.write(true);
      const saved = this.revision;
      await live.settle();
      // Ab hier ohne Unterbrechung bis zur Transaktion: Plan und `late` gelten für genau diesen Augenblick.
      plan = live.current();
      if (this.store.revision !== saved) late = this.store.exportRecords();
      const rejected = this.store.writeFailure?.rejected ?? 0;
      applyRestore(this.store, plan);
      if (this.store.writeFailure && this.store.writeFailure.rejected !== rejected) throw new Error(`Couldn't restore the backup: ${this.store.writeFailure.message}`);
    } finally {
      live.close();
    }
    this.digest = undefined;
    // Während der Stand davor geschrieben wurde, kam noch etwas dazu, das die Transaktion eben ersetzt hat: denselben
    // Stand mit dem Inhalt von direkt vor der Transaktion ersetzen. Misslingt das, bleibt der von eben bis zum nächsten Versuch.
    if (before && late) {
      this.late = { records: late, at: before.at };
      await this.writeLate().catch((e: unknown) => this.failed(e));
    }
    this.log.info("backup restored", { added: plan.pages.added, removed: plan.pages.removed, missing: missing.length });
    return { before: before?.name, pages: plan.pages, missing };
  }
}
