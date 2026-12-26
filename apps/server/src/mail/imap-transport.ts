// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: der echte Transport – IMAP mit imapflow (MIT), SMTP mit nodemailer (MIT-0). Immer verschlüsselt: `secure`
// heißt TLS von Anfang an, sonst ist STARTTLS Pflicht (ohne bricht die Verbindung ab, statt im Klartext zu reden).
// Alles hat eine Zeitgrenze. Je Konto zwei IMAP-Verbindungen: eine für Befehle, eine, die im Posteingang wartet (IDLE);
// eine dritte öffnet der Dienst nur, wenn jemand eine Mail öffnet und die erste gerade lange beschäftigt ist.
// Die Bibliotheken schreiben nichts ins Protokoll (`logger: false`) – dort stünden Adressen und Betreffs.
import type { ConnectionOptions } from "node:tls";
import { TextDecoder } from "node:util";
// Nur Typen: imapflow und nodemailer (rund 30 MB im Speicher) lädt erst die erste Verbindung.
import type { ImapFlow, FetchMessageObject, MessageAddressObject, MessageStructureObject } from "imapflow";
import { messageIds } from "./message.js";
import { type EnvelopeRange, type RemoteSearch, MailTransportError, type MailCredentials, type MailFailure, type MailSession, type MailTransport, type OutgoingMail, type RemoteAddress, type RemoteEnvelope, type RemoteFolder, type RemoteFolderStatus } from "./transport.js";

export interface ImapSmtpOptions {
  /** Zusätzliche TLS-Angaben (Tests: eigene Zertifikate). Standard: Zertifikate werden geprüft, mindestens TLS 1.2. */
  tls?: ConnectionOptions | undefined;
  /** Zeitgrenze für Verbindungsaufbau und Begrüßung (Standard 15 s). */
  connectTimeoutMs?: number | undefined;
  /** Zeitgrenze ohne Antwort auf einen Befehl (Standard 60 s). */
  commandTimeoutMs?: number | undefined;
  /** Größte Nachricht, die ganz geholt wird (Standard 25 MiB). */
  maxMessageBytes?: number | undefined;
}

const PREVIEW_BYTES = 2048;

const TLS_CODES = /^(ERR_SSL_|ERR_TLS_|CERT_|DEPTH_ZERO_|UNABLE_TO_|SELF_SIGNED_|EPROTO$|ETLS$|HOSTNAME_MISMATCH|ERR_OSSL_)/;

