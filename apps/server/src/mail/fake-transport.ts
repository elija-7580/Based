// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: ein Postfach im Arbeitsspeicher statt IMAP/SMTP – für Tests des Dienstes und der Routen und für Oberflächen-
// Tests ohne Netz (`createApp({ mail: { transport: new FakeMailTransport() } })`). Verhält sich wie ein einfacher
// IMAP-Server mit UIDPLUS: Ordner, UIDs, Flags, Verschieben, Anhängen, „neue Mail“ für wartende Sitzungen.
import PostalMime from "postal-mime";
import { composeMail, messageIds, newMessageId } from "./message.js";
import { MailTransportError, type MailCredentials, type MailSession, type MailTransport, type OutgoingMail, type RemoteAddress, type RemoteEnvelope, type RemoteFolder, type RemoteFolderStatus, type EnvelopeRange, type RemoteSearch } from "./transport.js";

interface FakeMessage { uid: number; flags: Set<string>; raw: Buffer; envelope: Omit<RemoteEnvelope, "uid" | "flags">; }
interface FakeFolder { path: string; specialUse?: string | undefined; uidValidity: number; uidNext: number; messages: FakeMessage[] }

export interface FakeMailInput {
  from: string | RemoteAddress;
  to?: (string | RemoteAddress)[] | undefined;
  subject?: string | undefined;
  text?: string | undefined;
  messageId?: string | undefined;
  inReplyTo?: string | undefined;
  references?: string[] | undefined;
  date?: number | undefined;
  flags?: string[] | undefined;
  /** Unterhaltung laut Server (wie Gmail). */
  serverThreadId?: string | undefined;
}

const addr = (a: string | RemoteAddress): RemoteAddress => (typeof a === "string" ? { address: a } : a);

/** Ein Postfach auf dem gedachten Server. */
export class FakeMailbox {
  readonly folders = new Map<string, FakeFolder>();
  /** Was über SMTP hinausging. */
  readonly sent: OutgoingMail[] = [];
  private readonly watchers = new Set<{ path: string; notify: () => void }>();
  private validity = 1;

  constructor(readonly user: string, public password: string, folders: readonly (string | { path: string; specialUse?: string })[] = ["INBOX", { path: "Sent", specialUse: "\\Sent" }, { path: "Drafts", specialUse: "\\Drafts" }, { path: "Trash", specialUse: "\\Trash" }, { path: "Junk", specialUse: "\\Junk" }]) {
    for (const f of folders) this.addFolder(typeof f === "string" ? f : f.path, typeof f === "string" ? undefined : f.specialUse);
  }

  addFolder(path: string, specialUse?: string): FakeFolder {
    const f: FakeFolder = { path, specialUse, uidValidity: this.validity++, uidNext: 1, messages: [] };
    this.folders.set(path, f);
    return f;
  }

  folder(path: string): FakeFolder {
    const f = this.folders.get(path);
    if (!f) throw new MailTransportError("other", "imap");
    return f;
  }

  /** Alle UIDs des Ordners verfallen (wie nach einem Neuaufbau beim Anbieter). */
  resetValidity(path: string) {
    this.folder(path).uidValidity = this.validity++;
  }

  private changed(path: string) {
    for (const w of [...this.watchers]) if (w.path === path) w.notify();
  }

  watch(path: string, notify: () => void): () => void {
    const w = { path, notify };
    this.watchers.add(w);
    return () => { this.watchers.delete(w); };
  }

  /** Fertige Nachricht (RFC 822) in einen Ordner legen; wartende Sitzungen erfahren davon. Gibt die UID zurück. */
  async appendRaw(path: string, raw: Buffer, flags: readonly string[] = [], serverThreadId?: string): Promise<number> {
    const f = this.folder(path);
    const mail = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" });
    const list = (l: typeof mail.to): RemoteAddress[] => (l ?? []).flatMap((a) => (a.group ?? [a]).filter((x) => !!x.address).map((x) => (x.name ? { name: x.name, address: x.address! } : { address: x.address! })));
    const uid = f.uidNext++;
    f.messages.push({
      uid, flags: new Set(flags), raw,
      envelope: {
        date: mail.date ? Date.parse(mail.date) || 0 : 0,
        subject: mail.subject ?? "",
        from: list(mail.from ? [mail.from] : [])[0],
        to: list(mail.to), cc: list(mail.cc),
        messageId: messageIds(mail.messageId)[0], inReplyTo: messageIds(mail.inReplyTo)[0], references: messageIds(mail.references),
        serverThreadId,
        hasAttachments: mail.attachments.some((a) => a.disposition === "attachment" || (!a.related && !a.contentId)),
        preview: mail.text ? { text: mail.text.slice(0, 2048), html: false } : mail.html ? { text: mail.html.slice(0, 2048), html: true } : undefined,
      },
    });
    this.changed(path);
    return uid;
  }

