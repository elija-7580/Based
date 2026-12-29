// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: der Zwischenspeicher `<db>.mail.sqlite` – Konten, Ordner, Nachrichten (Kopf, Flags, Unterhaltung, auf Wunsch
// Text/HTML/Angaben zu Anhängen). Die Datei enthält auch die lokalen Versandaufträge. Beide Dateien aufbewahren,
// siehe docs/mail-scheduling.md. Passwörter und Versandaufträge stehen verschlüsselt darin
// (AES-256-GCM); der Schlüssel liegt in einer eigenen Datei `<db>.mail.key` (0600), damit eine Kopie der SQLite-Datei
// allein kein Passwort verrät.
import type { SearchQuery } from "./search.js";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { MailAccountState, MailAddress, MailAttachment, MailFolderRole, MailServerSettings, MailSignature } from "@based/brain/mail";
import { MARKS_SCHEMA } from "./marks.js";
import type { SqlDatabase, SqlRow, SqlValue } from "@based/sync";

// MARK: Passwörter

/** Verschlüsselt Passwörter mit einem Schlüssel aus einer Datei (oder, ohne Datei, nur für diesen Prozess). */
export class MailVault {
  private readonly key: Buffer;
  constructor(keyFile?: string) {
    if (keyFile && existsSync(keyFile)) {
      const raw = readFileSync(keyFile);
      if (raw.length !== 32) throw new Error("mail key file has the wrong length");
      this.key = raw;
    } else {
      this.key = randomBytes(32);
      if (keyFile) {
        writeFileSync(keyFile, this.key, { mode: 0o600, flag: "wx" });
        try { chmodSync(keyFile, 0o600); } catch { /* Windows */ }
      }
    }
  }

  /** `v1 | iv(12) | tag(16) | Geheimtext`; die Kontokennung ist mitgesichert (kein Vertauschen zwischen Konten). */
  seal(accountId: string, secret: string): Uint8Array {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(accountId, "utf8"));
    const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
  }

  /** `undefined`, wenn der Schlüssel nicht (mehr) passt. */
  open(accountId: string, sealed: Uint8Array): string | undefined {
    try {
      const b = Buffer.from(sealed);
      if (b[0] !== 1 || b.length < 29) return undefined;
      const decipher = createDecipheriv("aes-256-gcm", this.key, b.subarray(1, 13));
      decipher.setAAD(Buffer.from(accountId, "utf8"));
      decipher.setAuthTag(b.subarray(13, 29));
      return Buffer.concat([decipher.update(b.subarray(29)), decipher.final()]).toString("utf8");
    } catch {
      return undefined;
    }
  }
}

// MARK: Zeilen

export interface AccountRow {
  id: string;
  name: string;
  senderName?: string | undefined;
  email: string;
  user: string;
  imap: MailServerSettings;
  smtp: MailServerSettings;
  paused: boolean;
  state: MailAccountState;
  stateText?: string | undefined;
  syncedAt?: number | undefined;
  /** Der erste Abgleich ist durch – ab jetzt gibt es `mail.received`. */
  firstSyncDone: boolean;
  /** Signatur (Text und, bereinigt, HTML). */
  signature?: MailSignature | undefined;
  replySignature?: MailSignature | undefined;
  forwardSignature?: MailSignature | undefined;
}

export interface FolderRow {
  accountId: string;
  path: string;
  name: string;
  role: MailFolderRole;
  uidValidity: string;
  unread: number;
  total: number;
  /** Wird abgeglichen (Rollen-Ordner immer, andere erst, wenn jemand hineinschaut). */
  wanted: boolean;
  syncedAt?: number | undefined;
}

export interface MessageBody {
  text: string;
  html?: string | undefined;
  remoteImages: boolean;
  bcc: MailAddress[];
  replyTo: MailAddress[];
  attachments: MailAttachment[];
  /** Kopfzeilen zum Abbestellen (unsubscribe.ts). */
  list?: import("./unsubscribe.js").ListInfo | undefined;
  /** Termineinladung (marks.ts merkt sich die Antwort). */
  invite?: import("@based/brain/calendar").Invitation | undefined;
  /** Stand des Lesens: Inhalte ohne die Zahl oder mit kleinerer wurden gelesen, bevor es neue Felder gab. */
  v?: number | undefined;
}
/** Hochzählen, wenn `MessageBody` ein Feld bekommt, das nur im Original der Mail steht. */
export const BODY_VERSION = 3;

export interface MessageRow {
  id: string;
  accountId: string;
  folder: string;
  uid: number;
  threadId: string;
  /** Message-ID der Mail (mit Klammern, klein). */
  messageId?: string | undefined;
  inReplyTo?: string | undefined;
  references: string[];
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  snippet: string;
  date: number;
  unread: boolean;
  flagged: boolean;
  /** Farbe der Flagge als Zahl (`flags.ts`). */
  flagColor?: number | undefined;
  answered: boolean;
  hasAttachments: boolean;
  body?: MessageBody | undefined;
}

/** Kennung einer Nachricht: fest für (Konto, Ordner, UIDVALIDITY, UID) – nach einem Neuaufbau dieselbe. */
export function messageIdFor(accountId: string, folder: string, uidValidity: string, uid: number): string {
  return "m" + createHash("sha256").update([accountId, folder, uidValidity, String(uid)].join("\n")).digest("hex").slice(0, 24);
}

const str = (v: SqlValue | undefined): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const opt = (v: SqlValue | undefined): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: SqlValue | undefined): number => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : 0);
const parse = <T>(v: SqlValue | undefined, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try { return JSON.parse(v) as T; } catch { return fallback; }
};

/** Suchtext einer Nachricht: klein geschrieben, Absender + Empfänger + Betreff + Vorschau (+ Text, wenn geladen). */
export function searchText(m: Pick<MessageRow, "from" | "to" | "subject" | "snippet">, text?: string): string {
  return [m.from.name ?? "", m.from.address, ...m.to.map((a) => `${a.name ?? ""} ${a.address}`), m.subject, m.snippet, (text ?? "").slice(0, 20_000)].join("\n").toLowerCase();
}

const MESSAGE_COLUMNS = "id, account_id, folder, uid, thread_id, message_id, in_reply_to, refs, sender, recipients, cc, subject, snippet, date, unread, flagged, answered, has_attachments, flag_color";