/** Fehler von imapflow, nodemailer oder Node einordnen. Die Meldung des Fehlers wird nicht übernommen (kann Adressen enthalten). */
export function classifyError(e: unknown, side: "imap" | "smtp"): MailTransportError {
  if (e instanceof MailTransportError) return e;
  const err = (e ?? {}) as { code?: unknown; message?: unknown; authenticationFailed?: unknown; serverResponseCode?: unknown; responseCode?: unknown; cause?: unknown; command?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  const message = typeof err.message === "string" ? err.message : "";
  const inner = err.cause && typeof err.cause === "object" ? String((err.cause as { code?: unknown }).code ?? "") : "";
  let kind: MailFailure = "other";
  if (err.authenticationFailed === true || code === "EAUTH" || err.serverResponseCode === "AUTHENTICATIONFAILED" || err.responseCode === 535 || err.responseCode === 534) kind = "auth";
  else if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EDNS" || inner === "ENOTFOUND") kind = "host";
  else if (code === "ECONNREFUSED" || inner === "ECONNREFUSED" || /ECONNREFUSED/.test(message)) kind = "refused";
  else if (TLS_CODES.test(code) || TLS_CODES.test(inner) || /STARTTLS|certificate|wrong version number|self.signed|SSL routines/i.test(message)) kind = "tls";
  else if (code === "ETIMEDOUT" || code === "CONNECT_TIMEOUT" || code === "GREETING_TIMEOUT" || code === "UPGRADE_TIMEOUT" || code === "ETIMEOUT" || /timed? ?out/i.test(message)) kind = "timeout";
  else if (code === "ECONNRESET" || code === "EPIPE" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "ECONNECTION" || code === "ESOCKET" || code === "NoConnection" || code === "EConnectionClosed" || code === "StateLogout" || code === "ClosedAfterConnectText" || code === "ClosedAfterConnectTLS") kind = "network";
  else if (side === "smtp" && (code === "EENVELOPE" || code === "EMESSAGE" || (typeof err.responseCode === "number" && err.responseCode >= 400))) kind = "rejected";
  const out = new MailTransportError(kind, side);
  // Die Antwort des Servers bestimmt nur die Art; ihr Wortlaut wird nie übernommen (er kann Adressen enthalten).
  const said = `${typeof (err as { response?: unknown }).response === "string" ? (err as { response: string }).response : ""} ${message}`;
  const smtpCode = typeof err.responseCode === "number" ? err.responseCode : Number(/\b([45]\d\d)[ -]/.exec(said)?.[1] ?? 0);
  if (kind === "rejected") {
    if (/\b5\.3\.4\b|too (large|big)|size limit|exceeds? .*size|message size/i.test(said)) out.reason = "too-large";
    else if (/\b[45]\.2\.2\b|mailbox (is )?full|over ?quota|quota exceeded|exceeded .*(storage|quota)|insufficient .*storage/i.test(said) || smtpCode === 552 || smtpCode === 452) out.reason = "mailbox-full";
    else if (/\b5\.1\.[1236]\b|user unknown|unknown user|no such (user|mailbox|recipient)|does ?n[o']t exist|recipient (address )?rejected|mailbox unavailable|mailbox not found/i.test(said) || smtpCode === 550 || smtpCode === 551 || smtpCode === 553) out.reason = "unknown-recipient";
    else if (smtpCode >= 400 && smtpCode < 500) out.reason = "temporary";
    const rejected = (err as { rejected?: unknown }).rejected;
    if (Array.isArray(rejected)) {
      const list = rejected.filter((r): r is string => typeof r === "string" && /^[^\s<>]+@[^\s<>]+$/.test(r));
      if (list.length && list.length <= 3) out.recipients = list;
    }
  } else if (side === "imap" && kind === "other" && (err.serverResponseCode === "OVERQUOTA" || /OVERQUOTA|quota (exceeded|limit)|over ?quota|mailbox (is )?full/i.test(`${said} ${typeof (err as { responseText?: unknown }).responseText === "string" ? (err as { responseText: string }).responseText : ""}`))) {
    out.reason = "own-quota";
  }
  return out;
}

const addressList = (list: readonly MessageAddressObject[] | undefined): RemoteAddress[] =>
  (list ?? []).filter((a) => !!a.address).map((a) => (a.name ? { name: a.name, address: a.address! } : { address: a.address! }));

const isAttachmentNode = (n: MessageStructureObject) => {
  if (n.childNodes?.length) return false;
  if (n.disposition?.toLowerCase() === "attachment") return true;
  const named = !!(n.dispositionParameters?.filename || n.parameters?.name);
  return named && !n.type.toLowerCase().startsWith("text/") && !(n.id && n.disposition?.toLowerCase() === "inline");
};

/** Im Aufbau der Nachricht: gibt es Anhänge, und welcher Teil ist der Text für die Vorschau? */
export function inspectStructure(root: MessageStructureObject | undefined): { hasAttachments: boolean; text?: { part: string; html: boolean; encoding: string; charset: string } } {
  let hasAttachments = false;
  let plain: MessageStructureObject | undefined, html: MessageStructureObject | undefined;
  const walk = (n: MessageStructureObject) => {
    if (isAttachmentNode(n)) { hasAttachments = true; return; }
    const type = n.type.toLowerCase();
    if (type === "text/plain" && !plain) plain = n;
    else if (type === "text/html" && !html) html = n;
    for (const c of n.childNodes ?? []) walk(c);
  };
  if (root) walk(root);
  const chosen = plain ?? html;
  if (!chosen) return { hasAttachments };
  return { hasAttachments, text: { part: chosen.part ?? "1", html: chosen === html && !plain, encoding: (chosen.encoding ?? "7bit").toLowerCase(), charset: (chosen.parameters?.charset ?? "utf-8").toLowerCase() } };
}

/** Den Anfang eines Textteils lesbar machen (er ist mitten im Zeichenstrom abgeschnitten). */
export function decodePreview(bytes: Buffer, encoding: string, charset: string): string {
  let raw: Buffer = bytes;
  if (encoding === "base64") {
    const clean = bytes.toString("latin1").replace(/[^A-Za-z0-9+/]/g, "");
    raw = Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), "base64");
  } else if (encoding === "quoted-printable") {
    const text = bytes.toString("latin1").replace(/=\r?\n/g, "").replace(/=[0-9A-F]?$/i, "");
    raw = Buffer.from(text.replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1");
  }
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(charset === "us-ascii" || charset === "ascii" ? "utf-8" : charset); } catch { decoder = new TextDecoder("utf-8"); }
  return decoder.decode(raw).replace(/�+$/, "");
}

function envelopeOf(m: FetchMessageObject): RemoteEnvelope {
  const env = m.envelope ?? {};
  const structure = inspectStructure(m.bodyStructure);
  const stamp = (v: Date | string | undefined) => { const t = v instanceof Date ? v.getTime() : v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : undefined; };
  return {
    uid: m.uid,
    flags: [...(m.flags ?? [])],
    receivedAt: stamp(m.internalDate),
    date: stamp(env.date) ?? stamp(m.internalDate) ?? 0,
    subject: env.subject ?? "",
    from: addressList(env.from)[0],
    to: addressList(env.to),
    cc: addressList(env.cc),
    messageId: messageIds(env.messageId)[0] ?? (env.messageId ? `<${env.messageId.trim()}>` : undefined),
    inReplyTo: messageIds(env.inReplyTo)[0],
    references: messageIds(m.headers?.toString("latin1").replace(/\r?\n[ \t]+/g, " ")),
    serverThreadId: m.threadId || undefined,
    hasAttachments: structure.hasAttachments,
  };
}

/** Bedingungen zusammenlegen, solange kein Feld doppelt vorkommt: eine Abfrage statt einer je Bedingung. */
export function mergeCriteria(criteria: readonly RemoteSearch[]): RemoteSearch[] {
  const out: RemoteSearch[] = [];
  for (const c of criteria) {
    const free = out.find((o) => !(Object.keys(c) as (keyof RemoteSearch)[]).some((k) => c[k] !== undefined && o[k] !== undefined));
    if (free) Object.assign(free, Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)));
    else out.push({ ...c });
  }
  return out;
}

