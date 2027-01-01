// Echtzeit-Text (BSD-158, BSD-220, ADR 0016 E7): Hocuspocus (Yjs) unter `GET /collab` (WebSocket). Ein Y.Doc je Seite,
// Dokumentname `text:<id>`, Y.Map „texts“ mit einem Y.Text je Textblock (TextSession aus @based/editor/headless).
// Der Server leitet Yjs-Updates zwischen Geräten weiter und speichert den Zustand in SQLite (eigene Datei neben dem
// Workspace, das Workspace-Format bleibt unverändert).
// BSD-220: Der Server ist die Brücke Y.Doc ↔ Records: Beim ersten Laden füllt er das Y.Doc aus den Records (nur der
// Server füllt – zwei Geräte, die jeweils selbst füllten, hätten doppelten Inhalt), markiert es mit `based.origin =
// "server"` und schreibt Y-Änderungen der Geräte als Records (Sync v2 → Swift-Client). Record-Änderungen von außen
// (Sync-Push, MCP) übernimmt er per Diff ins Y.Doc; die Geräte bekommen sie über Yjs.
// BSD-407 Teil 4c: Die alten Seiten-Dokumente `page:<id>` (BlockNote/y-prosemirror) nimmt der Server nicht mehr an –
// seit 15.11. gibt es keinen Client mehr dafür. Ihr Inhalt steht in den Records (die alte Brücke schrieb jede Änderung
// nach 120 ms und beim Entladen, und beim Laden gewannen ohnehin die Records); die gespeicherten Y-Zustände bleiben in
// der Datenbank unangetastet.
// Eingeladene (27.12.2026, Elijá: „Ja, alle auf der Seite“): Wer eine Seite über eine Freigabe sieht, hängt am selben
// Dokument, wer nur lesen darf, nur lesend. Rechte prüft `share.ts` je Seite: beim Verbinden, vor jeder Nachricht und
// sofort, wenn sich Freigabe, Konto, Ort oder Papierkorb ändern (`recheck`). Namen von Gästen setzt der Server.
// Auth: Bearer-Token im Hocuspocus-Auth-Nachricht (Provider-Option `token`), nie in der URL.
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { Hocuspocus, type Connection, type Document } from "@hocuspocus/server";
import { isPageLike, safeParseRecordOfKind, StoreReadOnlyError, type Block, type Stamp, type WireRecord, type WorkspaceStore } from "@based/core";
import { TEXT_STORE_ORIGIN, TextSession } from "@based/editor/headless";
import type { SqlDatabase } from "@based/sync";
import { allowUpgrade } from "./http-policy.js";
import { WebSocketServer, type WebSocket } from "ws";
import * as Y from "yjs";
import { AuthGuard, clientAddress } from "./auth-guard.js";
import type { Logger } from "./log.js";
import { requestURL, tokenEquals } from "./router.js";

export const COLLAB_PATH = "/collab";
/** Interner Header: Adresse des Clients für `onAuthenticate` (setzt nur `connect`). */
const CLIENT_HEADER = "x-based-client";
/** Alte Seiten-Dokumente (BlockNote) – abgewiesen seit BSD-407 Teil 4c. */
export const DOC_PREFIX = "page:";
export const RETIRED_DOC_MESSAGE = "This page document format is no longer supported. Update Based.";
/** ADR 0016 (E7): Dokumente des neuen Block-Editors – ein Y.Text je Textblock (TextSession), Name `text:<seite>`. */
export const TEXT_DOC_PREFIX = "text:";
/** Größte WebSocket-Nachricht (ein Yjs-Update). */
export const MAX_MESSAGE = 16 << 20;
/** So viel wartet höchstens auf einen Leser, der nichts abnimmt (wie beim Terminal). Über der größten Nachricht. */
export const COLLAB_BACKLOG_BYTES = 32 << 20;
/** Y.Map mit Metadaten im Dokument; `origin: "server"` = vom Server aus den Records gefüllt (Abstammung). */
export const META_MAP = "based";
export const META_ORIGIN = "origin";