export interface ThreadFilter {
  /** (Konto, Ordner)-Paare, in denen gesucht wird. */
  folders: readonly { accountId: string; path: string }[];
  terms?: SearchQuery | undefined;
  unread?: boolean | undefined;
  flagged?: boolean | undefined;
  before?: number | undefined;
  /** Bei gleichem Datum folgen IDs in aufsteigender Reihenfolge. */
  beforeId?: string | undefined;
  limit: number;
  /**
   * Posteingang: Zurückgestelltes ausblenden, Fälliges nach oben (marks.ts). `lift`: Konten, deren fällige Erinnerungen
   * auch dann stehen, wenn die Unterhaltung in keinem der Ordner liegt.
   */
  reminders?: { hide: boolean; lift: readonly string[] } | undefined;
  /** Nur Unterhaltungen mit einer Mail von einer dieser Adressen (klein geschrieben). */
  senders?: readonly string[] | undefined;
  /** Nur diese Unterhaltungen. */
  threadIds?: readonly string[] | undefined;
}

/** Fällige Erinnerungen an Unterhaltungen außerhalb des Posteingangs (nur gesendet, schon archiviert) stehen mit da. */
const LIFTED = "thread_id IN (SELECT thread_id FROM mail_reminders WHERE due = 1 AND anywhere = 1) AND folder NOT IN (SELECT path FROM mail_folders f WHERE f.account_id = mail_messages.account_id AND f.role IN ('trash', 'junk', 'drafts'))";
/** Eine Textsuche liest so viele Unterhaltungen zuerst und danach so viele, wie in etwa so viele Millisekunden passen. */
const SEARCH_STEP = 64, SEARCH_SLICE_MS = 8, SEARCH_FIRST = 400;

/** Bedingungen für eine Gruppe von Nachrichten (`HAVING`), auf die eine Suche passt. */
function termHaving(terms: SearchQuery): { having: string[]; values: SqlValue[] } {
  const having: string[] = [], hv: SqlValue[] = [];
  // Bind every value. Operators are confined to a fixed set of expressions, and all terms
  // must match the same message even when a thread contains many unrelated replies.
  const predicate = (term: string): string => {
    if (term === "has:attachment") return "has_attachments=1";
    if (term === "is:flagged") return "flagged=1";
    if (term === "is:unread") return "unread=1";
    if (term === "is:read") return "unread=0";
    if (term === "is:answered") return "answered=1";
    const date = term.match(/^(before|after):(\d{4}-\d{2}-\d{2})$/);
    if (date && Number.isFinite(Date.parse(date[2]!))) {
      hv.push(Date.parse(date[2]!));
      return date[1] === "before" ? "date < ?" : "date >= ?";
    }
    const field = term.match(/^(from|to|subject):(.+)$/);
    hv.push(field?.[2] ?? term);
    if (field?.[1] === "from") return "instr(lower(sender), ?) > 0";
    if (field?.[1] === "to") return "instr(lower(recipients || ' ' || cc), ?) > 0";
    if (field?.[1] === "subject") return "instr(lower(subject), ?) > 0";
    return "instr(search, ?) > 0";
  };
  const excluded = terms.filter((g) => g.every((t) => t.not) && g.length === 1), wanted = terms.filter((g) => !excluded.includes(g));
  if (wanted.length) having.push("SUM(CASE WHEN " + wanted.map((g) => "(" + g.map((t) => (t.not ? `NOT (${predicate(t.text)})` : predicate(t.text))).join(" OR ") + ")").join(" AND ") + " THEN 1 ELSE 0 END) > 0");
  // Ausgeschlossen ist eine Unterhaltung, sobald eine ihrer Nachrichten im Ordner passt.
  for (const [t] of excluded) having.push(`SUM(CASE WHEN ${predicate(t!.text)} THEN 1 ELSE 0 END) = 0`);
  return { having, values: hv };
}

export class MailStore {
  constructor(readonly db: SqlDatabase) {
    // Der Index mail_messages_list trägt alles, was die Listen zum Gruppieren und Zählen brauchen: sie fassen die Zeilen mit den Texten nicht an.
    db.exec(`
      CREATE TABLE IF NOT EXISTS mail_triage (
        run TEXT PRIMARY KEY, source TEXT NOT NULL, account_id TEXT NOT NULL, sender TEXT NOT NULL, message_id TEXT, delivery TEXT UNIQUE NOT NULL,
        answer TEXT, active INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS mail_triage_source ON mail_triage(source);
      CREATE TABLE IF NOT EXISTS mail_routine_pending (
        account_id TEXT NOT NULL, id TEXT PRIMARY KEY, fire TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS mail_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mail_accounts (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, sender_name TEXT, email TEXT NOT NULL, user TEXT NOT NULL, password BLOB NOT NULL,
        imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL, imap_secure INTEGER NOT NULL,
        smtp_host TEXT NOT NULL, smtp_port INTEGER NOT NULL, smtp_secure INTEGER NOT NULL,
        paused INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'connecting', state_text TEXT, synced_at REAL,
        first_sync_done INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS mail_folders (
        account_id TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, uid_validity TEXT NOT NULL DEFAULT '',
        unread INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, wanted INTEGER NOT NULL DEFAULT 0, synced_at REAL,
        PRIMARY KEY (account_id, path));
      CREATE TABLE IF NOT EXISTS mail_messages (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL, thread_id TEXT NOT NULL,
        message_id TEXT, in_reply_to TEXT, refs TEXT, sender TEXT NOT NULL, recipients TEXT NOT NULL, cc TEXT NOT NULL,
        subject TEXT NOT NULL, snippet TEXT NOT NULL, date REAL NOT NULL, unread INTEGER NOT NULL, flagged INTEGER NOT NULL,
        answered INTEGER NOT NULL, has_attachments INTEGER NOT NULL, search TEXT NOT NULL DEFAULT '',
        body_at REAL, body_text TEXT, body_html TEXT, body_meta TEXT,
        UNIQUE (account_id, folder, uid));
      CREATE TABLE IF NOT EXISTS mail_moving (
        account_id TEXT NOT NULL, folder TEXT NOT NULL, uid_validity TEXT NOT NULL, uid INTEGER NOT NULL, PRIMARY KEY (account_id, folder, uid_validity, uid));
      CREATE TABLE IF NOT EXISTS mail_sent_copies (
        message_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, raw BLOB NOT NULL, created REAL NOT NULL, tried INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS mail_arrivals (id TEXT PRIMARY KEY, account_id TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS mail_triage_forget AFTER DELETE ON mail_messages BEGIN
        DELETE FROM mail_triage WHERE source = OLD.id AND active=0;
      END;
      CREATE TABLE IF NOT EXISTS mail_reply_review (
        source TEXT PRIMARY KEY, account_id TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL, created REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS mail_review_queue ON mail_reply_review(account_id, state, created);
      CREATE TRIGGER IF NOT EXISTS mail_review_forget AFTER DELETE ON mail_messages BEGIN
        DELETE FROM mail_reply_review WHERE source = OLD.id;
      END;
      CREATE INDEX IF NOT EXISTS mail_messages_thread ON mail_messages (thread_id, date);
      CREATE INDEX IF NOT EXISTS mail_messages_folder ON mail_messages (account_id, folder, date);
      CREATE INDEX IF NOT EXISTS mail_messages_mid ON mail_messages (account_id, message_id);
      CREATE INDEX IF NOT EXISTS mail_messages_list ON mail_messages (account_id, folder, thread_id, date, unread, flagged);
    `);
    db.exec(MARKS_SCHEMA);
    this.migrate();
  }