class ImapSession implements MailSession {
  private idler: ImapFlow | undefined;
  private readonly closeListeners: (() => void)[] = [];
  private closedByUs = false;
  private dead = false;
  private noModseq = false;

  /** Pause, bevor nach einem Abbruch der wartenden Verbindung neu gewartet wird. */
  private readonly rearmMs = 30_000;

  constructor(private readonly client: ImapFlow, private readonly make: (idle: boolean) => Promise<ImapFlow>, private readonly maxMessageBytes: number) {
    client.on("error", () => undefined);
    client.on("close", () => this.dropped());
  }

  private dropped() {
    if (this.dead) return;
    this.dead = true;
    if (!this.closedByUs) for (const l of this.closeListeners) { try { l(); } catch { /* weiter */ } }
  }

  onClose(listener: () => void) { this.closeListeners.push(listener); }

  private async guard<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      throw classifyError(e, "imap");
    }
  }

  private async inBox<T>(path: string, f: () => Promise<T>): Promise<T> {
    return this.guard(async () => {
      const lock = await this.client.getMailboxLock(path);
      try { return await f(); } finally { lock.release(); }
    });
  }

  listFolders(): Promise<RemoteFolder[]> {
    return this.guard(async () => (await this.client.list()).map((f) => ({ path: f.path, name: f.name, specialUse: f.specialUse || undefined, flags: [...f.flags] })));
  }

  status(path: string): Promise<RemoteFolderStatus> {
    return this.guard(async () => {
      const query = { messages: true, uidNext: true, uidValidity: true, unseen: true };
      let s = await this.client.status(path, { ...query, highestModseq: !this.noModseq });
      // Manche Server führen CONDSTORE auf, kennen es hier aber nicht: dann ohne die Änderungsnummer.
      if (!s && !this.noModseq && this.client.usable) {
        s = await this.client.status(path, query);
        this.noModseq = !!s;
      }
      if (!s) throw new MailTransportError("other", "imap");
      return { uidValidity: String(s.uidValidity ?? ""), uidNext: s.uidNext ?? 0, total: s.messages ?? 0, unread: s.unseen ?? 0, ...(s.highestModseq ? { modseq: String(s.highestModseq) } : {}) };
    });
  }

  search(path: string, criteria: readonly RemoteSearch[]): Promise<number[]> {
    return this.inBox(path, async () => {
      if (!this.client.mailbox || this.client.mailbox.exists === 0) return [];
      // Verschiedene Felder in einer Abfrage (IMAP verknüpft sie mit UND); dasselbe Feld mehrfach – zwei Wörter – einzeln
      // und dann die Schnittmenge.
      let hits: Set<number> | undefined;
      for (const c of mergeCriteria(criteria)) {
        const found = await this.client.search({
          ...(c.text ? { text: c.text } : {}), ...(c.from ? { from: c.from } : {}), ...(c.to ? { to: c.to } : {}), ...(c.subject ? { subject: c.subject } : {}),
          ...(c.before !== undefined ? { before: new Date(c.before) } : {}), ...(c.since !== undefined ? { since: new Date(c.since) } : {}),
          ...(c.unread !== undefined ? { seen: !c.unread } : {}), ...(c.flagged !== undefined ? { flagged: c.flagged } : {}), ...(c.answered !== undefined ? { answered: c.answered } : {}),
        }, { uid: true });
        if (!Array.isArray(found)) throw new MailTransportError("other", "imap");
        const prior: Set<number> | undefined = hits;
        hits = new Set(prior ? found.filter((uid) => prior.has(uid)) : found);
        if (hits.size === 0) break;
      }
      return [...(hits ?? [])].sort((a, b) => a - b);
    });
  }

  fetchEnvelopes(path: string, range: EnvelopeRange): Promise<RemoteEnvelope[]> {
    return this.inBox(path, async () => {
      const box = this.client.mailbox;
      const exists = box ? box.exists : 0;
      if (exists === 0) return [];
      const query = { uid: true, flags: true, envelope: true, internalDate: true, bodyStructure: true, threadId: true, headers: ["references"] };
      // Der Text für die Vorschau steht fast immer in Teil 1: gleich mitholen, das spart den zweiten Abruf. Lehnt der
      // Server das ab, kommen die Köpfe ohne ihn.
      const headers = async (which: string, options: { uid?: boolean } = {}) => {
        try {
          return await this.client.fetchAll(which, { ...query, bodyParts: [{ key: "1", start: 0, maxLength: PREVIEW_BYTES }] }, { ...options });
        } catch (e) {
          if (classifyError(e, "imap").kind !== "other" || !this.client.usable) throw e;
          return this.client.fetchAll(which, query, { ...options });
        }
      };
      let raw: FetchMessageObject[];
      if ("newest" in range) raw = await headers(`${Math.max(1, exists - range.newest + 1)}:*`);
      else if ("fromUid" in range) raw = await headers(`${range.fromUid}:*`, { uid: true });
      else {
        raw = [];
        if ("uids" in range) for (let i = 0; i < range.uids.length; i += 200) raw.push(...await headers(range.uids.slice(i, i + 200).join(","), { uid: true }));
        else {
          if (range.beforeUid <= 1) return [];
          const older = await this.client.search({ uid: `1:${range.beforeUid - 1}` }, { uid: true });
          if (!Array.isArray(older)) throw new MailTransportError("other", "imap");
          // Lückenlos die höchsten: als Bereich in einem Abruf statt als lange Liste.
          const uids = older.sort((a, b) => a - b).slice(-range.count);
          if (uids.length) raw = await headers(`${uids[0]!}:${uids.at(-1)!}`, { uid: true });
        }
      }
      const out = new Map<number, RemoteEnvelope>();
      // Vorschau aus einem anderen Teil: der Anfang des Textteils; Nachrichten mit demselben Teil in einem Abruf.
      const byPart = new Map<string, { uid: number; html: boolean; encoding: string; charset: string }[]>();
      for (const m of raw) {
        out.set(m.uid, envelopeOf(m));
        const text = inspectStructure(m.bodyStructure).text;
        if (!text) continue;
        if (text.part === "1" && m.bodyParts) {
          const bytes = [...m.bodyParts.values()][0];
          if (bytes) out.get(m.uid)!.preview = { text: decodePreview(bytes, text.encoding, text.charset), html: text.html };
          continue;
        }
        const list = byPart.get(text.part) ?? [];
        list.push({ uid: m.uid, html: text.html, encoding: text.encoding, charset: text.charset });
        byPart.set(text.part, list);
      }
      for (const [part, list] of byPart) {
        const info = new Map(list.map((x) => [x.uid, x]));
        for (let i = 0; i < list.length; i += 200) {
          const uids = list.slice(i, i + 200).map((x) => x.uid);
          const parts = await this.client.fetchAll(uids, { uid: true, bodyParts: [{ key: part, start: 0, maxLength: PREVIEW_BYTES }] }, { uid: true }).catch(() => [] as FetchMessageObject[]);
          for (const p of parts) {
            const bytes = p.bodyParts ? [...p.bodyParts.values()][0] : undefined;
            const meta = info.get(p.uid), env = out.get(p.uid);
            if (!bytes || !meta || !env) continue;
            env.preview = { text: decodePreview(bytes, meta.encoding, meta.charset), html: meta.html };
          }
        }
      }
      return [...out.values()].sort((a, b) => a.uid - b.uid);
    });
  }

  fetchFlags(path: string, fromUid: number): Promise<{ uid: number; flags: string[] }[]> {
    return this.inBox(path, async () => {
      if (!this.client.mailbox || this.client.mailbox.exists === 0) return [];
      return (await this.client.fetchAll(`${fromUid}:*`, { uid: true, flags: true }, { uid: true })).map((m) => ({ uid: m.uid, flags: [...(m.flags ?? [])] }));
    });
  }

  fetchSource(path: string, uid: number, validity?: string): Promise<Buffer | undefined> {
    return this.inBox(path, async () => {
      const mailbox = this.client.mailbox;
      if (validity && (!mailbox || mailbox.uidValidity.toString() !== validity)) return undefined;
      const m = await this.client.fetchOne(String(uid), { uid: true, size: true, source: { maxLength: this.maxMessageBytes + 1 } }, { uid: true });
      if (m && m.source && (m.source.length > this.maxMessageBytes || (m.size ?? 0) > m.source.length)) {
        throw new MailTransportError("oversize", "imap");
      }
      return m && m.source ? m.source : undefined;
    });
  }

  fetchSources(path: string, uids: readonly number[], validity: string | undefined, each: (uid: number, source: Buffer | MailTransportError) => Promise<void>, skipAbove?: number): Promise<void> {
    return this.inBox(path, async () => {
      this.sameBox(validity);
      let wanted = [...uids];
      if (skipAbove !== undefined) {
        const sizes = await this.client.fetchAll(wanted.join(","), { uid: true, size: true }, { uid: true });
        wanted = sizes.filter((m) => (m.size ?? Infinity) <= skipAbove).map((m) => m.uid);
      }
      if (!wanted.length) return;
      for await (const m of this.client.fetch(wanted.join(","), { uid: true, size: true, source: { maxLength: this.maxMessageBytes + 1 } }, { uid: true })) {

        // Zwischendurch melden manche Server nur geänderte Flags: ohne Inhalt ist das keine Antwort.
        if (!m.source || !wanted.includes(m.uid)) continue;
        await each(m.uid, m.source.length > this.maxMessageBytes || (m.size ?? 0) > m.source.length ? new MailTransportError("oversize", "imap") : m.source);
      }
    });
  }

  /** Gelten die UIDs noch, die der Aufrufer kennt? */
  private sameBox(validity: string | undefined) {
    const box = this.client.mailbox;
    if (validity && (!box || box.uidValidity.toString() !== validity)) throw new MailTransportError("other", "imap");
  }

  gmailLabels(path: string, uids: readonly number[], validity: string, change?: { label: string; add: boolean }): Promise<string[][]> {
    return this.inBox(path, async () => {
      const box = this.client.mailbox;
      if (!box || box.uidValidity.toString() !== validity || !this.client.capabilities.has("X-GM-EXT-1")) {
        throw new MailTransportError("other", "imap");
      }
      const messages = await this.client.fetchAll([...uids], { uid: true, labels: true }, { uid: true });
      if (messages.length !== uids.length || messages.some(m => !m.labels)) throw new MailTransportError("other", "imap");
      // A removed label can also be the selected mailbox, so its UIDs can disappear on STORE.
      if (change) {
        const options = { uid: true, useLabels: true };
        const ok = change.add ? await this.client.messageFlagsAdd([...uids], [change.label], options)
          : await this.client.messageFlagsRemove([...uids], [change.label], options);
        if (!ok) throw new MailTransportError("other", "imap");
        for (const { labels } of messages) {
          if (change.add) labels!.add(change.label);
          else labels!.delete(change.label);
        }
      }
      return messages.map(m => [...m.labels!]);
    });
  }

  setFlags(path: string, uids: readonly number[], change: { add?: readonly string[] | undefined; remove?: readonly string[] | undefined }, validity?: string): Promise<void> {
    return this.inBox(path, async () => {
      this.sameBox(validity);
      if (change.add?.length) await this.client.messageFlagsAdd([...uids], [...change.add], { uid: true });
      if (change.remove?.length) await this.client.messageFlagsRemove([...uids], [...change.remove], { uid: true });
    });
  }

  move(path: string, uids: readonly number[], destination: string, validity?: string): Promise<Map<number, number> | undefined> {
    return this.inBox(path, async () => {
      this.sameBox(validity);
      const r = await this.client.messageMove([...uids], destination, { uid: true });
      if (!r) throw new MailTransportError("other", "imap");
      return r.uidMap && r.uidMap.size > 0 ? r.uidMap : undefined;
    });
  }

  hasMessageId(path: string, id: string): Promise<boolean> {
    return this.inBox(path, async () => {
      const found = await this.client.search({ header: { "Message-ID": id } }, { uid: true });
      if (!Array.isArray(found)) throw new MailTransportError("other", "imap");
      return found.length > 0;
    });
  }

  append(path: string, raw: Buffer, flags: readonly string[]): Promise<{ uid?: number | undefined }> {
    return this.guard(async () => {
      const r = await this.client.append(path, raw, [...flags]);
      if (!r) throw new MailTransportError("other", "imap");
      return { uid: r.uid };
    });
  }

  createFolder(path: string): Promise<void> {
    return this.guard(async () => { await this.client.mailboxCreate(path); });
  }
  renameFolder(path: string, to: string): Promise<void> {
    return this.guard(async () => { await this.client.mailboxRename(path, to); });
  }
  deleteFolder(path: string): Promise<void> {
    return this.guard(async () => { await this.client.mailboxDelete(path); });
  }

  async watch(path: string, onChange: () => void): Promise<() => void> {
    // Eigene Verbindung: sie bleibt im Ordner und im IDLE, während die andere Befehle ausführt.
    let active = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const arm = async (): Promise<void> => {
      const idler = await this.make(true).catch(() => undefined);
      if (!idler || !active || this.dead || this.closedByUs) return;
      idler.on("error", () => undefined);
      try {
        await idler.connect();
        await idler.mailboxOpen(path, { readOnly: true });
      } catch {
        // Ohne zweite Verbindung (Grenze des Anbieters) bleibt das regelmäßige Nachfragen des Dienstes.
        try { idler.close(); } catch { /* schon zu */ }
        return;
      }
      if (!active || this.dead || this.closedByUs) { void end(idler); return; }
      this.idler = idler;
      idler.on("exists", onChange);
      idler.on("expunge", onChange);
      idler.on("flags", onChange);
      // Fällt nur die wartende Verbindung weg, bleibt die Sitzung: einmal nachsehen lassen und später neu warten.
      idler.on("close", () => {
        if (this.idler !== idler) return;
        this.idler = undefined;
        if (!active || this.dead || this.closedByUs) return;
        onChange();
        again = setTimeout(() => { again = undefined; if (active && !this.dead && !this.closedByUs) void arm(); }, this.rearmMs);
        again.unref?.();
      });
    };
    await arm();
    return () => {
      active = false;
      if (again) clearTimeout(again);
      const idler = this.idler;
      this.idler = undefined;
      if (idler) { idler.removeAllListeners("exists").removeAllListeners("expunge").removeAllListeners("flags"); void end(idler); }
    };
  }

  async close(): Promise<void> {
    this.closedByUs = true;
    const idler = this.idler;
    this.idler = undefined;
    await Promise.all([end(this.client), idler ? end(idler) : undefined]);
  }
}