  /** Eine einfache Textmail zustellen (Standard: in den Posteingang). */
  async deliver(mail: FakeMailInput, path = "INBOX"): Promise<number> {
    const from = addr(mail.from);
    const raw = await composeMail({
      from, to: (mail.to ?? [this.user]).map(addr), subject: mail.subject ?? "", text: mail.text ?? "",
      messageId: mail.messageId ?? newMessageId(from.address), date: new Date(mail.date ?? Date.now()),
      inReplyTo: mail.inReplyTo, references: mail.references,
    });
    return this.appendRaw(path, raw, mail.flags ?? [], mail.serverThreadId);
  }

  /** Auf dem Server löschen (ein anderes Gerät hat aufgeräumt). */
  expunge(path: string, uid: number) {
    const f = this.folder(path);
    f.messages = f.messages.filter((m) => m.uid !== uid);
    this.changed(path);
  }

  /** Flags auf dem Server ändern (ein anderes Gerät hat gelesen). */
  setFlags(path: string, uid: number, change: { add?: readonly string[] | undefined; remove?: readonly string[] | undefined }) {
    const m = this.folder(path).messages.find((x) => x.uid === uid);
    if (!m) return;
    for (const f of change.add ?? []) m.flags.add(f);
    for (const f of change.remove ?? []) m.flags.delete(f);
    this.changed(path);
  }
}

/** Was eine Probe scheitern lassen soll: Name des Schritts → Fehler (oder nichts). */
export type FakeFailure = (step: "connect" | "smtp" | "send" | "list" | "status" | "envelopes" | "search" | "flags" | "source" | "setFlags" | "move" | "append" | "create" | "rename" | "delete", user: string, path?: string) => MailTransportError | undefined;

export class FakeMailTransport implements MailTransport {
  readonly mailboxes = new Map<string, FakeMailbox>();
  /** Offene Sitzungen (zum Zählen und zum Abreißen). */
  readonly sessions = new Set<FakeSession>();
  connects = 0;
  /** Für Tests: einzelne Schritte scheitern lassen. */
  fail: FakeFailure | undefined;

  /** Postfach anlegen (Anmeldename = Adresse). */
  mailbox(user: string, password = "secret", folders?: ConstructorParameters<typeof FakeMailbox>[2]): FakeMailbox {
    let box = this.mailboxes.get(user);
    if (!box) { box = new FakeMailbox(user, password, folders); this.mailboxes.set(user, box); }
    return box;
  }

  private login(creds: MailCredentials, side: "imap" | "smtp"): FakeMailbox {
    const box = this.mailboxes.get(creds.user);
    if (!box || box.password !== creds.password) throw new MailTransportError("auth", side);
    return box;
  }

  async connect(creds: MailCredentials): Promise<MailSession> {
    this.connects++;
    const planned = this.fail?.("connect", creds.user);
    if (planned) throw planned;
    const session = new FakeSession(this.login(creds, "imap"), this);
    this.sessions.add(session);
    return session;
  }

  async verifySmtp(creds: MailCredentials): Promise<void> {
    const planned = this.fail?.("smtp", creds.user);
    if (planned) throw planned;
    this.login(creds, "smtp");
  }

  async sendMail(creds: MailCredentials, mail: OutgoingMail): Promise<void> {
    const planned = this.fail?.("send", creds.user);
    if (planned) throw planned;
    const box = this.login(creds, "smtp");
    box.sent.push(mail);
    // Zustellung an andere Postfächer dieses gedachten Servers
    for (const to of mail.to) {
      const target = this.mailboxes.get(to);
      if (target && target !== box) await target.appendRaw("INBOX", mail.raw);
    }
  }

  /** Alle Verbindungen reißen ab (Netz weg). */
  dropAll() {
    for (const s of [...this.sessions]) s.drop();
  }
}

class FakeSession implements MailSession {
  private readonly closeListeners: (() => void)[] = [];
  private readonly unwatch: (() => void)[] = [];
  private open = true;

  constructor(private readonly box: FakeMailbox, private readonly owner: FakeMailTransport) {}

  private step(name: Parameters<FakeFailure>[0], path?: string) {
    if (!this.open) throw new MailTransportError("network", "imap");
    const planned = this.owner.fail?.(name, this.box.user, path);
    if (planned) throw planned;
  }

  drop() {
    if (!this.open) return;
    this.release();
    for (const l of this.closeListeners) l();
  }

  private release() {
    this.open = false;
    this.owner.sessions.delete(this);
    for (const u of this.unwatch.splice(0)) u();
  }

  onClose(listener: () => void) { this.closeListeners.push(listener); }

  async listFolders(): Promise<RemoteFolder[]> {
    this.step("list");
    return [...this.box.folders.values()].map((f) => ({ path: f.path, name: f.path.split("/").pop()!, specialUse: f.specialUse, flags: [] }));
  }

  async status(path: string): Promise<RemoteFolderStatus> {
    this.step("status", path);
    const f = this.box.folder(path);
    return { uidValidity: String(f.uidValidity), uidNext: f.uidNext, total: f.messages.length, unread: f.messages.filter((m) => !m.flags.has("\\Seen")).length };
  }