  /**
   * Spalten, die später dazukamen. Konten stehen nur hier – eine ältere Datei wird ergänzt, nie neu angelegt.
   * `signature`: JSON `{text, html?}` oder NULL.
   */
  private migrate() {
    const columns = new Set(this.db.all("PRAGMA table_info(mail_accounts)").map((r) => str(r.name)));
    if (!columns.has("signature")) this.db.exec("ALTER TABLE mail_accounts ADD COLUMN signature TEXT");
    if (!columns.has("signature_reply")) this.db.exec("ALTER TABLE mail_accounts ADD COLUMN signature_reply TEXT");
    if (!columns.has("signature_forward")) this.db.exec("ALTER TABLE mail_accounts ADD COLUMN signature_forward TEXT");
    // `extra_at`: Nachricht außerhalb des laufenden Abgleichs (Treffer der Server-Suche, älteres Nachladen). Sie zählt
    // nicht zum Fenster der neuesten n, wird beim Kürzen nicht angefasst und verfällt nach einigen Tagen ohne Zugriff.
    const messages = new Set(this.db.all("PRAGMA table_info(mail_messages)").map((r) => str(r.name)));
    // `answer_for`: zu welcher Nachricht (Kennung und Prüfsumme des Inhalts) die gemerkte Antwort gehört.
    const triage = new Set(this.db.all("PRAGMA table_info(mail_triage)").map((r) => str(r.name)));
    if (!triage.has("answer_for")) this.db.exec("ALTER TABLE mail_triage ADD COLUMN answer_for TEXT");
    if (!messages.has("extra_at")) this.db.exec("ALTER TABLE mail_messages ADD COLUMN extra_at REAL");
    if (!messages.has("flag_color")) this.db.exec("ALTER TABLE mail_messages ADD COLUMN flag_color INTEGER NOT NULL DEFAULT 0");
  }

