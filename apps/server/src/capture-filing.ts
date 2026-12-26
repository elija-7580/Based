// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomUUID } from "node:crypto";
import { derivedID, isTrashed, type WorkspaceStore } from "@based/core";
import { companyAsksBeforeChanges, getRecord, NOTIFICATION_TYPE, toMs, updateRecord, type NotificationData } from "@based/brain";
import type { SqlDatabase } from "@based/sync";
import { ASSET_HASH, type AssetStore } from "./assets.js";
import { approvedCloudFolders, createCloudCopy, readWorkspaceAsset, type CloudSource } from "./cloud-folders.js";
import { error, json, type Router } from "./router.js";

const CATEGORIES = new Set(["Invoice", "Receipt", "Contract", "Document"]);
const ROUTE = "/agents/v1/capture-filing";
const TYPES: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", gif: "image/gif", tif: "image/tiff", tiff: "image/tiff",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
type Attachment = NonNullable<NotificationData["captureFile"]>;
type Receipt = NonNullable<NotificationData["captureFiling"]>;
interface Options {
  assets: AssetStore;
  source: CloudSource;
  store: WorkspaceStore;
  now: () => number;
  db: SqlDatabase;
  consent: () => { since: number; model: string } | undefined;
}
interface Job {
  id: string; version: string; category: string; root: string; folder: string; filename: string;
  hash: string; original: string; page: string; at: number;
}

function extension(file: Attachment) {
  const ext = file.name.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
  const mime = file.mime?.toLowerCase();
  if (!ext || !Object.hasOwn(TYPES, ext) || (mime && mime !== "application/octet-stream" && mime !== TYPES[ext])) return;
  return ext;
}