/** Y-Zustände je Dokument (`yjs_documents(name, state, updated)`). */
export class YStateStore {
  constructor(readonly db: SqlDatabase) {
    db.exec("CREATE TABLE IF NOT EXISTS yjs_documents (name TEXT PRIMARY KEY, state BLOB NOT NULL, updated REAL NOT NULL)");
  }
  load(name: string): Uint8Array | undefined {
    const v = this.db.all("SELECT state FROM yjs_documents WHERE name = ?", [name])[0]?.state;
    return v instanceof Uint8Array ? v : undefined;
  }
  save(name: string, state: Uint8Array) {
    this.db.run("INSERT OR REPLACE INTO yjs_documents(name, state, updated) VALUES(?, ?, ?)", [name, state, Date.now() / 1000]);
  }
  /** Dokumente mit diesem Anfang, die seit `before` (Sekunden) niemand geschrieben hat. */
  namesBefore(prefix: string, before: number): string[] {
    return this.db.all("SELECT name FROM yjs_documents WHERE substr(name, 1, ?) = ? AND updated < ?", [prefix.length, prefix, before]).map((r) => String(r.name));
  }
  remove(name: string) {
    this.db.run("DELETE FROM yjs_documents WHERE name = ?", [name]);
  }
}

/** `who` unterscheidet Gäste (`ShareService.who`), `name` sehen die anderen auf der Seite. */
export interface GuestAccess { who: string; name: string; write: boolean }

/** Bleibt an der Verbindung. `guest` fehlt beim Besitzer und seinen Geräten. */
interface Context { page: string; token: string; guest?: GuestAccess }
const contextOf = (c: Connection | undefined) => c?.context as Context | undefined;
const whoOf = (c: Connection | undefined) => contextOf(c)?.guest?.who;

/** So oft endet eine offene Verbindung, deren Link abgelaufen ist, auch ohne dass jemand etwas tut. */
const EXPIRY_MS = 15_000;
/**
 * Jedes Schreiben sichert den ganzen Y-Zustand der Seite und weckt jedes verbundene Gerät zu einem Abgleich. Den Text
 * selbst haben die anderen auf der Seite längst über Yjs; vor jedem Abgleich schreibt `flush`, was noch aussteht.
 */
const MATERIALIZE_GAP_MS = 1000;
/** So oft wird versucht, ein Dokument zu speichern, bei dem es zuletzt nicht ging (Platte voll). */
const UNSAVED_RETRY_MS = 5000;

/** Der Zustand eines Dokuments ließ sich nicht speichern. */
class NotSavedError extends Error {
  constructor(cause: unknown) {
    super("collab state not saved", { cause });
    this.name = "NotSavedError";
  }
}

export interface CollabOptions {
  store: WorkspaceStore;
  states: YStateStore;
  token: string;
  log: Logger;
  /** Speichern nach so vielen ms Ruhe (Standard 2 s), spätestens nach maxDebounce (10 s). */
  debounce?: number;
  /** Sammelzeit, bevor Y-Änderungen der Geräte als Records geschrieben werden (Standard 120 ms). */
  materializeDelay?: number;
  /** So lange liegt beim durchgehenden Tippen mindestens zwischen zwei solchen Schreibvorgängen (Standard 1 s). */
  materializeGap?: number;
  /** BSD-315: weitere gültige Tokens (Geräte des Besitzers); ohne: nur `token`. */
  acceptToken?: (token: string) => boolean;
  /** Gültige Tokens von Mitgliedern und Gästen: Ohne Zugang zur Seite abgewiesen, aber kein Rateversuch. */
  knownToken?: (token: string) => boolean;
  /** Was ein Mitglied oder Gast mit diesem Token auf der Seite darf; `undefined`: nichts. Ohne: nur der Besitzer. */
  guest?: (token: string, pageID: string) => GuestAccess | undefined;
  /** Wessen Push gerade eingespielt wird (`SyncService.pushing`). */
  pushing?: () => string | undefined;
  /** Bevor Text, an dem ein Gast schrieb, als Record gilt (Dateiverweise, share-assets.ts); das Ergebnis läuft danach. */
  guestWrote?: (guest: { who: string; token: string }, blocks: readonly Block[]) => () => void;
  /** Standard `COLLAB_BACKLOG_BYTES`. */
  maxBacklog?: number;
  /** Sperre nach falschen Tokens (auth-guard.ts); ohne: eine eigene. */
  guard?: AuthGuard;
  /** Abstand der Versuche, ein nicht gespeichertes Dokument doch zu speichern (Standard 5 s). */
  unsavedRetryMs?: number;
}