/** Höflich abmelden, aber nicht darauf warten müssen. */
async function end(client: ImapFlow): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([client.logout(), new Promise<void>((r) => { timer = setTimeout(r, 2_000); timer.unref?.(); })]);
  } catch { /* war schon zu */ }
  if (timer) clearTimeout(timer);
  try { client.close(); } catch { /* schon zu */ }
}

/** Der Transport für echte Postfächer. */
export function createImapSmtpTransport(opts: ImapSmtpOptions = {}): MailTransport {
  const connectTimeout = opts.connectTimeoutMs ?? 15_000;
  const commandTimeout = opts.commandTimeoutMs ?? 60_000;
  const tls: ConnectionOptions = { minVersion: "TLSv1.2", ...(opts.tls ?? {}) };
  const imap = async (creds: MailCredentials, idle: boolean) => new (await import("imapflow")).ImapFlow({
    host: creds.imap.host,
    port: creds.imap.port,
    secure: creds.imap.secure,
    // Ohne TLS von Anfang an ist STARTTLS Pflicht – kann der Server es nicht, scheitert die Verbindung.
    ...(creds.imap.secure ? {} : { doSTARTTLS: true }),
    auth: creds.accessToken ? { user: creds.user, accessToken: await creds.accessToken() }
      : { user: creds.user, pass: creds.password },
    tls,
    logger: false,
    emitLogs: false,
    clientInfo: { name: "Based" },
    connectionTimeout: connectTimeout,
    greetingTimeout: connectTimeout,
    // Die wartende Verbindung schweigt bis zu 5 Minuten (dann erneuert imapflow das IDLE); die andere führt nur Befehle aus.
    socketTimeout: idle ? 10 * 60_000 : Math.max(commandTimeout, 5 * 60_000),
    // Die wartende Verbindung führt sonst nichts aus: gleich ins IDLE (imapflow wartet sonst 15 s).
    ...(idle ? { maxIdleTime: 5 * 60_000, autoIdleDelay: 500 } : { disableAutoIdle: true }),
  });
  const smtp = async (creds: MailCredentials) => (await import("nodemailer")).createTransport({
    host: creds.smtp.host,
    port: creds.smtp.port,
    secure: creds.smtp.secure,
    ...(creds.smtp.secure ? {} : { requireTLS: true }),
    auth: creds.accessToken ? { type: "OAuth2", user: creds.user, accessToken: await creds.accessToken() }
      : { user: creds.user, pass: creds.password },
    tls,
    connectionTimeout: connectTimeout,
    greetingTimeout: connectTimeout,
    dnsTimeout: connectTimeout,
    socketTimeout: commandTimeout,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async connect(creds) {
      const client = await imap(creds, false);
      // Vor `connect` anmelden: ein Fehler-Ereignis ohne Zuhörer würde den Prozess beenden.
      client.on("error", () => undefined);
      try {
        await client.connect();
      } catch (e) {
        try { client.close(); } catch { /* schon zu */ }
        throw classifyError(e, "imap");
      }
      return new ImapSession(client, (idle) => imap(creds, idle), opts.maxMessageBytes ?? 25 << 20);
    },
    async verifySmtp(creds) {
      const t = await smtp(creds);
      try {
        await t.verify();
      } catch (e) {
        throw classifyError(e, "smtp");
      } finally {
        t.close();
      }
    },
    async sendMail(creds, mail: OutgoingMail) {
      const t = await smtp(creds);
      try {
        const info = await t.sendMail({ envelope: { from: mail.from, to: mail.to }, raw: mail.raw }) as { rejected?: unknown };
        return { rejected: Array.isArray(info.rejected) ? info.rejected.map((r: unknown) => (typeof r === "string" ? r : String((r as { address?: unknown }).address ?? ""))).filter(Boolean) : [] };
      } catch (e) {
        throw classifyError(e, "smtp");
      } finally {
        t.close();
      }
    },
  };
}