/** The model can suggest the stem only. No paths, hidden files, executable suffixes or ambiguous compound extensions. */
export function filingName(file: Attachment, suggestion: string | undefined) {
  const ext = extension(file);
  if (!ext || !suggestion || !ASSET_HASH.test(file.id) || /[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(suggestion)) return;
  const stem = suggestion.normalize("NFKC").replace(/\.[a-z0-9]{1,10}$/i, "").trim().replace(/\s+/g, " ");
  if (!stem || stem.length > 100 || Buffer.byteLength(stem) > 200 || /[.<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(stem)) return;
  return stem + "." + ext;
}

function signature(ext: string, bytes: Buffer) {
  const text = (start: number, n: number) => bytes.toString("latin1", start, start + n);
  switch (ext) {
    case "pdf": return text(0, 5) === "%PDF-";
    case "png": return text(0, 8) === "\x89PNG\r\n\x1a\n";
    case "jpg": case "jpeg": return text(0, 3) === "\xff\xd8\xff";
    case "heic": case "heif": return text(4, 4) === "ftyp" && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(text(8, 4));
    case "gif": return /^GIF8[79]a$/.test(text(0, 6));
    case "webp": return text(0, 4) === "RIFF" && text(8, 4) === "WEBP";
    case "tiff": case "tif": return ["II*\x00", "MM\x00*"].includes(text(0, 4));
    case "docx": case "xlsx": case "pptx":
      return text(0, 4) === "PK\x03\x04" && bytes.includes("[Content_Types].xml") && !bytes.includes("vbaProject.bin")
        && bytes.includes(ext === "docx" ? "word/document.xml" : ext === "xlsx" ? "xl/workbook.xml" : "ppt/presentation.xml");
    default: return false;
  }
}

/** Only a fresh local model result can enqueue an effect. Restart recovery reads the private journal,
 * never the synced receipt. A rule version binds each request to one approved root and one consent. */
export class CaptureFiling {
  private active?: Promise<void> | undefined;
  private reconciled = false;
  constructor(private readonly opts: Options) {
    opts.db.exec(`
      CREATE TABLE IF NOT EXISTS capture_file_rules (
        category TEXT PRIMARY KEY, version TEXT UNIQUE, root TEXT, folder TEXT, model TEXT, consent INTEGER, since INTEGER
      );
      CREATE TABLE IF NOT EXISTS capture_file_jobs (
        id TEXT PRIMARY KEY, version TEXT, detail TEXT, status TEXT, attempts INTEGER, due INTEGER
      );
      CREATE INDEX IF NOT EXISTS capture_file_due ON capture_file_jobs(status, due);
    `);
  }

  private rule(category: string) {
    const consent = this.opts.consent();
    // „Vor Änderungen fragen“ für alle: auch gelernte Ablagen fragen wieder einzeln.
    if (companyAsksBeforeChanges()) return undefined;
    return consent && this.opts.db.all("SELECT * FROM capture_file_rules WHERE category=? AND consent=? AND model=?", [category, consent.since, consent.model])[0];
  }

  async rules() {
    const roots = await approvedCloudFolders(this.opts.source);
    return [...CATEGORIES].flatMap((category) => {
      const r = this.rule(category);
      return r ? [{ category, root: r.root, folder: r.folder, active: roots.some((entry) => entry.id === r.root), since: r.since }] : [];
    });
  }

  async add(category: string, root: string) {
    const { db, source, now } = this.opts;
    if (!CATEGORIES.has(category)) return false;
    const folder = (await approvedCloudFolders(source)).find((item) => item.id === root);
    const consent = this.opts.consent();
    if (!folder || !consent || this.rule(category)) return false;
    db.run("INSERT OR REPLACE INTO capture_file_rules VALUES (?,?,?,?,?,?,?)",
      [category, randomUUID(), root, folder.name, consent.model, consent.since, now()]);
    return true;
  }

  revoke(category?: string) {
    const { db } = this.opts;
    for (const row of db.all("SELECT version FROM capture_file_rules" + (category ? " WHERE category=?" : ""), category ? [category] : [])) {
      db.run("DELETE FROM capture_file_rules WHERE version=?", [row.version!]);
      for (const item of db.all("SELECT detail FROM capture_file_jobs WHERE version=? AND status='pending'", [row.version!])) {
        this.finish(JSON.parse(String(item.detail)), "failed", "Automatic filing was turned off.");
      }
    }
  }

  /** Journal the job before its classification is written to the workspace, so a restart in between does not lose it. */
  prepare(id: string, category: string, hash: string, suggestion: string | undefined) {
    const { db, store, now } = this.opts;
    const rule = this.rule(category);
    if (!rule) return;
    const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)?.data;
    const file = data?.captureFile;
    if (!file || !data?.target || file.id !== hash || toMs(data.at) <= Number(rule.since) || toMs(data.at) > now()) return;
    const filename = filingName(file, suggestion);
    if (!filename) return;
    const job: Job = { id, at: data.at, category, hash, original: file.name, page: data.target.id, filename,
      root: String(rule.root), folder: String(rule.folder), version: String(rule.version) };
    db.run("INSERT INTO capture_file_jobs VALUES (?,?,?,'prepared',0,?) ON CONFLICT(id) DO NOTHING", [id, job.version, JSON.stringify(job), now()]);
  }

  enqueue(id: string) {
    const { db } = this.opts;
    const row = db.all("SELECT detail FROM capture_file_jobs WHERE id=? AND status='prepared'", [id])[0];
    if (!row) return;
    const job: Job = JSON.parse(String(row.detail));
    if (!this.current(job)) { db.run("DELETE FROM capture_file_jobs WHERE id=? AND status='prepared'", [id]); return; }
    db.run("UPDATE capture_file_jobs SET status='pending' WHERE id=?", [id]);
    this.receipt(job, "pending");
  }

  /** Once per start: finish what a stopped process left between the private journal and the workspace. */
  private reconcile() {
    const { db, store } = this.opts;
    if (this.reconciled || store.isReadOnly) return;
    this.reconciled = true;
    for (const row of db.all("SELECT id FROM capture_file_jobs WHERE status='prepared'")) this.enqueue(String(row.id));
    for (const row of db.all("SELECT detail FROM capture_file_jobs WHERE status='pending'")) {
      const job: Job = JSON.parse(String(row.detail));
      if (!getRecord<NotificationData>(store, NOTIFICATION_TYPE, job.id)?.data.captureFiling) this.receipt(job, "pending");
    }
    for (const row of db.all("SELECT id, status FROM capture_file_jobs WHERE status IN ('copied','failed')")) {
      const id = String(row.id), status = row.status === "copied" ? "copied" : "failed";
      if (getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)?.data.captureFiling?.status !== "pending") continue;
      store.transact("Record filing result", (tx) => updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, id, (item) => {
        item.captureFiling = { ...item.captureFiling!, status, ...(status === "failed" ? { reason: "Could not save a copy. Check the folder." } : {}) };
      }), { undoable: false });
    }
  }

  private current(job: Job) {
    const { store } = this.opts;
    const rule = this.rule(job.category);
    if (!rule || rule.version !== job.version || store.isReadOnly || isTrashed(store, job.page)) return;
    const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, job.id)?.data;
    const file = data?.captureFile;
    if (!data || data.kind !== "capture" || data.state === "done" || !data.captureID || data.at !== job.at ||
      data.captureSummaryBy !== rule.model || !data.body?.startsWith(job.category + " · ") ||
      data.target?.type !== "page" || data.target.id !== job.page || !file || file.id !== job.hash || file.name !== job.original ||
      filingName(file, data.captureSuggestion?.filename) !== job.filename) return;
    if (!["share", "inbox", "watch"].some((source) =>
      derivedID("capture-page-v1", source, data.captureID!) === job.page &&
      derivedID("capture-inbox-v1", source, data.captureID!) === job.id)) return;
    const attached = store.children("b:" + job.page).some((id) => {
      const block = store.blocks.get(id);
      const asset = block?.props?.asset;
      return block && block.trashedAt === undefined && (block.type === "file" || block.type === "image") &&
        asset?.id === file.id && asset.name === file.name && asset.size === file.size && asset.mime === file.mime;
    });
    return attached ? file : undefined;
  }

  private receipt(job: Job, status: Receipt["status"], reason?: string) {
    const { store } = this.opts;
    if (store.isReadOnly || !store.blocks.has(job.id)) return;
    store.transact("Record filing result", (tx) => updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, job.id, (item) => {
      if (item.captureFile?.id === job.hash && item.target?.id === job.page) {
        item.captureFiling = { status, filename: job.filename, folder: job.folder, ...(reason ? { reason } : {}) };
      }
    }), { undoable: false });
  }

  private finish(job: Job, status: "failed" | "copied", reason?: string) {
    const rows = this.opts.db.all("UPDATE capture_file_jobs SET status=?, detail='' WHERE id=? AND status IN ('pending','writing') RETURNING id", [status, job.id]);
    if (rows.length) this.receipt(job, status, reason);
  }

  private async run() {
    const { db, assets, now, source } = this.opts;
    this.reconcile();
    if (!this.opts.consent()) return;
    // The exclusive filesystem operation may already have completed when a process was interrupted.
    // Never replay a dispatched write, even if the destination was moved before restart.
    for (const row of db.all("SELECT detail FROM capture_file_jobs WHERE status='writing' AND due<=? LIMIT 8", [now()])) {
      this.finish(JSON.parse(String(row.detail)), "failed", "Copy interrupted. Check the destination folder.");
    }
    const due = db.all("SELECT id FROM capture_file_jobs WHERE status='pending' AND due<=? ORDER BY due LIMIT 8", [now()]);
    for (const { id } of due) {
      if (!this.opts.consent()) return;
      const jobRow = db.all("UPDATE capture_file_jobs SET attempts=attempts+1, due=? WHERE id=? AND status='pending' AND due<=? RETURNING detail, attempts",
        [now() + 120_000, id!, now()])[0];
      if (!jobRow) continue;
      const job: Job = JSON.parse(String(jobRow.detail));
      const count = Number(jobRow.attempts);
      try {
        const file = this.current(job);
        if (!file) { this.finish(job, "failed", "The original or permission changed."); continue; }
        if (!assets.locate(job.hash)) {
          if (count >= 8) this.finish(job, "failed", "Attachment did not finish syncing.");
          else db.run("UPDATE capture_file_jobs SET due=? WHERE id=?", [now() + 30_000 * 2 ** (count - 1), job.id]);
          continue;
        }
        const bytes = await readWorkspaceAsset(assets, job.hash);
        if (bytes.length !== file.size || !signature(extension(file)!, bytes)) {
          this.finish(job, "failed", "The file format could not be verified."); continue;
        }
        const root = (await approvedCloudFolders(source)).find((r) => r.id === job.root);
        if (!root || !this.current(job)) { this.finish(job, "failed", "Folder or permission unavailable."); continue; }
        await createCloudCopy(root.path, "", job.filename, bytes, () => !!this.current(job) && db.all(
          "UPDATE capture_file_jobs SET status='writing', due=? WHERE id=? AND status='pending' RETURNING id",
          [now() + 120_000, job.id],
        ).length === 1);
        this.finish(job, "copied");
      } catch (error) {
        this.finish(job, "failed", (error as NodeJS.ErrnoException)?.code === "EEXIST" ?
          "A file with this name already exists." : "Could not save a copy. Check the folder.");
      }
    }
  }

  cycle() {
    return this.active ??= this.run().finally(() => { this.active = undefined; });
  }

  async settle() { await this.active; }
}

export function registerFiling(router: Router, filing: CaptureFiling) {
  router.add("GET", ROUTE, async ({ caller }) => {
    if (caller?.kind !== "owner" || caller.device) return error("Owner configuration required.", 403);
    return json({ rules: await filing.rules() });
  });
  router.add("POST", ROUTE, async ({ caller, body }) => {
    if (caller?.kind !== "owner" || caller.device) return error("Owner configuration required.", 403);
    let request;
    try { request = JSON.parse(body.toString("utf8")); } catch { return error("Expected JSON.", 400); }
    if (!CATEGORIES.has(request?.category)) return error("Choose a filing category.", 400);
    if (request.action === "remove") filing.revoke(request.category);
    else if (request.action !== "add" || request.confirmed !== true || typeof request.root !== "string") return error("Confirm a folder first.", 400);
    else if (!await filing.add(request.category, request.root)) return error("Enable triage, select an approved folder and remove any previous rule first.", 409);
    return json({ rules: await filing.rules() });
  }, { bodyLimit: 4096 });
}