export class Collab {
  readonly hocuspocus: Hocuspocus;
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });

  /** Geladene Dokumente mit ihrer Brücke zum Store. */
  readonly sessions = new Map<string, TextSession>();

  /**
   * Dokumente mit Text, der nur hier im Speicher steht. Hocuspocus bestätigt jede Eingabe, sobald sie im Dokument ist;
   * wer verbunden bliebe, hielte sie für gespeichert. Deshalb enden ihre Verbindungen, und neue gibt es erst wieder,
   * wenn das Speichern klappt: Die Geräte schicken ihren Text bis dahin als Records, und der Push sagt, woran es liegt.
   * Das Dokument bleibt im Speicher, auch wenn niemand mehr daran hängt.
   */
  private readonly unsaved = new Map<string, Document>();
  private unsavedTimer: NodeJS.Timeout | undefined;

  private readonly unobserve: () => void;
  private readonly expiry: NodeJS.Timeout;

  private isOwner(given: string): boolean {
    return this.opts.acceptToken ? this.opts.acceptToken(given) : tokenEquals(given, this.opts.token);
  }

  /** Gilt noch, womit sich die Verbindung angemeldet hat? Beim Gast auch: darf er noch dasselbe? */
  private holds(at: Context): boolean {
    if (!at.guest) return this.isOwner(at.token);
    const now = this.opts.guest?.(at.token, at.page);
    return now !== undefined && now.who === at.guest.who && now.write === at.guest.write;
  }

  /**
   * Nach einem Widerruf (Gerät entfernt, Konto abgemeldet, Freigabe geändert): Verbindungen schließen, die so nicht
   * mehr gelten. Wer noch etwas anderes darf, verbindet sich damit neu. `guests`: nur die der Gäste.
   */
  recheck(guests = false): number {
    let closed = 0;
    for (const document of this.hocuspocus.documents.values()) {
      for (const connection of document.getConnections()) {
        const at = contextOf(connection);
        if (!at || (guests && !at.guest) || this.holds(at)) continue;
        connection.close({ code: 4401, reason: "unauthorized" });
        closed++;
      }
    }
    return closed;
  }

  private save(name: string, document: Y.Doc) {
    try {
      this.opts.states.save(name, Y.encodeStateAsUpdate(document));
    } catch (e) {
      throw new NotSavedError(e);
    }
  }

  /** Ausstehenden Text als Records schreiben und den Zustand sichern; wirft, wenn danach noch etwas aussteht. */
  private persist(name: string, document: Document) {
    const session = this.sessions.get(name);
    if (!session) return;
    session.flush();
    if (session.hasUnwritten) throw new StoreReadOnlyError("write failed");
    this.save(name, document);
  }

  private notSaved(name: string) {
    const document = this.hocuspocus.documents.get(name);
    // Noch beim Laden: Dann scheitert das Laden selbst.
    if (!document || !this.sessions.has(name)) return;
    if (!this.unsaved.has(name)) {
      this.unsaved.set(name, document);
      this.opts.log.warning("collab text not saved, live text paused for a page");
    }
    for (const connection of document.getConnections()) {
      connection.close({ code: 1011, reason: "not saved" });
      // Hocuspocus schließt nur das Dokument, nicht die Leitung: Das Gerät tippte sonst weiter hinein, ohne es zu merken.
      connection.webSocket.close(1011, "not saved");
    }
    this.unsavedTimer ??= setInterval(() => this.retryUnsaved(), this.opts.unsavedRetryMs ?? UNSAVED_RETRY_MS);
    this.unsavedTimer.unref();
  }

  private retryUnsaved() {
    for (const [name, document] of this.unsaved) {
      try {
        this.persist(name, document);
      } catch {
        continue;
      }
      this.unsaved.delete(name);
      this.opts.log.info("collab text saved again");
      void this.hocuspocus.unloadDocument(document);
    }
    if (this.unsaved.size > 0) return;
    clearInterval(this.unsavedTimer);
    this.unsavedTimer = undefined;
  }

  constructor(readonly opts: CollabOptions) {
    const { store, states, log } = opts;
    const sessions = this.sessions;
    const isOwner = (given: string) => this.isOwner(given), holds = (at: Context) => this.holds(at);
    const saveState = (name: string, document: Y.Doc) => this.save(name, document), persist = (name: string, document: Document) => this.persist(name, document);
    const notSaved = (name: string) => this.notSaved(name), unsaved = this.unsaved;
    // Vor den Sitzungen angemeldet: Zieht der Besitzer eine Seite aus dem geteilten Bereich, ist der Gast getrennt,
    // bevor ihr neuer Text verteilt wird.
    this.unobserve = store.observe(() => { if (this.sessions.size > 0) this.recheck(true); });
    this.expiry = setInterval(() => this.recheck(true), EXPIRY_MS);
    this.expiry.unref();
    /** Nach einem Widerruf können noch Nachrichten warten, die vorher ankamen. */
    const stillAllowed = (connection: Connection | undefined) => {
      const at = contextOf(connection);
      if (at?.guest && !holds(at)) throw new Error("unauthorized");
    };
    const guard = opts.guard ?? new AuthGuard(log);
    this.hocuspocus = new Hocuspocus({
      name: "based-collab",
      quiet: true,
      debounce: opts.debounce ?? 2000,
      maxDebounce: 10_000,
      async onAuthenticate({ token: given, documentName, requestHeaders, connectionConfig }) {
        const accepted = guard.check(requestHeaders.get(CLIENT_HEADER) ?? "unknown", given, COLLAB_PATH, () => (isOwner(given) ? "owner" : opts.knownToken?.(given) ? "guest" : undefined), (who) => ({ kind: `${who} collab` }));
        if (!accepted.ok) throw new Error(accepted.retryAfter === undefined ? "unauthorized" : "too many failed attempts");
        if (documentName.startsWith(DOC_PREFIX)) throw new Error(RETIRED_DOC_MESSAGE);
        const id = documentName.startsWith(TEXT_DOC_PREFIX) ? documentName.slice(TEXT_DOC_PREFIX.length) : "";
        if (accepted.value !== "owner") {
          // Ob es die Seite gibt, erfährt ein Gast nicht: Beides heißt „unauthorized“.
          const guest = isPageLike(store.blocks.get(id)) ? opts.guest?.(given, id) : undefined;
          if (!guest) throw new Error("unauthorized");
          if (unsaved.has(documentName)) throw new Error("not saved");
          connectionConfig.readOnly = !guest.write;
          return { page: id, token: given, guest } satisfies Context;
        }
        if (!isPageLike(store.blocks.get(id))) throw new Error("no such page");
        if (unsaved.has(documentName)) throw new Error("not saved");
        // Das Token bleibt an der Verbindung: nach einem Widerruf wird es neu geprüft (`recheck`).
        return { page: id, token: given } satisfies Context;
      },
      async beforeSync({ connection }) {
        stillAllowed(connection);
      },
      async beforeHandleAwareness({ connection, document, states, removedClients }) {
        stillAllowed(connection);
        if (connection) checkPresence(document, connection, states, removedClients);
      },
      async onLoadDocument({ document, documentName }) {
        const state = states.load(documentName);
        if (state) Y.applyUpdate(document, state);
        const save = () => saveState(documentName, document);
        // Nur `text:`-Dokumente kommen bis hierher (onAuthenticate).
        const pageID = documentName.slice(TEXT_DOC_PREFIX.length);
        // Gäste, die seit dem letzten Schreiben der Records getippt haben (who → Token).
        const typed = new Map<string, string>();
        document.on("update", (_u: Uint8Array, origin: unknown) => {
          const from = contextOf((origin as { connection?: Connection } | null)?.connection);
          if (from?.guest) typed.set(from.guest.who, from.token);
          if (origin === TEXT_STORE_ORIGIN) save();
        });
        keepClients(document);
        const session = new TextSession(store, pageID, {
          doc: document,
          role: "server",
          debounceMs: opts.materializeDelay ?? 120,
          minGapMs: opts.materializeGap ?? MATERIALIZE_GAP_MS,
          // Geräte, die an diesem Dokument hängen (Awareness `node`): ihr Text kommt über Yjs, nicht über Records.
          // Es zählen nur die Geräte dessen, der gerade pusht: Sonst könnte ein Gast sich als Gerät eines anderen
          // ausgeben, und dessen Änderungen gälten als veraltet.
          participants: () => participantNodes(document, opts.pushing?.()),
          // Der Y-Zustand muss vor den Records auf der Platte sein: Nach einem Absturz dazwischen füllte der Server den
          // fehlenden Text sonst neu aus den Records, und mit den Dokumenten der Geräte stünde er doppelt da.
          // Scheitern sie dann (Platte voll), gilt wieder der Zustand von davor: Sonst löschte ein Neustart den Text beim
          // Füllen aus den älteren Records, auch auf den Geräten. So bringen sie ihn wieder mit.
          beforeRecords: (blocks) => {
            const before = states.load(documentName);
            save();
            const after = [...typed].map(([who, given]) => opts.guestWrote?.({ who, token: given }, blocks));
            typed.clear();
            return () => {
              // Ließ es sich nicht schreiben, meldet das der Store, nicht die Transaktion.
              if (store.isReadOnly) {
                notSaved(documentName);
                try {
                  if (before) states.save(documentName, before);
                } catch {
                  // auch diese Datei nimmt nichts mehr an
                }
              }
              for (const fn of after) fn?.();
            };
          },
          // Ein Push mit ungültigem Text wird abgewiesen; was ein Gast über Yjs schickt, prüft dieselbe Regel.
          accepts: (block) => {
            if (typed.size === 0 || safeParseRecordOfKind("block", block).ok) return true;
            log.warning("collab text refused");
            return false;
          },
          onError: (e) => {
            log.warning("collab text materialize failed", { error: e instanceof Error ? e.name : "unknown" });
            if (e instanceof NotSavedError || store.isReadOnly) notSaved(documentName);
          },
        });
        try {
          if (!state) document.transact(() => document.getMap(META_MAP).set(META_ORIGIN, "server"), TEXT_STORE_ORIGIN);
          save();
        } catch (e) {
          session.close();
          throw e;
        }
        sessions.set(documentName, session);
        return document;
      },
      async onStoreDocument({ document, documentName }) {
        try {
          persist(documentName, document); // mit dem Text darin, der noch nicht als Record steht
        } catch (e) {
          notSaved(documentName);
          throw e;
        }
        log.debug("collab stored", { doc: documentName.length });
      },
      async beforeUnloadDocument({ documentName, document }) {
        // Ausstehende Änderungen als Records schreiben, Zustand sichern.
        try {
          persist(documentName, document);
        } catch (e) {
          notSaved(documentName); // bleibt im Speicher
          throw e;
        }
      },
      async afterUnloadDocument({ documentName }) {
        const session = sessions.get(documentName);
        sessions.delete(documentName);
        session?.close();
      },
    });
  }

  /**
   * Text endgültig gelöschter Seiten auch hier entfernen. Erst wenn die Löschung ihre Aufbewahrung hinter sich hat (keine
   * Seite, kein Tombstone mehr) und so lange auch niemand geschrieben hat: Kommt die Seite vorher von einem Gerät oder aus
   * einer Sicherung zurück, passt ihr Zustand noch. Offene Dokumente und die alten `page:` bleiben. Gibt die Anzahl zurück.
   */
  forgetDeleted(days: number, nowMillis = Date.now()): number {
    const { store, states } = this.opts;
    let n = 0;
    for (const name of states.namesBefore(TEXT_DOC_PREFIX, nowMillis / 1000 - days * 86_400)) {
      const id = name.slice(TEXT_DOC_PREFIX.length);
      if (store.blocks.has(id) || store.persistence?.tombstone(`block:${id}`) || this.hocuspocus.documents.has(name)) continue;
      states.remove(name);
      n++;
    }
    return n;
  }

  /** Vor jedem Push (`SyncService.beforePush`), siehe `TextSession.settle`. */
  settle(records: readonly WireRecord[]) {
    if (this.sessions.size === 0) return;
    const blocks = records.flatMap((r) => (r.kind === "block" ? [{ id: r.data.id, node: (r.data.stamp as Stamp | undefined)?.node }] : []));
    if (blocks.length === 0) return;
    for (const [name, s] of this.sessions) {
      s.settle(blocks);
      // Was hier noch wartet, kennt das Gerät als bestätigt. Käme sein Record daran vorbei, stünde der Text doppelt da.
      if (this.unsaved.has(name) && blocks.some((b) => s.isUnwritten(b.id))) throw new StoreReadOnlyError("write failed");
    }
  }

  /**
   * Vor jeder Antwort mit Records: Was der Server über Yjs schon bestätigt hat, steht darin. Sonst hielte ein Gerät
   * seinen eigenen, eben bestätigten Text für anderswo gelöscht (`TextSession.flush` schreibt ihn erst nach 120 ms).
   */
  flush() {
    for (const s of this.sessions.values()) s.flushSafely();
  }

  /** Was nach `flush` noch aussteht: Hier ließ es sich nicht als Record schreiben. */
  unwritten(): ReadonlySet<string> {
    return new Set([...this.sessions.values()].flatMap((s) => (s.hasUnwritten ? [...s.unwritten] : [])));
  }

  /** Hängt dieses Gerät (dessen, der gerade pusht) am Echtzeit-Dokument, in dem der Block steht? */
  isLive(blockID: string, node: string): boolean {
    for (const s of this.sessions.values()) if (s.isLive(blockID, node)) return true;
    return false;
  }

  /**
   * WebSocket-Upgrades auf /collab annehmen; `other` darf andere Pfade übernehmen (BSD-314: Terminal), alles
   * Übrige wird geschlossen.
   */
  attach(server: Server, other?: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean, origins: readonly string[] = []) {
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      // Ab hier gehört der Socket nicht mehr Node: Fehler der Verbindung selbst behandeln.
      socket.on("error", () => socket.destroy());
      if (!allowUpgrade(req, origins)) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      const path = requestURL(req)?.pathname;
      if (path !== COLLAB_PATH && other?.(req, socket, head)) return;
      if (path !== COLLAB_PATH) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.connect(ws, req));
    });
  }

  private connect(ws: WebSocket, req: IncomingMessage) {
    // `ws` schließt die Verbindung bei einem Fehler selbst.
    ws.on("error", () => this.opts.log.debug("collab connection failed"));
    // Steht die Verbindung still, sammelt sich hier jede Änderung der anderen. Getrennt holt sich der Leser beim Wiederkommen,
    // was ihm fehlt.
    const send = ws.send.bind(ws) as (...args: unknown[]) => void;
    ws.send = (...args: unknown[]) => {
      if (ws.readyState !== ws.OPEN || ws.bufferedAmount <= (this.opts.maxBacklog ?? COLLAB_BACKLOG_BYTES)) return send(...args);
      this.opts.log.warning("collab reader too slow, connection closed");
      ws.terminate();
    };
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    headers.set(CLIENT_HEADER, clientAddress(req)); // überschreibt, was der Client selbst geschickt hat
    const request = new Request(`http://localhost${req.url ?? "/"}`, { headers });
    const conn = this.hocuspocus.handleConnection(ws, request);
    ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) conn.handleMessage(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    });
    ws.on("close", (code: number, reason: Buffer) => conn.handleClose({ code, reason: reason.toString() }));
    ws.on("pong", () => conn.touch());
  }

  /** Offene Dokumente speichern, Verbindungen schließen. */
  async close() {
    this.unobserve();
    clearInterval(this.expiry);
    clearInterval(this.unsavedTimer);
    // Brücken zuerst schließen (schreibt Ausstehendes als Records, sichert den Y-Zustand): die Entlade-Hooks laufen
    // danach asynchron weiter und dürfen die Datenbank nicht mehr brauchen.
    for (const s of this.sessions.values()) {
      try {
        s.close();
      } catch (e) {
        this.opts.log.warning("collab close failed", { error: e instanceof Error ? e.name : "unknown" });
      }
    }
    this.sessions.clear();
    this.hocuspocus.flushPendingStores();
    this.hocuspocus.closeConnections();
    for (const c of this.wss.clients) c.terminate();
    this.wss.close();
    // Gespeicherte Zustände sind synchron geschrieben; kurz warten, bis Hocuspocus seine Hooks beendet hat.
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * Hocuspocus merkt sich zu einer Verbindung nur Geräte, die dort neu auftauchen. Verbindet sich eines nach einer Lücke
 * mit demselben Dokument wieder, meldet y-protocols es als „updated“; beim nächsten Abbruch bliebe es dann bis zu 30 s
 * als Teilnehmer stehen. Ein Push von ihm gälte so lange als veraltet (`participants`), und was es offline getippt hat,
 * ginge verloren. Deshalb gehört ein Gerät immer zu der Verbindung, über die es sich zuletzt gemeldet hat.
 */
function keepClients(document: Document) {
  document.awareness.on("update", ({ added, updated }: { added: number[]; updated: number[] }, origin: unknown) => {
    const from = (origin as { source?: string; connection?: Connection } | null)?.connection;
    const mine = from && document.connections.get(from)?.clients;
    if (!mine) return;
    for (const id of [...added, ...updated]) {
      for (const { clients } of document.connections.values()) if (clients !== mine) clients.delete(id);
      mine.add(id);
    }
  });
}

/**
 * Knoten der Geräte an einem Dokument (Awareness-Feld `node`, gesetzt vom Editor): die des Besitzers, mit `who` die
 * dieses Gastes. Wer nur lesen darf, schreibt nicht über Yjs und zählt nicht.
 */
function participantNodes(document: Document, who: string | undefined): Set<string> {
  const out = new Set<string>(), states = document.awareness.getStates();
  for (const [connection, { clients }] of document.connections) {
    if (whoOf(connection) !== who || connection.readOnly) continue;
    for (const id of clients) {
      const node = (states.get(id) as { node?: unknown } | undefined)?.node;
      if (typeof node === "string") out.add(node);
    }
  }
  return out;
}

const shortText = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : undefined);