  async search(path: string, criteria: readonly RemoteSearch[]): Promise<number[]> {
    this.step("search", path);
    const has = (hay: string, needle: string | undefined) => needle === undefined || hay.toLowerCase().includes(needle.toLowerCase());
    const people = (l: readonly RemoteAddress[]) => l.map((a) => `${a.name ?? ""} ${a.address}`).join(" ");
    return this.box.folder(path).messages.filter((m) => criteria.every((c) =>
      has(m.raw.toString("utf8"), c.text) && has(people(m.envelope.from ? [m.envelope.from] : []), c.from) && has(people([...m.envelope.to, ...m.envelope.cc]), c.to)
      && has(m.envelope.subject, c.subject) && (c.before === undefined || m.envelope.date < c.before) && (c.since === undefined || m.envelope.date >= c.since)
      && (c.unread === undefined || c.unread === !m.flags.has("\\Seen")) && (c.flagged === undefined || c.flagged === m.flags.has("\\Flagged"))
      && (c.answered === undefined || c.answered === m.flags.has("\\Answered")))).map((m) => m.uid);
  }

  async fetchEnvelopes(path: string, range: EnvelopeRange): Promise<RemoteEnvelope[]> {
    this.step("envelopes", path);
    const all = this.box.folder(path).messages;
    const picked = "newest" in range ? all.slice(-range.newest) : "fromUid" in range ? all.filter((m) => m.uid >= range.fromUid)
      : "uids" in range ? all.filter((m) => range.uids.includes(m.uid)) : all.filter((m) => m.uid < range.beforeUid).slice(-range.count);
    return picked.map((m) => ({ uid: m.uid, flags: [...m.flags], ...m.envelope }));
  }

  async fetchFlags(path: string, fromUid: number): Promise<{ uid: number; flags: string[] }[]> {
    this.step("flags", path);
    return this.box.folder(path).messages.filter((m) => m.uid >= fromUid).map((m) => ({ uid: m.uid, flags: [...m.flags] }));
  }

  async fetchSource(path: string, uid: number, validity?: string): Promise<Buffer | undefined> {
    this.step("source", path);
    if (validity && String(this.box.folder(path).uidValidity) !== validity) return undefined;
    return this.box.folder(path).messages.find((m) => m.uid === uid)?.raw;
  }

  async fetchSources(path: string, uids: readonly number[], validity: string | undefined, each: (uid: number, source: Buffer | MailTransportError) => Promise<void>, skipAbove = Infinity): Promise<void> {
    this.step("source", path);
    this.sameBox(path, validity);
    for (const m of this.box.folder(path).messages.filter((x) => uids.includes(x.uid) && x.raw.length <= skipAbove)) await each(m.uid, m.raw);
  }

  private sameBox(path: string, validity: string | undefined) {
    if (validity && String(this.box.folder(path).uidValidity) !== validity) throw new MailTransportError("other", "imap");
  }

  async setFlags(path: string, uids: readonly number[], change: { add?: readonly string[] | undefined; remove?: readonly string[] | undefined }, validity?: string): Promise<void> {
    this.step("setFlags", path);
    this.sameBox(path, validity);
    for (const m of this.box.folder(path).messages) {
      if (!uids.includes(m.uid)) continue;
      for (const f of change.add ?? []) m.flags.add(f);
      for (const f of change.remove ?? []) m.flags.delete(f);
    }
  }

  async move(path: string, uids: readonly number[], destination: string, validity?: string): Promise<Map<number, number> | undefined> {
    this.step("move", path);
    this.sameBox(path, validity);
    const from = this.box.folder(path), to = this.box.folder(destination);
    const map = new Map<number, number>();
    for (const m of from.messages.filter((x) => uids.includes(x.uid))) {
      const uid = to.uidNext++;
      to.messages.push({ ...m, uid, flags: new Set(m.flags) });
      map.set(m.uid, uid);
    }
    from.messages = from.messages.filter((m) => !map.has(m.uid));
    return map;
  }

  async hasMessageId(path: string, id: string): Promise<boolean> {
    this.step("envelopes", path);
    return this.box.folder(path).messages.some(m => m.envelope.messageId?.toLowerCase() === id.toLowerCase());
  }

  async append(path: string, raw: Buffer, flags: readonly string[]): Promise<{ uid?: number | undefined }> {
    this.step("append", path);
    return { uid: await this.box.appendRaw(path, raw, flags) };
  }

  async createFolder(path: string): Promise<void> {
    this.step("create", path);
    if (!this.box.folders.has(path)) this.box.addFolder(path);
  }
  async renameFolder(path: string, to: string): Promise<void> {
    this.step("rename", path);
    const f = this.box.folders.get(path);
    if (!f || this.box.folders.has(to)) throw new MailTransportError("other", "imap");
    this.box.folders.delete(path);
    this.box.folders.set(to, f);
  }
  async deleteFolder(path: string): Promise<void> {
    this.step("delete", path);
    if (!this.box.folders.delete(path)) throw new MailTransportError("other", "imap");
  }

  async watch(path: string, onChange: () => void): Promise<() => void> {
    const stop = this.box.watch(path, onChange);
    this.unwatch.push(stop);
    return stop;
  }

  async close(): Promise<void> {
    this.release();
  }
}