  /** Mehrere Schreibzugriffe als einer (schneller, und ein Abbruch lässt nichts Halbes zurück). */
  transaction<T>(f: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = f();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch { /* schon zurückgerollt */ }
      throw e;
    }
  }

  // MARK: Meta

  meta(key: string): string | undefined {
    return opt(this.db.all("SELECT value FROM mail_meta WHERE key = ?", [key])[0]?.value);
  }
  setMeta(key: string, value: string) {
    this.db.run("INSERT OR REPLACE INTO mail_meta(key, value) VALUES(?, ?)", [key, value]);
  }

  // MARK: Konten

  private account(r: SqlRow): AccountRow {
    const read = (value: SqlValue | undefined): MailSignature | undefined => {
      const sig = parse<Partial<MailSignature> | undefined>(value, undefined);
      if (!sig || typeof sig.text !== "string") return undefined;
      return { text: sig.text, ...(typeof sig.html === "string" && sig.html ? { html: sig.html } : {}) };
    };
    return {
      id: str(r.id), name: str(r.name), senderName: opt(r.sender_name), email: str(r.email), user: str(r.user),
      imap: { host: str(r.imap_host), port: num(r.imap_port), secure: num(r.imap_secure) === 1 },
      smtp: { host: str(r.smtp_host), port: num(r.smtp_port), secure: num(r.smtp_secure) === 1 },
      paused: num(r.paused) === 1, state: (str(r.state) || "connecting") as MailAccountState, stateText: opt(r.state_text),
      syncedAt: r.synced_at === null || r.synced_at === undefined ? undefined : num(r.synced_at), firstSyncDone: num(r.first_sync_done) === 1,
      signature: read(r.signature), replySignature: read(r.signature_reply), forwardSignature: read(r.signature_forward),
    };
  }
  accounts(): AccountRow[] {
    return this.db.all("SELECT * FROM mail_accounts ORDER BY created, id").map((r) => this.account(r));
  }
  getAccount(id: string): AccountRow | undefined {
    const r = this.db.all("SELECT * FROM mail_accounts WHERE id = ?", [id])[0];
    return r ? this.account(r) : undefined;
  }
  sealedPassword(id: string): Uint8Array | undefined {
    const v = this.db.all("SELECT password FROM mail_accounts WHERE id = ?", [id])[0]?.password;
    return v instanceof Uint8Array ? v : undefined;
  }
  saveAccount(a: AccountRow, sealedPassword?: Uint8Array) {
    const exists = this.db.all("SELECT 1 AS x FROM mail_accounts WHERE id = ?", [a.id]).length > 0;
    if (!exists) {
      if (!sealedPassword) throw new Error("a new mail account needs a password");
      this.db.run("INSERT INTO mail_accounts(id, name, email, user, password, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, created) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [a.id, a.name, a.email, a.user, sealedPassword, a.imap.host, a.imap.port, a.imap.secure ? 1 : 0, a.smtp.host, a.smtp.port, a.smtp.secure ? 1 : 0, Date.now()]);
    }
    this.db.run(
      "UPDATE mail_accounts SET name = ?, sender_name = ?, user = ?, imap_host = ?, imap_port = ?, imap_secure = ?, smtp_host = ?, smtp_port = ?, smtp_secure = ?, paused = ?, state = ?, state_text = ?, synced_at = ?, first_sync_done = ?, signature = ?, signature_reply = ?, signature_forward = ? WHERE id = ?",
      [a.name, a.senderName ?? null, a.user, a.imap.host, a.imap.port, a.imap.secure ? 1 : 0, a.smtp.host, a.smtp.port, a.smtp.secure ? 1 : 0, a.paused ? 1 : 0, a.state, a.stateText ?? null, a.syncedAt ?? null, a.firstSyncDone ? 1 : 0, a.signature ? JSON.stringify(a.signature) : null, a.replySignature ? JSON.stringify(a.replySignature) : null, a.forwardSignature ? JSON.stringify(a.forwardSignature) : null, a.id],
    );
    if (exists && sealedPassword) this.db.run("UPDATE mail_accounts SET password = ? WHERE id = ?", [sealedPassword, a.id]);
  }
  /** Konto mit allem, was dazu zwischengespeichert ist. */
  removeAccount(id: string) {
    this.transaction(() => {
      this.db.run("DELETE FROM mail_messages WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_moving WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_arrivals WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_sent_copies WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_triage WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_routine_pending WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_meta WHERE key = ?", ["next-inbox-uid/" + id]);
      this.db.run("DELETE FROM mail_reply_review WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_folders WHERE account_id = ?", [id]);
      this.db.run("DELETE FROM mail_accounts WHERE id = ?", [id]);
    });
  }

  // MARK: Ordner

  private folder(r: SqlRow): FolderRow {
    return {
      accountId: str(r.account_id), path: str(r.path), name: str(r.name), role: (str(r.role) || "other") as MailFolderRole, uidValidity: str(r.uid_validity),
      unread: num(r.unread), total: num(r.total), wanted: num(r.wanted) === 1, syncedAt: r.synced_at === null || r.synced_at === undefined ? undefined : num(r.synced_at),
    };
  }
  folders(accountId?: string): FolderRow[] {
    const rows = accountId === undefined ? this.db.all("SELECT * FROM mail_folders ORDER BY account_id, path") : this.db.all("SELECT * FROM mail_folders WHERE account_id = ? ORDER BY path", [accountId]);
    return rows.map((r) => this.folder(r));
  }
  getFolder(accountId: string, path: string): FolderRow | undefined {
    const r = this.db.all("SELECT * FROM mail_folders WHERE account_id = ? AND path = ?", [accountId, path])[0];
    return r ? this.folder(r) : undefined;
  }
  folderByRole(accountId: string, role: MailFolderRole): FolderRow | undefined {
    const r = this.db.all("SELECT * FROM mail_folders WHERE account_id = ? AND role = ? ORDER BY length(path), path LIMIT 1", [accountId, role])[0];
    return r ? this.folder(r) : undefined;
  }
  saveFolder(f: FolderRow) {
    this.db.run("INSERT OR REPLACE INTO mail_folders(account_id, path, name, role, uid_validity, unread, total, wanted, synced_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [f.accountId, f.path, f.name, f.role, f.uidValidity, f.unread, f.total, f.wanted ? 1 : 0, f.syncedAt ?? null]);
  }
  removeFolder(accountId: string, path: string) {
    this.db.run("DELETE FROM mail_messages WHERE account_id = ? AND folder = ?", [accountId, path]);
    this.db.run("DELETE FROM mail_moving WHERE account_id = ? AND folder = ?", [accountId, path]);
    this.db.run("DELETE FROM mail_folders WHERE account_id = ? AND path = ?", [accountId, path]);
  }
  adjustUnread(accountId: string, path: string, delta: number) {
    if (delta !== 0) this.db.run("UPDATE mail_folders SET unread = max(0, unread + ?) WHERE account_id = ? AND path = ?", [delta, accountId, path]);
  }
  /** Ungelesene im Posteingang je Konto. */
  /** Wann die neueste Mail in einen Posteingang kam (0: keine). */
  newestInbox(): number {
    return num(this.db.all("SELECT MAX(m.date) AS at FROM mail_messages m JOIN mail_folders f ON f.account_id = m.account_id AND f.path = m.folder WHERE f.role = 'inbox'")[0]?.at ?? 0);
  }
  inboxUnread(): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of this.db.all("SELECT account_id, path, unread FROM mail_folders WHERE role = 'inbox'")) {
      const id = str(r.account_id);
      out.set(id, (out.get(id) ?? 0) + Math.max(0, num(r.unread) - this.snoozedUnread(id, str(r.path))));
    }
    return out;
  }
  /** Ungelesene eines Ordners, die gerade zurückgestellt sind: sie zählen erst wieder, wenn sie wieder da stehen. */
  snoozedUnread(accountId: string, path: string): number {
    return num(this.db.all("SELECT COUNT(*) AS n FROM mail_messages WHERE account_id = ? AND folder = ? AND unread = 1 AND thread_id IN (SELECT thread_id FROM mail_reminders WHERE account_id = ? AND due = 0 AND kind = 'later')", [accountId, path, accountId])[0]?.n);
  }

  // MARK: Angefangenes (übersteht einen Neustart)

  /** Mails, die hier schon ausgeblendet sind, während der Server sie noch verschiebt. */
  addMoves(accountId: string, folder: string, moves: readonly { uidValidity: string; uid: number }[]) {
    for (const m of moves) this.db.run("INSERT OR IGNORE INTO mail_moving(account_id, folder, uid_validity, uid) VALUES(?, ?, ?, ?)", [accountId, folder, m.uidValidity, m.uid]);
  }
  dropMoves(accountId: string, folder: string, moves: readonly { uidValidity: string; uid: number }[]) {
    if (moves.length) this.db.run("DELETE FROM mail_moving WHERE account_id = ? AND folder = ? AND (uid_validity, uid) IN (SELECT json_extract(value, '$.uidValidity'), json_extract(value, '$.uid') FROM json_each(?))", [accountId, folder, JSON.stringify(moves)]);
  }
  moves(accountId: string, folder: string): { uidValidity: string; uid: number }[] {
    return this.db.all("SELECT uid_validity, uid FROM mail_moving WHERE account_id = ? AND folder = ?", [accountId, folder]).map((r) => ({ uidValidity: str(r.uid_validity), uid: num(r.uid) }));
  }
  /** Neue Mails im Posteingang, die noch eingeordnet (gespeicherte Suchen, blockierte Absender) und gemeldet werden. */
  addArrival(m: Pick<MessageRow, "id" | "accountId">) { this.db.run("INSERT OR IGNORE INTO mail_arrivals(id, account_id) VALUES(?, ?)", [m.id, m.accountId]); }
  dropArrival(id: string) { this.db.run("DELETE FROM mail_arrivals WHERE id = ?", [id]); }
  arrivals(accountId: string): string[] { return this.db.all("SELECT id FROM mail_arrivals WHERE account_id = ? ORDER BY rowid", [accountId]).map((r) => str(r.id)); }

  /** Gesendete Mails (verschlüsselt), deren Kopie noch nicht in „Sent“ auf dem Mailserver liegt. */
  addSentCopy(accountId: string, messageId: string, raw: Uint8Array, at: number) { this.db.run("INSERT OR IGNORE INTO mail_sent_copies(message_id, account_id, raw, created) VALUES(?, ?, ?, ?)", [messageId, accountId, raw, at]); }
  sentCopies(accountId: string): { messageId: string; tried: boolean }[] {
    return this.db.all("SELECT message_id, tried FROM mail_sent_copies WHERE account_id = ? ORDER BY created", [accountId]).map((r) => ({ messageId: str(r.message_id), tried: num(r.tried) === 1 }));
  }
  sentCopy(messageId: string): Uint8Array | undefined {
    const raw = this.db.all("SELECT raw FROM mail_sent_copies WHERE message_id = ?", [messageId])[0]?.raw;
    return raw instanceof Uint8Array ? raw : undefined;
  }
  triedSentCopy(messageId: string) { this.db.run("UPDATE mail_sent_copies SET tried = 1 WHERE message_id = ?", [messageId]); }
  dropSentCopy(messageId: string) { this.db.run("DELETE FROM mail_sent_copies WHERE message_id = ?", [messageId]); }
  dropSentCopies(accountId: string, before: number) { this.db.run("DELETE FROM mail_sent_copies WHERE account_id = ? AND created < ?", [accountId, before]); }

  // MARK: Nachrichten

  private message(r: SqlRow): MessageRow {
    return {
      id: str(r.id), accountId: str(r.account_id), folder: str(r.folder), uid: num(r.uid), threadId: str(r.thread_id),
      messageId: opt(r.message_id), inReplyTo: opt(r.in_reply_to), references: parse<string[]>(r.refs, []),
      from: parse<MailAddress>(r.sender, { address: "" }), to: parse<MailAddress[]>(r.recipients, []), cc: parse<MailAddress[]>(r.cc, []),
      subject: str(r.subject), snippet: str(r.snippet), date: num(r.date),
      unread: num(r.unread) === 1, flagged: num(r.flagged) === 1, answered: num(r.answered) === 1, hasAttachments: num(r.has_attachments) === 1, flagColor: num(r.flag_color),
    };
  }
  private withBody(r: SqlRow): MessageRow {
    const m = this.message(r);
    if (r.body_at !== null && r.body_at !== undefined) {
      const meta = parse<Omit<MessageBody, "text" | "html">>(r.body_meta, { remoteImages: false, bcc: [], replyTo: [], attachments: [] });
      m.body = { text: str(r.body_text), html: opt(r.body_html), ...meta };
    }
    return m;
  }

  /** Mit Inhalt, wenn er zwischengespeichert ist. */
  getMessage(id: string): MessageRow | undefined {
    const r = this.db.all("SELECT * FROM mail_messages WHERE id = ?", [id])[0];
    return r ? this.withBody(r) : undefined;
  }
  /** Ohne Inhalt; unbekannte Kennungen fehlen einfach. */
  getMessages(ids: readonly string[]): MessageRow[] {
    const out: MessageRow[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      out.push(...this.db.all(`SELECT ${MESSAGE_COLUMNS} FROM mail_messages WHERE id IN (${part.map(() => "?").join(", ")})`, [...part]).map((r) => this.message(r)));
    }
    return out;
  }
  /** Mit wem laut Posteingang (Absender) und „Gesendet“ (Empfänger) wann gemailt wurde; ohne Mails nach `until`. */
  contacts(accountId: string, until: number): { email: string; atMs: number }[] {
    const rows = this.db.all(`SELECT f.role, m.sender, m.recipients, m.cc, m.date FROM mail_messages m
      JOIN mail_folders f ON f.account_id = m.account_id AND f.path = m.folder
      WHERE m.account_id = ? AND f.role IN ('inbox', 'sent') AND m.date <= ?`, [accountId, until]);
    return rows.flatMap((r) => (r.role === "inbox" ? [parse<MailAddress>(r.sender, { address: "" })] : [...parse<MailAddress[]>(r.recipients, []), ...parse<MailAddress[]>(r.cc, [])])
      .map((a) => ({ email: a.address, atMs: num(r.date) })));
  }
  /** UID → (Kennung, Flags) eines Ordners, für den Abgleich. */
  folderIndex(accountId: string, folder: string): Map<number, { id: string; unread: boolean; flagged: boolean; flagColor: number; answered: boolean }> {
    const out = new Map<number, { id: string; unread: boolean; flagged: boolean; flagColor: number; answered: boolean }>();
    for (const r of this.db.all("SELECT id, uid, unread, flagged, flag_color, answered FROM mail_messages WHERE account_id = ? AND folder = ? AND extra_at IS NULL", [accountId, folder]))
      out.set(num(r.uid), { id: str(r.id), unread: num(r.unread) === 1, flagged: num(r.flagged) === 1, flagColor: num(r.flag_color), answered: num(r.answered) === 1 });
    return out;
  }
  /** Unterhaltung einer schon bekannten Mail mit dieser Message-ID (im selben Konto). */
  threadOfMessageId(accountId: string, messageId: string): string | undefined {
    return opt(this.db.all("SELECT thread_id FROM mail_messages WHERE account_id = ? AND message_id = ? LIMIT 1", [accountId, messageId.toLowerCase()])[0]?.thread_id);
  }
  /** Neu anlegen oder Kopf und Flags auffrischen; ein zwischengespeicherter Inhalt bleibt. */
  upsertMessage(m: MessageRow, extraAt?: number) {
    this.db.run(
      `INSERT INTO mail_messages(${MESSAGE_COLUMNS}, search, extra_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET thread_id = excluded.thread_id, unread = excluded.unread, flagged = excluded.flagged, flag_color = excluded.flag_color, answered = excluded.answered, extra_at = excluded.extra_at`,
      [m.id, m.accountId, m.folder, m.uid, m.threadId, m.messageId?.toLowerCase() ?? null, m.inReplyTo ?? null, JSON.stringify(m.references), JSON.stringify(m.from), JSON.stringify(m.to), JSON.stringify(m.cc),
        m.subject, m.snippet, m.date, m.unread ? 1 : 0, m.flagged ? 1 : 0, m.answered ? 1 : 0, m.hasAttachments ? 1 : 0, m.flagColor ?? 0, searchText(m), extraAt ?? null],
    );
    if (m.body) this.saveBody(m, m.body);
  }
  setFlags(id: string, flags: { unread?: boolean | undefined; flagged?: boolean | undefined; flagColor?: number | undefined; answered?: boolean | undefined }) {
    const sets: string[] = [], values: SqlValue[] = [];
    for (const k of ["unread", "flagged", "answered"] as const) if (flags[k] !== undefined) { sets.push(`${k} = ?`); values.push(flags[k] ? 1 : 0); }
    if (flags.flagColor !== undefined) { sets.push("flag_color = ?"); values.push(flags.flagColor); }
    if (sets.length > 0) this.db.run(`UPDATE mail_messages SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
  }
  deleteMessages(ids: readonly string[]) {
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      this.db.run(`DELETE FROM mail_messages WHERE id IN (${part.map(() => "?").join(", ")})`, [...part]);
    }
  }
  deleteFolderMessages(accountId: string, folder: string) {
    this.db.run("DELETE FROM mail_messages WHERE account_id = ? AND folder = ?", [accountId, folder]);
  }
  /** Inhalt ablegen; die Vorschau und der Suchtext kommen dann aus dem ganzen Text. */
  saveBody(m: Pick<MessageRow, "id" | "from" | "to" | "subject">, body: MessageBody, snippet?: string) {
    const { text, html, ...meta } = body;
    const row = this.db.all("SELECT snippet FROM mail_messages WHERE id = ?", [m.id])[0];
    if (!row) return;
    const shown = snippet || str(row.snippet);
    this.db.run("UPDATE mail_messages SET body_at = ?, body_text = ?, body_html = ?, body_meta = ?, snippet = ?, search = ?, has_attachments = ? WHERE id = ?",
      [Date.now(), text, html ?? null, JSON.stringify(meta), shown, searchText({ ...m, snippet: shown }, text), meta.attachments.some((a) => !a.inline) ? 1 : 0, m.id]);
  }
  /** Nur die Inhalte der `keep` neuesten Nachrichten eines Kontos behalten. Gibt zurück, wie viele geleert wurden. */
  trimBodies(accountId: string, keep: number): number {
    const edge = this.db.all("SELECT date FROM mail_messages WHERE account_id = ? AND body_at IS NOT NULL ORDER BY date DESC LIMIT 1 OFFSET ?", [accountId, keep])[0];
    if (!edge) return 0;
    const n = num(this.db.all("SELECT COUNT(*) AS n FROM mail_messages WHERE account_id = ? AND body_at IS NOT NULL AND date <= ?", [accountId, num(edge.date)])[0]?.n);
    this.db.run("UPDATE mail_messages SET body_at = NULL, body_text = NULL, body_html = NULL, body_meta = NULL WHERE account_id = ? AND body_at IS NOT NULL AND date <= ?", [accountId, num(edge.date)]);
    return n;
  }
  /** Nur die `keep` neuesten Nachrichten eines Ordners behalten. */
  trimFolder(accountId: string, folder: string, keep: number): number {
    const edge = this.db.all("SELECT uid FROM mail_messages WHERE account_id = ? AND folder = ? AND extra_at IS NULL ORDER BY uid DESC LIMIT 1 OFFSET ?", [accountId, folder, keep])[0];
    if (!edge) return 0;
    this.db.run("DELETE FROM mail_messages WHERE account_id = ? AND folder = ? AND uid <= ? AND extra_at IS NULL AND id NOT IN (SELECT source FROM mail_triage WHERE active=1 UNION SELECT source FROM mail_reply_review WHERE state IN ('pending','uncertain')) AND thread_id NOT IN (SELECT thread_id FROM mail_reminders)", [accountId, folder, num(edge.uid)]);
    return num(this.db.all("SELECT changes() AS n")[0]?.n);
  }
  /** UIDs des Ordners, die der Zwischenspeicher kennt (auch Suchtreffer und Nachgeladenes). */
  folderUids(accountId: string, folder: string): Map<number, string> {
    return new Map(this.db.all("SELECT uid, id FROM mail_messages WHERE account_id = ? AND folder = ?", [accountId, folder]).map((r) => [num(r.uid), str(r.id)]));
  }
  /** Kleinste UID des laufenden Abgleichs (ohne Suchtreffer, Nachgeladenes und Zurückgestelltes, das unter dem Fenster stehen bleibt); `undefined`: Ordner leer. */
  minSyncedUid(accountId: string, folder: string): number | undefined {
    const r = this.db.all("SELECT MIN(uid) AS uid FROM mail_messages WHERE account_id = ? AND folder = ? AND extra_at IS NULL AND thread_id NOT IN (SELECT thread_id FROM mail_reminders)", [accountId, folder])[0];
    return r && r.uid !== null && r.uid !== undefined ? num(r.uid) : undefined;
  }
  countFolder(accountId: string, folder: string): number {
    return num(this.db.all("SELECT COUNT(*) AS n FROM mail_messages WHERE account_id = ? AND folder = ?", [accountId, folder])[0]?.n);
  }
  /** Treffer der Server-Suche merken: das Wort steht danach im Suchtext, auch wenn der Inhalt nie geladen wurde. */
  tagSearch(ids: readonly string[], terms: readonly string[]) {
    for (const term of terms) for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      this.db.run(`UPDATE mail_messages SET search = search || char(10) || ? WHERE instr(search, ?) = 0 AND id IN (${part.map(() => "?").join(", ")})`, [term, term, ...part]);
    }
  }
  /** Nachgeladenes und Suchtreffer eines Ordners verwerfen, wenn seit `before` nichts dazukam. Gibt zurück, ob etwas wegfiel. */
  dropExtras(accountId: string, folder: string, before: number): boolean {
    const newest = this.db.all("SELECT MAX(extra_at) AS at FROM mail_messages WHERE account_id = ? AND folder = ? AND extra_at IS NOT NULL", [accountId, folder])[0];
    if (!newest || newest.at === null || newest.at === undefined || num(newest.at) >= before) return false;
    this.db.run("DELETE FROM mail_messages WHERE account_id = ? AND folder = ? AND extra_at IS NOT NULL AND id NOT IN (SELECT source FROM mail_triage WHERE active=1 UNION SELECT source FROM mail_reply_review WHERE state IN ('pending','uncertain')) AND thread_id NOT IN (SELECT thread_id FROM mail_reminders)", [accountId, folder]);
    return true;
  }
  /** Woran sich zeigt, dass Köpfe dazukamen oder wegfielen (sie selbst ändern sich nie) oder ein Ordner eine andere Rolle hat. */
  addressState(): string {
    return JSON.stringify([this.db.all("SELECT COUNT(*) AS n, MAX(rowid) AS top, TOTAL(rowid) AS sum FROM mail_messages")[0], this.db.all("SELECT account_id, path, role FROM mail_folders ORDER BY account_id, path")]);
  }
  /** Köpfe für die Adressvorschläge in Häppchen: neueste zuerst, mit der Rolle des Ordners (an Sent hängt das Gewicht). */
  *addressRows(limit: number): Generator<{ from: MailAddress; to: MailAddress[]; cc: MailAddress[]; date: number; role: string; accountId: string }[], void> {
    const ids = parse<number[]>(this.db.all("SELECT json_group_array(id) AS ids FROM (SELECT rowid AS id FROM mail_messages ORDER BY date DESC LIMIT ?)", [limit])[0]?.ids, []);
    yield [];
    // Dieselben Menschen stehen in vielen Köpfen: jede Schreibweise nur einmal lesen.
    const seen = new Map<string, unknown>();
    const read = <T>(v: SqlValue | undefined, fallback: T): T => {
      const key = str(v);
      if (!seen.has(key)) seen.set(key, parse<T>(v, fallback));
      return seen.get(key) as T;
    };
    for (let i = 0; i < ids.length; i += 500) {
      yield this.db.all(`SELECT m.sender, m.recipients, m.cc, m.date, m.account_id, f.role FROM json_each(?) j CROSS JOIN mail_messages m ON m.rowid = j.value
        LEFT JOIN mail_folders f ON f.account_id = m.account_id AND f.path = m.folder ORDER BY j.key`, [JSON.stringify(ids.slice(i, i + 500))])
        .map((r) => ({ from: read<MailAddress>(r.sender, { address: "" }), to: read<MailAddress[]>(r.recipients, []), cc: read<MailAddress[]>(r.cc, []),
          date: num(r.date), role: str(r.role) || "other", accountId: str(r.account_id) }));
    }
  }
  countMessages(accountId?: string): number {
    return num((accountId === undefined ? this.db.all("SELECT COUNT(*) AS n FROM mail_messages") : this.db.all("SELECT COUNT(*) AS n FROM mail_messages WHERE account_id = ?", [accountId]))[0]?.n);
  }

  // MARK: Unterhaltungen

  /** Woraus eine Liste besteht, je Ordner eine Bedingung (und je Konto eine für gehobene Erinnerungen); eine Nachricht kann zwei erfüllen. */
  private static parts(filter: ThreadFilter): { where: string; values: SqlValue[] }[] {
    return [...filter.folders.map((f) => ({ where: "account_id = ? AND folder = ?", values: [f.accountId, f.path] })), ...(filter.reminders?.lift ?? []).map((id) => ({ where: `account_id = ? AND ${LIFTED}`, values: [id] }))];
  }
  /** Alle Teile in einer Bedingung. `+`: der Index über die Unterhaltung soll führen, nicht der Ordner. */
  private static scope(filter: ThreadFilter): { where: string; values: SqlValue[] } {
    const parts = MailStore.parts(filter);
    return { where: `(${parts.map((p) => `(+${p.where})`).join(" OR ")})`, values: parts.flatMap((p) => p.values) };
  }

  /** Kennungen neueste zuerst, nur nach dem, was in `mail_messages_list` steht (ohne Suchwörter und Absender). */
  private heads(filter: ThreadFilter, limit?: number): string[] {
    const only = filter.threadIds && JSON.stringify(filter.threadIds), parts = MailStore.parts(filter);
    // Doppelte Zeilen (gehoben und zugleich im Ordner) ändern an MAX und „mindestens eine“ nichts.
    const rows = parts
      .map((p) => `SELECT thread_id, account_id, date, unread, flagged FROM mail_messages WHERE ${p.where}${only ? " AND thread_id IN (SELECT value FROM json_each(?))" : ""}`).join(" UNION ALL ");
    const values: SqlValue[] = parts.flatMap((p) => [...p.values, ...(only ? [only] : [])]);
    const newest = filter.reminders ? "max(MAX(date), COALESCE((SELECT at FROM mail_reminders r WHERE r.thread_id = m.thread_id AND r.account_id = m.account_id AND r.due = 1), 0))" : "MAX(date)";
    const having = [...(filter.unread ? ["SUM(unread) > 0"] : []), ...(filter.flagged ? ["SUM(flagged) > 0"] : [])];
    const where: string[] = [];
    if (filter.reminders?.hide) where.push("thread_id NOT IN (SELECT thread_id FROM mail_reminders WHERE due = 0 AND kind = 'later')");
    if (filter.before !== undefined) {
      where.push(filter.beforeId ? "(newest < ? OR (newest = ? AND thread_id > ?))" : "newest < ?");
      values.push(filter.before, ...(filter.beforeId ? [filter.before, filter.beforeId] : []));
    }
    // Als eine Zeichenkette: Zehntausende einzelne Zeilen kosten mehr als die Abfrage selbst.
    return parse<string[]>(this.db.all(
      `SELECT json_group_array(thread_id) AS ids FROM (SELECT thread_id FROM (SELECT thread_id, ${newest} AS newest FROM (${rows}) m GROUP BY thread_id${having.length ? " HAVING " + having.join(" AND ") : ""})${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY newest DESC, thread_id LIMIT ?)`,
      [...values, limit ?? -1],
    )[0]?.ids, []);
  }

  /**
   * Kennungen der passenden Unterhaltungen, eine mehr als `limit`, wenn es weitere gibt. Suchwörter stehen nur in den
   * Texten: die werden von der neuesten Unterhaltung an in Häppchen gelesen, bis die Seite voll ist. Zwischen zwei
   * Häppchen ist keine Abfrage offen, der Aufrufer darf dort den Server weiterarbeiten lassen.
   */
  private *findIds(filter: ThreadFilter): Generator<void, string[]> {
    const wanted = filter.limit + 1;
    if (filter.folders.length === 0) return [];
    // Eine Unterhaltung passt, wenn eine ihrer Nachrichten im Ordner passt.
    if (filter.senders) {
      const from = new Set<string>();
      for (const p of MailStore.parts(filter)) {
        for (const r of this.db.all(`SELECT DISTINCT thread_id FROM mail_messages WHERE ${p.where} AND lower(json_extract(sender, '$.address')) IN (SELECT value FROM json_each(?))`, [...p.values, JSON.stringify(filter.senders)])) from.add(str(r.thread_id));
        yield;
      }
      filter = { ...filter, threadIds: filter.threadIds ? filter.threadIds.filter((id) => from.has(id)) : [...from] };
    }
    if (!filter.terms?.length) return this.heads(filter, wanted);
    const { where, values } = MailStore.scope(filter);
    const { having, values: hv } = termHaving(filter.terms);
    values.push(...hv);
    const sql = `SELECT thread_id FROM mail_messages WHERE thread_id IN (SELECT value FROM json_each(?)) AND ${where} GROUP BY thread_id HAVING ${having.join(" AND ")}`;
    const found: string[] = [];
    let size = SEARCH_STEP;
    // Meist reicht der neueste Teil; erst danach die ganze Reihe.
    let candidates = this.heads(filter, SEARCH_FIRST), all = candidates.length < SEARCH_FIRST;
    yield;
    for (let at = 0; found.length < wanted;) {
      if (at >= candidates.length) {
        if (all) break;
        const done = new Set(candidates);
        candidates = this.heads(filter).filter((id) => !done.has(id));
        [at, all] = [0, true];
        yield;
        continue;
      }
      const part = candidates.slice(at, at + size), started = performance.now();
      const hits = new Set(this.db.all(sql, [JSON.stringify(part), ...values]).map((r) => str(r.thread_id)));
      found.push(...part.filter((id) => hits.has(id)));
      at += part.length;
      size = Math.min(1024, Math.max(16, Math.round((size * SEARCH_SLICE_MS) / Math.max(1, performance.now() - started))));
      yield;
    }
    return found.slice(0, wanted);
  }

  /** Die Nachrichten dieser Unterhaltungen in den Ordnern, in der Reihenfolge der Kennungen, je Unterhaltung älteste zuerst. */
  private groups(ids: readonly string[], filter: ThreadFilter): MessageRow[][] {
    if (!ids.length) return [];
    const { where, values } = MailStore.scope(filter);
    const groups = new Map<string, MessageRow[]>(ids.map((id) => [id, []]));
    for (const r of this.db.all(`SELECT ${MESSAGE_COLUMNS} FROM mail_messages WHERE thread_id IN (SELECT value FROM json_each(?)) AND ${where} ORDER BY date, uid`, [JSON.stringify(ids), ...values])) groups.get(str(r.thread_id))!.push(this.message(r));
    // Zwischen zwei Häppchen der Suche kann eine Unterhaltung verschwunden sein.
    return [...groups.values()].filter((rows) => rows.length > 0);
  }

  /** Unterhaltungen in den Ordnern, neueste zuerst: je Unterhaltung ihre Nachrichten dort, älteste zuerst. Eine mehr als `limit`, wenn es weitere gibt. */
  threads(filter: ThreadFilter): MessageRow[][] {
    const steps = this.findIds(filter);
    for (;;) { const s = steps.next(); if (s.done) return this.groups(s.value, filter); }
  }
  /** Wie `threads`, gibt den Server aber alle paar Millisekunden frei. Nach einem Abbruch wird nicht weitergesucht. */
  async findThreads(filter: ThreadFilter, signal?: AbortSignal): Promise<MessageRow[][]> {
    return this.groups(await this.find(filter, signal), filter);
  }
  /** Zahl der passenden Unterhaltungen, höchstens `limit + 1`. */
  async countThreads(filter: ThreadFilter): Promise<number> {
    return (await this.find(filter)).length;
  }
  private async find(filter: ThreadFilter, signal?: AbortSignal): Promise<string[]> {
    signal?.throwIfAborted();
    const steps = this.findIds(filter);
    for (let since = performance.now(); ;) {
      const s = steps.next();
      if (s.done) return s.value;
      if (performance.now() - since < SEARCH_SLICE_MS) continue;
      await new Promise((r) => setImmediate(r));
      signal?.throwIfAborted();
      since = performance.now();
    }
  }
  /** Welche dieser Nachrichten zu einer Suche passen, jede für sich. */
  matching(ids: readonly string[], terms: SearchQuery): string[] {
    if (!ids.length || !terms.length) return [];
    const { having, values } = termHaving(terms);
    return this.db.all(`SELECT id FROM mail_messages WHERE id IN (${ids.map(() => "?").join(", ")}) GROUP BY id HAVING ${having.join(" AND ")}`, [...ids, ...values]).map((r) => str(r.id));
  }
  /** Wie `threadMessages`, ohne die Inhalte zu lesen. */
  threadHeads(threadId: string): MessageRow[] {
    return this.db.all(`SELECT ${MESSAGE_COLUMNS} FROM mail_messages WHERE thread_id = ? ORDER BY date, uid`, [threadId]).map((r) => this.message(r));
  }
  /** Alle Nachrichten einer Unterhaltung in allen Ordnern, älteste zuerst, mit Inhalt (soweit gespeichert). */
  threadMessages(threadId: string): MessageRow[] {
    return this.db.all("SELECT * FROM mail_messages WHERE thread_id = ? ORDER BY date, uid", [threadId]).map((r) => this.withBody(r));
  }
}