/**
 * Was ein Gast über sich sagt (Awareness), bevor es die anderen sehen: Er spricht nur für sich, heißt so, wie der
 * Server ihn kennt, und gibt sich nicht als Gerät eines anderen aus.
 */
function checkPresence(document: Document, connection: Connection, states: Map<number, Record<string, unknown>>, removed: Set<number>) {
  const guest = contextOf(connection)?.guest, others: { connection: Connection; clients: Set<number> }[] = [];
  for (const [c, { clients }] of document.connections) if (whoOf(c) !== guest?.who) others.push({ connection: c, clients });
  const now = document.awareness.getStates();
  const using = (node: unknown) => others.filter((o) => [...o.clients].some((id) => (now.get(id) as { node?: unknown } | undefined)?.node === node));
  if (!guest) {
    // Ein Gast nannte sich schon so, bevor das echte Gerät kam: Er meldet sich neu und bekommt eine andere Kennung.
    for (const st of states.values()) if (typeof st.node === "string") for (const o of using(st.node)) if (whoOf(o.connection)) o.connection.close({ code: 4401, reason: "unauthorized" });
    return;
  }
  const mine = document.connections.get(connection)?.clients ?? new Set<number>();
  const foreign = (id: number) => others.some((o) => o.clients.has(id));
  let own = [...mine][0];
  for (const id of [...removed]) if (foreign(id)) removed.delete(id);
  for (const [id, st] of [...states]) {
    if (foreign(id) || (own !== undefined && id !== own)) { states.delete(id); continue; }
    own = id;
    const node = shortText(st.node, 64), cursor = st.cursor as { block?: unknown; from?: unknown; to?: unknown } | null | undefined;
    const block = shortText(cursor?.block, 64);
    states.set(id, {
      ...(node ? { node: using(node).length > 0 ? `guest-${id}` : node } : {}),
      person: guest.name,
      name: guest.name,
      device: shortText(st.device, 60) ?? null,
      cursor: block && Number.isSafeInteger(cursor?.from) && Number.isSafeInteger(cursor?.to) ? { block, from: cursor!.from, to: cursor!.to } : null,
    });
  }
}
