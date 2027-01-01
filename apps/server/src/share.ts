// Teilen auf dem TS-based-server (docs/sharing.md, Swift `ShareService`). Personen und Links bekommen eine Rolle auf
// einer Seite; die Rolle gilt für alles darin (Unterseiten, Datenbanken, Zeilen), die höchste gewinnt.
//
//   owner   BASED_TOKEN: alles
//   user    hat eine Einladung angenommen, meldet sich mit einem eigenen Geräte-Token (`bdu_…`) an
//   link    wer einen Access-Link (`bdl_…`) hat (anonym)
//
// Freigaben sind Records des Servers (Nutzer, Grants, Links) in der `meta`-Tabelle unter `share.v1` – im selben
// JSON wie Swift (Datum = Sekunden seit 2001), also austauschbar mit dem Swift-Server. Sie sind keine Workspace-
// Records und gehen nie an Geräte. Geheimnisse (Link-Geheimnisse, Geräte-Tokens) liegen nur als SHA-256 vor.
// Prüfung = ReBAC-Tupel (Subjekt, Rolle, Seite), den Seitenbaum hinauf ausgewertet.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isPageLike, isTrashed, keyOf, parseKey, withImportMarksOf, withoutImportMarks, type RecordKeyString, type WireRecord, type WorkspaceStore } from "@based/core";
import { asText, type SqlitePersistence } from "@based/sync";
import { SharedAssets } from "./share-assets.js";
import { OLDEST_SEQ_KEY, type DecodedPush, type PullPage, type PushReply, type SyncService, type WireDeletion } from "./sync.js";
import { shortName } from "./names.js";

export type ShareRole = "view" | "comment" | "edit" | "full";
export const SHARE_ROLES: readonly ShareRole[] = ["view", "comment", "edit", "full"];
const RANK: Record<ShareRole, number> = { view: 0, comment: 1, edit: 2, full: 3 };
export const ROLE_LABEL: Record<ShareRole, string> = { view: "Can view", comment: "Can comment", edit: "Can edit", full: "Full access" };
export const isRole = (s: unknown): s is ShareRole => typeof s === "string" && Object.hasOwn(RANK, s);
const maxRole = (a: ShareRole | undefined, b: ShareRole | undefined) => (a === undefined ? b : b === undefined ? a : RANK[a] >= RANK[b] ? a : b);
export const canEdit = (r: ShareRole | undefined) => r !== undefined && RANK[r] >= RANK.edit;
export const canShare = (r: ShareRole | undefined) => r === "full";

export type LinkKind = "access" | "invite" | "publish";

/** Swift `Date` in JSON: Sekunden seit 2001-01-01 (Foundation `timeIntervalSinceReferenceDate`). */
export type SwiftDate = number;
const REFERENCE_MS = Date.UTC(2001, 0, 1);
export const toSwiftDate = (ms: number): SwiftDate => (ms - REFERENCE_MS) / 1000;
export const fromSwiftDate = (d: SwiftDate): number => d * 1000 + REFERENCE_MS;

export interface ShareUser {
  id: string;
  name: string;
  createdAt: SwiftDate;
  tokenHashes: string[];
  lastSeen?: SwiftDate;
}

export interface ShareGrant {
  id: string;
  pageID: string;
  userID: string;
  role: ShareRole;
  createdAt: SwiftDate;
  /** Wer die Freigabe erteilt hat (28.12.2026), wie `SharingLink.by`; fehlt beim Besitzer und bei älteren Freigaben. */
  by?: string;
  /** Jemand anderes hat die Rolle angehoben, wie `SharingLink.raised`. */
  raised?: { by: string; from: ShareRole };
}

export interface SharingLink {
  id: string;
  kind: LinkKind;
  pageID: string;
  role: ShareRole;
  secretHash: string;
  label?: string;
  createdAt: SwiftDate;
  expiresAt?: SwiftDate;
  revokedAt?: SwiftDate;
  /** Einladungen: wie viele noch beitreten dürfen (fehlt = unbegrenzt). */
  usesLeft?: number;
  lastUsed?: SwiftDate;
  /** BSD-236: Veröffentlichung zeigt fremde Embeds (iframes) – Opt-in je Seite; fehlt = nein. */
  allowEmbeds?: boolean;
  /**
   * Wer den Link angelegt hat (24.12.2026): Nutzer des Teilens oder Konto eines Admins (members.ts); fehlt beim Besitzer
   * und bei älteren Links. Endet das Konto, endet der Link.
   */
  by?: string;
  /** Jemand anderes hat die Rolle angehoben: wer, und was vorher galt. Endet sein Konto, gilt wieder die alte Rolle. */
  raised?: { by: string; from: ShareRole };
}

export interface ShareState {
  users: ShareUser[];
  grants: ShareGrant[];
  links: SharingLink[];
}

// Nur am authentifizierten Principal, nie im gespeicherten Nutzer oder in JSON.
const deviceHash = Symbol("deviceHash");
export type SharePrincipal = { kind: "owner" } | { kind: "user"; user: ShareUser; [deviceHash]?: string } | { kind: "link"; link: SharingLink };
export const OWNER: SharePrincipal = { kind: "owner" };

/** Längste Laufzeit eines Links: hundert Jahre. Ohne Angabe gilt er unbegrenzt. */
export const MAX_LINK_DAYS = 36_500;

/** So lange nach dem Beitritt bekommt dasselbe Gerät für dieselbe Einladung noch einmal einen Link. */
export const JOIN_REPEAT_MS = 5 * 60_000;
/** Kennung eines Versuchs, vom Gerät geschickt. Kürzere gelten nicht, sie wären zu erraten. */
export const attemptID = (value: unknown): string | undefined => (typeof value === "string" && /^[\w-]{43,128}$/.test(value) ? value : undefined);

export class ShareError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 429, message: string) {
    super(message);
    this.name = "ShareError";
  }
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** Zufallskennung, base64url ohne Auffüllung (Swift `SecureToken.make`). */
export const secureToken = (prefix = "", bytes = 24) => prefix + randomBytes(bytes).toString("base64url");

export const META_KEY = "share.v1";

export function principalLabel(p: SharePrincipal): string {
  return p.kind === "owner" ? "Owner" : p.kind === "user" ? p.user.name : (p.link.label ?? "Link");
}

/** Schneller Zugriff auf `ShareState`; gilt, bis `save` ihn verwirft. Die Einträge selbst sind dieselben Objekte. */
interface ShareIndex {
  /** Die Listen, aus denen er entstand (dieselbe Liste in derselben Länge, sonst wird neu gebaut). */
  users: ShareUser[];
  grants: ShareGrant[];
  links: SharingLink[];
  sizes: readonly [number, number, number];
  userByID: Map<string, ShareUser>;
  userByToken: Map<string, ShareUser>;
  linkByID: Map<string, SharingLink>;
  linkBySecret: Map<string, SharingLink>;
  grantsOf: Map<string, ShareGrant[]>;
}

/** Was unter einem Elternverweis gilt: höchste Rolle bis ganz oben, wer dort gelöscht hat, ob der Weg nach oben abreißt. */
interface Place {
  role: ShareRole | undefined;
  trash: "none" | "own" | "foreign";
  lost: boolean;
  depth: number;
}
const TOP: Place = { role: undefined, trash: "none", lost: false, depth: 0 };
const LOST: Place = { role: undefined, trash: "none", lost: true, depth: 0 };
/** Tiefer als das (oder im Kreis) rechnet der gründliche Weg mit seinen eigenen Grenzen (`chainOfParent`, `isTrashed`). */
const MAX_DEPTH = 400;

/** Bereich eines Principals, solange sich nichts ändert (siehe `ShareService.area`). */
interface Area {
  of: SharePrincipal;
  expiresAt: SwiftDate | undefined;
  /** Stand des Stores (`revision`), für den er gilt. */
  revision: number;
  direct: ReadonlyMap<string, ShareRole>;
  who: string | undefined;
  places: Map<string, Place>;
}

/** Den Ersten behalten, wie `find` auf der Liste. */
const first = <K, V>(map: Map<K, V>, key: K, value: V) => { if (!map.has(key)) map.set(key, value); };

export class ShareService {
  state: ShareState;
  private known: ShareIndex | undefined;
  private near: Area | undefined;

  /** BSD-284: Elternverweis je Block (zum Erkennen von Verschiebungen). */
  private readonly parents = new Map<string, string>();
  /** BSD-285: Block einer Datenbank bzw. Ansicht – damit sich nach einer Löschung noch sagen lässt, wo sie lag. */
  private readonly dbBlocks = new Map<string, string>();
  private readonly viewBlocks = new Map<string, string>();
  /** BSD-30: Property-Record → Datenbank (auch für eben gelöschte Records, BSD-285). */
  private readonly propertyDatabases = new Map<string, string>();
  /** Blöcke, die gerade ein `trashedAt` tragen (um zu erkennen, dass einer aus dem Papierkorb zurückkommt). */
  private readonly trashed = new Set<string>();
  /**
   * Wer einen Block in den Papierkorb gelegt hat, wenn es ein Gast war: Block → Gast (`link:<id>` / `user:<id>`) und
   * das `trashedAt`, das sein Push gesetzt hat. Gilt nur, solange der Block genau dieses `trashedAt` trägt – holt ihn
   * jemand zurück oder löscht ihn neu, ist der Eintrag hinfällig. Steht in der Server-Datei (`share_trashed`), nie
   * im Record: was ein Gerät über den Löschenden schreibt (`updatedBy`), kann es sich aussuchen.
   */
  private readonly trashedBy = new Map<string, { who: string; at: number }>();
  private deletedSincePrune = 0;
  /**
   * Gäste, deren Link noch niemand benutzt hat: Ging die Antwort auf ihren Beitritt verloren, darf dasselbe Gerät ihn
   * wiederholen (`joined`). Steht in der Server-Datei (`share_joins`), die Kennung des Versuchs nur als SHA-256.
   */
  private readonly unused = new Set<string>();
  /** Welche Verweise auf Dateien für Gäste zählen (share-assets.ts). */
  readonly assets: SharedAssets;
  private readonly unobserve: () => void;
  /** BSD-284: Long-Polls wecken, wenn eine Freigabe neuen Inhalt sichtbar macht (setzt die App). */
  onScopeChange?: () => void;
  /** Nutzer, Freigaben oder Links sind anders: Offene Echtzeit-Verbindungen neu prüfen (setzt die App). */
  onAccessChange?: () => void;
  /** Für Schritte mit eigener Transaktion, während eine Änderung samt Protokolleintrag offen ist (audit.ts `afterCommit`). */
  later: (step: () => void) => void = (step) => step();
  /** Zählt jede Änderung an Nutzern, Freigaben und Links. */
  revision = 0;
  /** Seit dem Laden wurde `state` geändert. */
  private touched = false;

  constructor(
    readonly store: WorkspaceStore,
    readonly persistence: SqlitePersistence,
    readonly nowMillis: () => number = Date.now,
  ) {
    this.state = ShareService.load(persistence);
    persistence.db.exec("CREATE TABLE IF NOT EXISTS share_moves (id TEXT PRIMARY KEY, seq INTEGER NOT NULL)");
    persistence.db.exec("CREATE TABLE IF NOT EXISTS share_deleted (key TEXT PRIMARY KEY, chain TEXT NOT NULL, seq INTEGER NOT NULL)");
    persistence.db.exec("CREATE TABLE IF NOT EXISTS share_trashed (id TEXT PRIMARY KEY, who TEXT NOT NULL, at REAL NOT NULL)");
    persistence.db.exec("CREATE TABLE IF NOT EXISTS share_joins (user TEXT PRIMARY KEY, link TEXT NOT NULL, attempt TEXT NOT NULL, at REAL NOT NULL)");
    for (const row of persistence.db.all("SELECT user FROM share_joins")) this.unused.add(asText(row.user) ?? "");
    for (const [id, b] of store.blocks) {
      this.parents.set(id, b.parent);
      if (b.trashedAt !== undefined) this.trashed.add(id);
    }
    for (const row of persistence.db.all("SELECT id, who, at FROM share_trashed")) {
      const id = asText(row.id) ?? "";
      const at = Number(row.at);
      if (store.blocks.get(id)?.trashedAt === at) this.trashedBy.set(id, { who: asText(row.who) ?? "", at });
      else persistence.db.run("DELETE FROM share_trashed WHERE id = ?", [id]);
    }
    for (const [id, d] of store.databases) this.dbBlocks.set(id, d.blockID);
    for (const [id, v] of store.views) this.viewBlocks.set(id, v.blockID);
    for (const [id, p] of store.properties) this.propertyDatabases.set(id, p.databaseID);
    this.assets = new SharedAssets(store, persistence.db);
    this.unobserve = store.observe((change) => {
      this.near = undefined;
      this.noteMoves(change.keys);
      this.assets.changed(change.keys);
    });
  }

  close() {
    this.unobserve();
  }

  /**
   * BSD-284: Ein Block, der den Elternverweis wechselt, kann in den Bereich eines Gastes wandern. Sein Inhalt steht
   * dann nicht im Change-Log (unverändert). Der Server merkt sich die Verschiebung mit ihrer Log-Position; der Pull
   * schickt den lesbaren Teilbaum dann einmal mit – nicht bei jeder Änderung (eine Datenbank mit 50 000 Zeilen).
   */
  private noteMoves(keys: readonly RecordKeyString[]) {
    let seq: number | undefined;
    // BSD-285: erst die Lage gelöschter Records festhalten (die Zwischenspeicher kennen sie noch), dann aktualisieren.
    const gone: [RecordKeyString, string[]][] = [];
    for (const key of keys) {
      if (this.store.record(key)) continue;
      const chain = this.cachedChain(key);
      if (chain) gone.push([key, chain]);
    }
    for (const key of keys) {
      const i = key.indexOf(":");
      const kind = key.slice(0, i), id = key.slice(i + 1);
      if (kind === "database") {
        const d = this.store.databases.get(id);
        if (d) this.dbBlocks.set(id, d.blockID); else this.dbBlocks.delete(id);
        continue;
      }
      if (kind === "view") {
        const v = this.store.views.get(id);
        if (v) this.viewBlocks.set(id, v.blockID); else this.viewBlocks.delete(id);
        continue;
      }
      if (kind === "property") {
        const p = this.store.properties.get(id);
        if (p) this.propertyDatabases.set(id, p.databaseID); else this.propertyDatabases.delete(id);
        continue;
      }
      if (kind !== "block") continue;
      const b = this.store.blocks.get(id);
      const old = this.parents.get(id);
      const mark = this.trashedBy.get(id);
      if (mark && b?.trashedAt !== mark.at) this.forgetTrashed(id);
      const wasTrashed = this.trashed.has(id);
      if (b?.trashedAt !== undefined) this.trashed.add(id); else this.trashed.delete(id);
      if (!b) { this.parents.delete(id); continue; }
      this.parents.set(id, b.parent);
      // Aus dem Papierkorb zurück: für Gäste, die ihn dort nicht sahen, ist das wie „hineingewandert“ – der Inhalt
      // steht nicht im Change-Log, wenn nur der Seiten-Record geändert wurde (Undo am Gerät des Besitzers).
      const back = wasTrashed && b.trashedAt === undefined;
      if (!back && (old === undefined || old === b.parent)) continue;
      seq ??= this.persistence.maxSeq();
      this.persistence.db.run("INSERT OR REPLACE INTO share_moves(id, seq) VALUES(?, ?)", [id, seq]);
    }
    if (gone.length > 0) {
      seq ??= this.persistence.maxSeq();
      // Zusammen statt je Zeile auf die Platte: 50 000 Löschungen (Wiederherstellen) kosteten sonst 5 s am Stück.
      const db = this.persistence.db;
      if (gone.length > 1) db.exec("SAVEPOINT share_deleted");
      try {
        for (const [key, chain] of gone) db.run("INSERT OR REPLACE INTO share_deleted(key, chain, seq) VALUES(?, ?, ?)", [key, JSON.stringify(chain), seq]);
      } finally {
        if (gone.length > 1) db.exec("RELEASE share_deleted");
      }
      this.deletedSincePrune += gone.length;
      if (this.deletedSincePrune >= 500) {
        this.deletedSincePrune = 0;
        // Nur so lange, wie das Change-Log die Löschung führt (Tombstone-GC, BSD-104).
        this.persistence.db.run("DELETE FROM share_deleted WHERE seq <= ?", [this.persistence.metaInt(OLDEST_SEQ_KEY)]);
      }
    }
  }

  /** BSD-285: Block-IDs vom Record bis ganz oben, aus den Zwischenspeichern (auch für eben gelöschte Records). */
  private cachedChain(key: RecordKeyString): string[] | undefined {
    const i = key.indexOf(":");
    const kind = key.slice(0, i), id = key.slice(i + 1);
    let cur: string | undefined;
    const out: string[] = [];
    if (kind === "block") { if (!this.parents.has(id)) return undefined; out.push(id); cur = this.parents.get(id); }
    else if (kind === "database") { const b = this.dbBlocks.get(id); if (b === undefined) return undefined; cur = "b:" + b; }
    else if (kind === "view") { const b = this.viewBlocks.get(id); if (b === undefined) return undefined; cur = "b:" + b; }
    else if (kind === "property") { const d = this.propertyDatabases.get(id); if (d === undefined) return undefined; cur = "d:" + d; }
    else return undefined;
    for (let guard = 0; cur && guard < 512; guard++) {
      if (cur.startsWith("b:")) { const b = cur.slice(2); out.push(b); cur = this.parents.get(b); }
      else if (cur.startsWith("d:")) { const b = this.dbBlocks.get(cur.slice(2)); cur = b === undefined ? undefined : "b:" + b; }
      else cur = undefined;
    }
    return out;
  }

  /** BSD-285: Lag der gelöschte Record im Bereich des Principals? `undefined` = unbekannt (vor dieser Version). */
  private deletionVisible(direct: Map<string, ShareRole>, key: string): boolean | undefined {
    const row = this.persistence.db.all("SELECT chain FROM share_deleted WHERE key = ?", [key])[0];
    if (!row) return undefined;
    const chain = JSON.parse(asText(row.chain) ?? "[]") as string[];
    return chain.some((id) => direct.has(id));
  }

  /** Verschobene oder neu freigegebene Blöcke mit Log-Position in (after, upTo]. */
  private movedBetween(after: number, upTo: number): string[] {
    return this.persistence.db.all("SELECT id FROM share_moves WHERE seq > ? AND seq <= ?", [after, upTo]).map((r) => asText(r.id) ?? "");
  }

  /**
   * BSD-284: Neue Freigabe für einen schon verbundenen Nutzer: die Seite bekommt einen frischen Log-Eintrag (Inhalt
   * unverändert, gleicher Stempel). Der nächste Pull liefert den Inhalt oder bei Entzug die Löschungen.
   */
  private relogForScope(pageID: string) {
    const rec = this.store.record(keyOf("block", pageID));
    if (!rec) return;
    this.persistence.write([rec], [], new Map(), false);
    this.persistence.db.run("INSERT OR REPLACE INTO share_moves(id, seq) VALUES(?, ?)", [pageID, this.persistence.maxSeq()]);
    this.onScopeChange?.();
  }

  static load(persistence: SqlitePersistence): ShareState {
    const raw = persistence.meta(META_KEY);
    if (raw) {
      try {
        const v = JSON.parse(raw) as Partial<ShareState>;
        return { users: v.users ?? [], grants: v.grants ?? [], links: v.links ?? [] };
      } catch {
        // kaputt: leer beginnen (der Owner kann neu teilen); nichts überschreiben, bis sich etwas ändert
      }
    }
    return { users: [], grants: [], links: [] };
  }

  /** Nach jeder Änderung an Nutzern, Freigaben oder Links. Zuerst fällt weg, was daraus abgeleitet ist. */
  private save() {
    this.touched = true;
    this.revision++;
    this.known = undefined;
    this.near = undefined;
    this.persistence.setMeta(META_KEY, JSON.stringify(this.state));
    this.onAccessChange?.();
  }

  /** Die Datenbank hat eine Änderung zurückgenommen: `state` gilt wieder so, wie es dort steht. */
  reload() {
    if (!this.touched) return;
    this.revision++;
    this.known = undefined;
    this.near = undefined;
    this.state = ShareService.load(this.persistence);
    this.touched = false;
  }

  private get now(): SwiftDate {
    return toSwiftDate(this.nowMillis());
  }

  private index(): ShareIndex {
    const { users, grants, links } = this.state, k = this.known;
    if (k && k.users === users && k.grants === grants && k.links === links && k.sizes[0] === users.length && k.sizes[1] === grants.length && k.sizes[2] === links.length) return k;
    const made: ShareIndex = { users, grants, links, sizes: [users.length, grants.length, links.length], userByID: new Map(), userByToken: new Map(), linkByID: new Map(), linkBySecret: new Map(), grantsOf: new Map() };
    for (const u of users) { first(made.userByID, u.id, u); for (const t of u.tokenHashes) first(made.userByToken, t, u); }
    for (const l of links) { first(made.linkByID, l.id, l); first(made.linkBySecret, l.secretHash, l); }
    for (const g of grants) { const own = made.grantsOf.get(g.userID); if (own) own.push(g); else made.grantsOf.set(g.userID, [g]); }
    return (this.known = made);
  }

  isActive(l: SharingLink): boolean {
    return l.revokedAt === undefined && (l.expiresAt === undefined || l.expiresAt > this.now) && (l.usesLeft === undefined || l.usesLeft > 0);
  }

  /** Eine Einladung, die nur deshalb nicht mehr gilt, weil sie schon angenommen ist. */
  isUsedUp(l: SharingLink): boolean {
    return l.usesLeft !== undefined && l.usesLeft <= 0 && this.isActive({ ...l, usesLeft: 1 });
  }

  // MARK: Principals

  /** Ein Geräte-Token (`bdu_…`) oder ein Access-Link-Geheimnis (`bdl_…`). Den Owner-Token prüft der Router. */
  principal(token: string): SharePrincipal | undefined {
    if (!token) return undefined;
    const h = sha256(token);
    if (token.startsWith("bdu_")) {
      const user = this.index().userByToken.get(h);
      if (!user) return undefined;
      user.lastSeen = this.now; // nur im Speicher; gespeichert mit der nächsten Änderung
      if (this.unused.has(user.id)) this.arrived(user.id);
      return { kind: "user", user, [deviceHash]: h };
    }
    if (token.startsWith("bdl_")) {
      const link = this.index().linkBySecret.get(h);
      return link && link.kind === "access" && this.isActive(link) ? { kind: "link", link } : undefined;
    }
    return undefined;
  }

  link(secret: string): SharingLink | undefined {
    if (!secret) return undefined;
    return this.index().linkBySecret.get(sha256(secret));
  }

  publishedLink(id: string): SharingLink | undefined {
    const l = this.index().linkByID.get(id);
    return l && l.kind === "publish" && this.isActive(l) ? l : undefined;
  }

  // MARK: Rollen

  // Nach einem Rollback kann der Principal noch auf die vorherige Fassung zeigen.
  private currentLink(previous: SharingLink): SharingLink | undefined {
    const link = this.index().linkByID.get(previous.id);
    return link && link.kind !== "invite" && link.secretHash === previous.secretHash ? link : undefined;
  }

  private activeUser(p: Extract<SharePrincipal, { kind: "user" }>): boolean {
    const hash = p[deviceHash];
    return hash === undefined ? this.user(p.user.id) !== undefined : this.index().userByToken.get(hash)?.id === p.user.id;
  }

  private directRoles(p: SharePrincipal): Map<string, ShareRole> {
    const out = new Map<string, ShareRole>();
    if (p.kind === "link") {
      const link = this.currentLink(p.link);
      if (link && this.isActive(link)) out.set(link.pageID, link.role);
    } else if (p.kind === "user" && this.activeUser(p)) {
      for (const g of this.grantsOf(p.user.id)) out.set(g.pageID, maxRole(out.get(g.pageID), g.role)!);
    }
    return out;
  }

  /**
   * Rechte eines Principals, mit einem Gedächtnis je Elternverweis: Geschwister teilen sich den Weg nach oben, sonst
   * liefe jede Prüfung ihn neu (ein erstes Laden prüft alle Records des Workspace). Gemerkt wird nur bis zum Ende des
   * laufenden Schritts im Event-Loop und höchstens bis zur nächsten Änderung an Records (`observe`), Freigaben (`save`)
   * oder am Papierkorb der Gäste: Die nächste Anfrage rechnet immer neu, ein Widerruf gilt sofort.
   */
  private area(p: Exclude<SharePrincipal, { kind: "owner" }>): Area {
    // Zwei Geräte desselben Nutzers können unabhängig voneinander abgemeldet werden.
    const near = this.near;
    if (near?.of === p && near.revision === this.store.revision && (near.expiresAt === undefined || near.expiresAt > this.now)) return near;
    const expiresAt = p.kind === "link" ? this.currentLink(p.link)?.expiresAt : undefined;
    const made: Area = { of: p, expiresAt, revision: this.store.revision, direct: this.directRoles(p), who: ShareService.who(p), places: new Map() };
    this.near = made;
    queueMicrotask(() => { if (this.near === made) this.near = undefined; });
    return made;
  }

  /** `undefined`: ungewöhnlich (Kreis, sehr tief, unbekannter Verweis) – dann entscheidet der gründliche Weg. */
  private place(area: Area, parent: string): Place | undefined {
    const known = area.places.get(parent);
    if (known) return known;
    const path: string[] = [];
    let cur = parent, base: Place | undefined;
    while (!(base = area.places.get(cur))) {
      if (cur === "w") { base = TOP; break; }
      const id = cur.slice(2);
      let up: string | undefined;
      if (cur.startsWith("b:")) up = this.store.blocks.get(id)?.parent;
      else if (cur.startsWith("d:")) { const db = this.store.databases.get(id); up = db && "b:" + db.blockID; }
      else return undefined;
      path.push(cur);
      if (path.length > MAX_DEPTH) return undefined;
      if (up === undefined) { base = LOST; break; }
      cur = up;
    }
    if (base.depth + path.length > MAX_DEPTH) return undefined;
    for (let i = path.length - 1; i >= 0; i--) {
      const ref = path[i]!;
      base = ref.startsWith("b:") ? this.under(area, base, ref.slice(2)) : { ...base, depth: base.depth + 1 };
      area.places.set(ref, base);
    }
    return base;
  }

  /** Was für den Block selbst gilt, wenn über ihm `above` gilt. */
  private under(area: Area, above: Place, id: string): Place {
    const own = area.direct.get(id), at = this.store.blocks.get(id)?.trashedAt;
    let trash = above.trash;
    if (at !== undefined && trash !== "foreign") {
      const mark = this.trashedBy.get(id);
      trash = mark && mark.who === area.who && mark.at === at ? "own" : "foreign";
    }
    return { role: own === undefined ? above.role : maxRole(above.role, own), trash, lost: above.lost, depth: above.depth + 1 };
  }

  /** Wo der Record für den Principal liegt; gleiches Ergebnis wie `chainOf` samt `trashOf` und `isTrashed`. */
  private standing(area: Area, r: WireRecord): Place | undefined {
    switch (r.kind) {
      case "block": {
        const above = this.place(area, r.data.parent);
        return above && this.under(area, above, r.data.id);
      }
      case "database": case "view": return this.place(area, "b:" + r.data.blockID);
      case "property": return this.place(area, "d:" + r.data.databaseID);
      default: return undefined;
    }
  }

  /** Seiten mit direkter Rolle (ohne solche, die in einer anderen liegen). */
  roots(p: SharePrincipal): { pageID: string; role: ShareRole }[] {
    const direct = this.directRoles(p);
    return [...direct.entries()]
      .filter(([id]) => {
        const block = this.store.blocks.get(id);
        return block && this.canRead(p, { kind: "block", data: block });
      })
      .filter(([id]) => !this.chainOfParent("b:" + id).slice(1).some((a) => direct.has(a)))
      .map(([pageID, role]) => ({ pageID, role }))
      .sort((a, b) => (a.pageID < b.pageID ? -1 : 1));
  }

  /**
   * Wo ein Elternverweis im Seitenbaum hängt: Block-IDs vom Verweis bis ganz oben. `pending` erlaubt Records, die
   * derselbe Push erst anlegt (eine neue Seite mit Inhalt).
   */
  chainOfParent(parent: string, pending: Map<RecordKeyString, WireRecord> = new Map()): string[] {
    const out: string[] = [];
    let cur: string | undefined = parent;
    for (let guard = 0; cur && guard < 512; guard++) {
      if (cur.startsWith("b:")) {
        const id = cur.slice(2);
        out.push(id);
        const p = pending.get(keyOf("block", id));
        cur = p?.kind === "block" ? p.data.parent : this.store.blocks.get(id)?.parent;
      } else if (cur.startsWith("d:")) {
        const id = cur.slice(2);
        const p = pending.get(keyOf("database", id));
        const db = p?.kind === "database" ? p.data : this.store.databases.get(id);
        cur = db ? "b:" + db.blockID : undefined;
      } else cur = undefined; // "w"
    }
    return out;
  }

  chainOf(r: WireRecord, pending?: Map<RecordKeyString, WireRecord>): string[] {
    switch (r.kind) {
      case "block": return [r.data.id, ...this.chainOfParent(r.data.parent, pending)];
      case "database": return this.chainOfParent("b:" + r.data.blockID, pending);
      case "view": return this.chainOfParent("b:" + r.data.blockID, pending);
      case "workspace": return [];
      // BSD-30: eine Property liegt dort, wo ihre Datenbank liegt
      case "property": return this.chainOfParent("d:" + r.data.databaseID, pending);
      default: return [];
    }
  }

  role(p: SharePrincipal, r: WireRecord, pending?: Map<RecordKeyString, WireRecord>): ShareRole | undefined {
    if (p.kind === "owner") return "full";
    if (r.kind === "workspace") return undefined;
    const area = this.area(p), direct = area.direct;
    if (direct.size === 0) return undefined;
    // Mit Records, die erst angelegt werden, gilt der Baum im Store nicht: Weg einzeln gehen.
    const at = pending && pending.size > 0 ? undefined : this.standing(area, r);
    if (at) return at.role;
    let best: ShareRole | undefined;
    for (const id of this.chainOf(r, pending)) best = maxRole(best, direct.get(id));
    return best;
  }

  rolePage(p: SharePrincipal, pageID: string): ShareRole | undefined {
    const b = this.store.blocks.get(pageID);
    return b ? this.role(p, { kind: "block", data: b }) : undefined;
  }

  /**
   * Darf der Principal den Record sehen (Sync, Dateien)? Im geteilten Bereich ja – außer er liegt im Papierkorb. Dort
   * sieht ein Gast nur, was er selbst hineingelegt hat (`trashOf`), und nur, solange er bearbeiten darf: so kann er es
   * zurückholen. Fremd Gelöschtes und der Papierkorb des Besitzers bleiben für ihn unsichtbar. Die Leseansicht im
   * Browser (publish.ts) und Kommentare zeigen nie etwas aus dem Papierkorb.
   */
  canRead(p: SharePrincipal, r: WireRecord): boolean {
    if (p.kind === "owner") return true;
    if (r.kind === "workspace") return false;
    const area = this.area(p), direct = area.direct;
    if (direct.size === 0) return false;
    // Das meiste eines Workspace liegt außerhalb: ohne Rolle für den Block und alles darüber ist nichts weiter zu fragen.
    if (r.kind === "block" && !direct.has(r.data.id)) {
      const above = this.place(area, r.data.parent);
      if (above && above.role === undefined) return false;
    }
    // Der Papierkorb eines Blocks zählt so, wie er im Store liegt; ein Record mit anderem Stand geht den gründlichen Weg.
    if (r.kind !== "block" || this.store.blocks.get(r.data.id)?.parent === r.data.parent) {
      const at = this.standing(area, r);
      if (at) return at.role !== undefined && (at.trash === "none" ? !(r.kind === "block" && at.lost) : at.trash === "own" && canEdit(at.role));
    }
    const chain = this.chainOf(r);
    let role: ShareRole | undefined;
    for (const id of chain) role = maxRole(role, direct.get(id));
    if (role === undefined) return false;
    const trash = this.trashOf(p, chain);
    // Ein Block ohne Weg nach oben (Elternteil fehlt) zählt wie bisher als gelöscht.
    if (trash === "none") return !(r.kind === "block" && isTrashed(this.store, r.data.id));
    return trash === "own" && canEdit(role);
  }

  // MARK: Papierkorb der Gäste

  static who(p: SharePrincipal): string | undefined {
    return p.kind === "link" ? "link:" + p.link.id : p.kind === "user" ? "user:" + p.user.id : undefined;
  }

  /**
   * Liegt auf dem Weg nach oben etwas im Papierkorb? `own`: alles davon hat dieser Gast selbst hineingelegt;
   * `foreign`: mindestens eines jemand anders (der Besitzer, ein anderer Gast) – dann ist nichts darunter für ihn da.
   */
  private trashOf(p: SharePrincipal, chain: readonly string[]): "none" | "own" | "foreign" {
    const who = ShareService.who(p);
    let state: "none" | "own" = "none";
    for (const id of chain) {
      const at = this.store.blocks.get(id)?.trashedAt;
      if (at === undefined) continue;
      const mark = this.trashedBy.get(id);
      if (!mark || mark.who !== who || mark.at !== at) return "foreign";
      state = "own";
    }
    return state;
  }

  private markTrashed(id: string, who: string, at: number) {
    this.near = undefined;
    this.trashedBy.set(id, { who, at });
    this.persistence.db.run("INSERT OR REPLACE INTO share_trashed(id, who, at) VALUES(?, ?, ?)", [id, who, at]);
  }

  private forgetTrashed(id: string) {
    this.near = undefined;
    this.trashedBy.delete(id);
    this.persistence.db.run("DELETE FROM share_trashed WHERE id = ?", [id]);
  }

  /** Seiten, die dieser Gast selbst in den Papierkorb gelegt hat und noch zurückholen kann (für Tests und Diagnose). */
  ownTrash(p: SharePrincipal): string[] {
    const who = ShareService.who(p);
    const out: string[] = [];
    for (const [id, mark] of this.trashedBy) {
      const b = this.store.blocks.get(id);
      if (mark.who === who && b && this.canRead(p, { kind: "block", data: b } as WireRecord)) out.push(id);
    }
    return out.sort();
  }

  // MARK: Verwalten

  createLink(kind: LinkKind, pageID: string, role: ShareRole, by: SharePrincipal, opts: { label?: string | undefined; expiresInDays?: number | undefined; uses?: number | undefined; creator?: string | undefined } = {}) {
    const page = this.store.blocks.get(pageID);
    if (!page || !isPageLike(page)) throw new ShareError(404, "Not found.");
    const mine = this.rolePage(by, pageID);
    if (!canShare(mine)) throw new ShareError(403, "Sharing needs full access to the page.");
    if (RANK[role] > RANK[mine!]) throw new ShareError(403, "You can't give more access than you have.");
    if (kind === "publish" && role !== "view") throw new ShareError(400, "Published pages are read-only.");
    if (kind === "access" && role === "full") throw new ShareError(400, "Anonymous links can't have full access; use an invite.");
    if (opts.expiresInDays !== undefined && !(opts.expiresInDays > 0)) throw new ShareError(400, "expiresInDays must be positive.");
    // Weiter weg gibt es kein Datum mehr, und die Liste der Freigaben ließe sich nicht mehr anzeigen.
    if (opts.expiresInDays !== undefined && opts.expiresInDays > MAX_LINK_DAYS) throw new ShareError(400, `expiresInDays can be at most ${MAX_LINK_DAYS}.`);
    if (opts.uses !== undefined && !(Number.isInteger(opts.uses) && opts.uses > 0)) throw new ShareError(400, "uses must be a positive integer.");
    // Eine Seite hat höchstens einen aktiven Publish-Link: erneutes Veröffentlichen gibt denselben zurück.
    if (kind === "publish") {
      const existing = this.state.links.find((l) => l.kind === "publish" && l.pageID === pageID && this.isActive(l));
      if (existing) return { link: existing, secret: undefined };
    }
    const secret = secureToken("bdl_");
    const link: SharingLink = { id: secureToken("", 9), kind, pageID, role, secretHash: sha256(secret), createdAt: this.now };
    if (opts.label) link.label = shortName(opts.label);
    if (opts.expiresInDays !== undefined) link.expiresAt = this.now + opts.expiresInDays * 86_400;
    if (kind === "invite" && opts.uses !== undefined) link.usesLeft = opts.uses;
    const creator = by.kind === "user" ? by.user.id : opts.creator;
    if (creator !== undefined) link.by = creator;
    this.state.links.push(link);
    this.save();
    return { link, secret };
  }

  /** Rückgabe: der Link, wenn er bis eben galt. */
  revokeLink(id: string, by: SharePrincipal): SharingLink | undefined {
    const l = this.state.links.find((x) => x.id === id);
    if (!l) throw new ShareError(404, "Not found.");
    if (!canShare(this.rolePage(by, l.pageID)) && by.kind !== "owner") throw new ShareError(403, "Needs full access.");
    if (l.revokedAt !== undefined) return undefined;
    l.revokedAt = this.now;
    this.save();
    return l;
  }

  /**
   * Rolle eines Links ändern, ohne ihn zu ersetzen: wer den Link schon hat, behält ihn (wie „Can view → Can comment“
   * bei Notion oder Google Docs). Regeln wie beim Anlegen; ein widerrufener oder abgelaufener Link bleibt tot.
   */
  setLinkRole(id: string, role: ShareRole, by: SharePrincipal, account?: string) {
    const l = this.state.links.find((x) => x.id === id);
    if (!l) throw new ShareError(404, "Not found.");
    const mine = this.rolePage(by, l.pageID) ?? (by.kind === "owner" ? "full" : undefined);
    if (!canShare(mine)) throw new ShareError(403, "Needs full access.");
    if (!this.isActive(l)) throw new ShareError(404, "Not found.");
    if (l.kind === "publish") throw new ShareError(400, "Published pages are read-only.");
    if (RANK[role] > RANK[mine!]) throw new ShareError(403, "You can't give more access than you have.");
    if (l.kind === "access" && role === "full") throw new ShareError(400, "Anonymous links can't have full access; use an invite.");
    if (l.role !== role) {
      const who = by.kind === "user" ? by.user.id : account, from = l.raised?.from ?? l.role;
      if (who !== undefined && who !== l.by && RANK[role] > RANK[from]) l.raised = { by: who, from }; else delete l.raised;
      l.role = role;
      this.save();
    }
    return l;
  }

  /** BSD-236: fremde Embeds auf einer veröffentlichten Seite erlauben (nur Publish-Links, volle Rechte). */
  setLinkEmbeds(id: string, allow: boolean, by: SharePrincipal) {
    const l = this.state.links.find((x) => x.id === id);
    if (!l) throw new ShareError(404, "Not found.");
    if (l.kind !== "publish") throw new ShareError(400, "Only published pages can show embeds.");
    if (!canShare(this.rolePage(by, l.pageID)) && by.kind !== "owner") throw new ShareError(403, "Needs full access.");
    if (allow) l.allowEmbeds = true; else delete l.allowEmbeds;
    this.save();
    return l;
  }

  /** Der Link ist angekommen: ab jetzt lässt sich dieser Beitritt nicht mehr wiederholen, auch nicht nach einem Neustart. */
  private arrived(userID: string) {
    try {
      this.persistence.db.run("DELETE FROM share_joins WHERE user = ?", [userID]);
      this.unused.delete(userID);
    } catch { /* Platte voll: beim nächsten Mal; die Anmeldung gilt trotzdem */ }
  }

  /**
   * Der Gast, der mit dieser Kennung eben erst über diese Einladung beigetreten ist und seinen Link noch nicht benutzt
   * hat. Widerrufen, abgelaufen oder entfernt heißt auch hier: niemand.
   */
  joined(l: SharingLink, attempt: string | undefined, name?: string): ShareUser | undefined {
    if (attempt === undefined || l.kind !== "invite" || !(this.isActive(l) || this.isUsedUp(l))) return undefined;
    const given = Buffer.from(sha256(attempt)), now = this.nowMillis();
    for (const row of this.persistence.db.all("SELECT user, attempt, at FROM share_joins WHERE link = ? ORDER BY at DESC", [l.id])) {
      const saved = Buffer.from(asText(row.attempt) ?? ""), age = now - Number(row.at);
      if (age < 0 || age >= JOIN_REPEAT_MS || saved.length !== given.length || !timingSafeEqual(saved, given)) continue;
      const user = this.user(asText(row.user) ?? "");
      if (user?.tokenHashes.length === 1 && (name === undefined || user.name === name) && this.grantsOf(user.id).some((g) => g.pageID === l.pageID)) return user;
    }
    return undefined;
  }

  /**
   * Einladung angenommen: neuer Nutzer mit der Rolle des Links und einem Geräte-Token (nur jetzt sichtbar). `attempt`:
   * Wiederholt dasselbe Gerät denselben Beitritt (`joined`), bleibt es derselbe Nutzer, und ein neues Token löst das
   * unbenutzte ab.
   */
  acceptInvite(secret: string, name: string, attempt?: string): { user: ShareUser; token: string; pageID: string; again?: true } {
    const clean = name.trim();
    if (clean === "" || clean.length > 80) throw new ShareError(400, "Enter your name.");
    const l = this.link(secret);
    if (!l || l.kind !== "invite") throw new ShareError(404, "Not found.");
    const again = this.joined(l, attempt, clean);
    if (again) {
      const token = secureToken("bdu_", 32);
      again.tokenHashes = [sha256(token)];
      this.save();
      return { user: again, token, pageID: l.pageID, again: true };
    }
    if (!this.isActive(l)) throw new ShareError(403, this.isUsedUp(l) ? "This invitation was already used. If that was you, ask for a new one." : "This invite has expired or was revoked.");
    const token = secureToken("bdu_", 32);
    const user: ShareUser = { id: secureToken("", 9), name: clean, createdAt: this.now, tokenHashes: [sha256(token)], lastSeen: this.now };
    this.state.users.push(user);
    this.state.grants.push({ id: secureToken("", 9), pageID: l.pageID, userID: user.id, role: l.role, createdAt: this.now, ...(l.by ? { by: l.by } : {}) });
    l.lastUsed = this.now;
    if (l.usesLeft !== undefined) l.usesLeft -= 1;
    this.save();
    const at = this.nowMillis(), db = this.persistence.db;
    db.run("DELETE FROM share_joins WHERE at <= ? OR at > ?", [at - JOIN_REPEAT_MS, at]);
    if (attempt !== undefined) {
      db.run("INSERT INTO share_joins(user, link, attempt, at) VALUES(?, ?, ?, ?)", [user.id, l.id, sha256(attempt), at]);
      this.unused.add(user.id);
    }
    return { user, token, pageID: l.pageID };
  }

  // MARK: Mitglieder (members.ts): ein Nutzer mit Konto statt mit einer einzelnen Einladung

  /** Nutzer ohne Token und ohne Freigabe: sieht nichts, bis ihm jemand eine Seite freigibt. */
  createUser(name: string): ShareUser {
    const user: ShareUser = { id: secureToken("", 9), name: shortName(name) || "Member", createdAt: this.now, tokenHashes: [] };
    this.state.users.push(user);
    this.save();
    return user;
  }

  /** Weiteres Geräte-Token für einen bestehenden Nutzer (eine Anmeldung); gibt es nur hier, einmal. */
  issueUserToken(userID: string): string | undefined {
    const user = this.state.users.find((u) => u.id === userID);
    if (!user) return undefined;
    const token = secureToken("bdu_", 32);
    user.tokenHashes.push(sha256(token));
    user.lastSeen = this.now;
    this.save();
    return token;
  }

  /** Tokens eines Nutzers widerrufen: genau eines (`only`, Abmelden), alle außer einem (`except`) oder alle. Freigaben bleiben. */
  dropUserTokens(userID: string, which: { only?: string | undefined; except?: string | undefined } = {}): number {
    const user = this.state.users.find((u) => u.id === userID);
    if (!user) return 0;
    const before = user.tokenHashes.length;
    const only = which.only === undefined ? undefined : sha256(which.only);
    const except = which.except === undefined ? undefined : sha256(which.except);
    user.tokenHashes = user.tokenHashes.filter((t) => (only !== undefined ? t !== only : t === except));
    this.save();
    return before - user.tokenHashes.length;
  }

  renameUser(userID: string, name: string) {
    const user = this.state.users.find((u) => u.id === userID);
    if (!user) return;
    user.name = shortName(name) || user.name;
    this.save();
  }

  /** Nutzer samt Tokens und Freigaben entfernen. */
  deleteUser(userID: string): boolean {
    const before = this.state.users.length;
    this.state.users = this.state.users.filter((u) => u.id !== userID);
    this.state.grants = this.state.grants.filter((g) => g.userID !== userID);
    // Links und Einladungen, die diese Person angelegt hat, enden mit ihr: sonst käme sie darüber zurück.
    this.endLinksOf(userID);
    this.save();
    return this.state.users.length < before;
  }

  /** Links und Einladungen, die `who` angelegt hat, widerrufen; von ihm angehobene Rollen zurücknehmen. Gibt die Zahl der widerrufenen zurück. */
  endLinksOf(who: string): number {
    let ended = 0, changed = false;
    for (const l of this.state.links) {
      if (l.by === who && l.revokedAt === undefined) { l.revokedAt = this.now; ended++; }
      if (l.raised?.by === who) { l.role = l.raised.from; delete l.raised; changed = true; }
    }
    if (ended > 0 || changed) this.save();
    return ended;
  }

  /** Rückgabe: hat sich etwas geändert? */
  setGrant(userID: string, pageID: string, role: ShareRole | null, by: SharePrincipal, account?: string): boolean {
    if (!this.state.users.some((u) => u.id === userID)) throw new ShareError(404, "Not found.");
    const mine = this.rolePage(by, pageID);
    if (!canShare(mine)) throw new ShareError(403, "Sharing needs full access to the page.");
    if (role !== null && RANK[role] > RANK[mine!]) throw new ShareError(403, "You can't give more access than you have.");
    const was = this.state.grants.find((g) => g.userID === userID && g.pageID === pageID), old = was?.role ?? null;
    this.state.grants = this.state.grants.filter((g) => !(g.userID === userID && g.pageID === pageID));
    if (role !== null) this.state.grants.push({ id: secureToken("", 9), pageID, userID, role, createdAt: this.now, ...this.giver(was, role, by.kind === "user" ? by.user.id : account) });
    this.save();
    if (old !== role) this.later(() => this.relogForScope(pageID));
    return old !== role;
  }

  /** Von wem eine Freigabe ist: wer sie erteilt hat; wer eine fremde nur anhebt, steht mit der alten Rolle daneben. */
  private giver(was: ShareGrant | undefined, role: ShareRole, who: string | undefined): Pick<ShareGrant, "by" | "raised"> {
    if (!was) return who === undefined ? {} : { by: who };
    const by = was.by === undefined ? {} : { by: was.by }, from = was.raised?.from ?? was.role;
    if (RANK[role] <= RANK[from]) return by;
    // Der Besitzer bestätigt damit die höhere Rolle: sie hängt an niemandem mehr.
    if (who === undefined) return {};
    return who === was.by ? by : { ...by, raised: { by: who, from } };
  }

  /** Was diese Konten oder Nutzer anderen freigegeben haben. `from`: nur angehoben, vorher galt diese Rolle. */
  givenBy(who: readonly string[]): { grant: ShareGrant; from?: ShareRole }[] {
    return this.state.grants.flatMap((grant) => {
      if (who.includes(grant.userID)) return [];
      if (grant.by !== undefined && who.includes(grant.by)) return [{ grant }];
      return grant.raised && who.includes(grant.raised.by) ? [{ grant, from: grant.raised.from }] : [];
    });
  }

  /** Diese Freigaben beenden; nur angehobene fallen auf ihre alte Rolle zurück. Gibt die geänderten zurück. */
  endGivenBy(who: readonly string[]): { grant: ShareGrant; from?: ShareRole }[] {
    const given = this.givenBy(who).map((g) => ({ ...g, grant: { ...g.grant } }));
    if (!given.length) return given;
    const ends = new Map(given.map((g) => [g.grant.id, g.from]));
    this.state.grants = this.state.grants.flatMap((g) => {
      if (!ends.has(g.id)) return [g];
      const from = ends.get(g.id);
      if (from === undefined) return [];
      const { raised: _, ...rest } = g;
      return [{ ...rest, role: from }];
    });
    this.save();
    for (const id of new Set(given.map(({ grant }) => grant.pageID))) this.later(() => this.relogForScope(id));
    return given;
  }

  /** Anzeigename eines eingeladenen Nutzers. */
  userName(id: string): string | undefined {
    return this.user(id)?.name;
  }

  user(id: string): ShareUser | undefined {
    return this.index().userByID.get(id);
  }

  grantsOf(userID: string): readonly ShareGrant[] {
    return this.index().grantsOf.get(userID) ?? [];
  }

  /** Alle Freigaben einer Seite, auch die von Seiten darüber geerbten. */
  access(pageID: string): { grants: ShareGrant[]; links: SharingLink[] } {
    const ids = new Set(this.chainOfParent("b:" + pageID));
    return {
      grants: this.state.grants.filter((g) => ids.has(g.pageID)),
      links: this.state.links.filter((l) => ids.has(l.pageID) && this.isActive(l)),
    };
  }

  // MARK: Sync, nach Rolle gefiltert

  /** Alles, was der Principal sieht, plus Change-Log-Position (erstes Laden). */
  snapshot(p: SharePrincipal, sync: SyncService): PullPage {
    const records = this.store.allRecords().filter((r) => this.canRead(p, r));
    return { records: p.kind === "owner" ? records : records.map(withoutImportMarks), deletions: [], next: sync.seq, more: false };
  }

  /** Records, die mit einem Block den sichtbaren Bereich verlassen: Inhalt, Unterseiten, Datenbanken, Zeilen, Ansichten. */
  private subtreeKeys(id: string): RecordKeyString[] {
    const out: RecordKeyString[] = [];
    const stack = [id];
    for (let guard = 0; stack.length > 0 && guard < 100_000; guard++) {
      const cur = stack.pop()!;
      out.push(keyOf("block", cur));
      stack.push(...this.store.children("b:" + cur));
      const dbID = this.store.blocks.get(cur)?.props?.databaseID;
      const db = dbID ? this.store.databases.get(dbID) : undefined;
      if (db && db.blockID === cur) {
        out.push(keyOf("database", db.id));
        for (const p of this.store.propertyRecordsOf(db.id)) out.push(keyOf("property", p.id));
        for (const v of this.store.views.values()) if (v.databaseID === db.id) out.push(keyOf("view", v.id));
        for (const r of this.store.children("d:" + db.id)) stack.push(r); // BSD-435: kein Spread bei 100 000 Zeilen
      }
    }
    return out;
  }

  /**
   * Das Change-Log, wie der Principal es sieht. Geänderte Records, die er nicht (mehr) lesen darf, kommen als
   * ungestempelte Löschung; eine Seite, die den geteilten Bereich verlässt, nimmt ihren Inhalt mit. Merkfelder des
   * Imports bleiben auf dem Server (core `import-marks.ts`): sie nennen auch gelöschte Spalten.
   */
  pull(p: SharePrincipal, sync: SyncService, after: number, limit: number, maxBytes?: number): PullPage {
    if (p.kind === "owner") return sync.pull(after, limit, maxBytes);
    const direct = this.directRoles(p);
    // Ein abgemeldetes Gerät erhält auch keine Schlüssel oder Fortschrittsdaten. Ein angemeldetes
    // Gerät ohne verbliebene Freigabe braucht dagegen noch die Löschungen seines letzten Bereichs.
    if (p.kind === "link" ? direct.size === 0 : !this.activeUser(p)) return { records: [], deletions: [], next: after, more: false };
    const page = sync.pull(after, limit, maxBytes);
    const records: WireRecord[] = [];
    // BSD-285: Löschungen nur aus dem Bereich des Gastes (sonst sähe er, wie viel anderswo gelöscht wird).
    const deletions: WireDeletion[] = page.deletions.filter((d) => this.deletionVisible(direct, `${d.kind}:${d.id}`) !== false);
    const seen = new Set<string>(deletions.map((d) => `${d.kind}:${d.id}`));
    const drop = (key: RecordKeyString) => {
      if (seen.has(key)) return;
      seen.add(key);
      deletions.push(parseKey(key));
    };
    for (const r of page.records) {
      if (this.canRead(p, r)) {
        records.push(withoutImportMarks(r));
        continue;
      }
      if (r.kind === "workspace") continue; // Gäste haben keinen Workspace-Record
      if (r.kind === "block" && isPageLike(r.data)) {
        // Ein eigener Zugriff auf einen Teilbaum bleibt nach Entzug der übergeordneten Freigabe bestehen.
        for (const k of this.subtreeKeys(r.data.id)) {
          const child = direct.size ? this.store.record(k) : undefined;
          if (!child || !this.canRead(p, child)) drop(k);
        }
      } else drop(keyOf(r.kind, r.data.id));
    }
    // BSD-284: hineingewanderte Blöcke bringen ihren (unveränderten) Inhalt mit.
    const moved = this.movedBetween(after, page.next);
    if (moved.length > 0) {
      const have = new Set<string>(records.map((r) => keyOf(r.kind, r.data.id)));
      for (const id of moved) {
        const b = this.store.blocks.get(id);
        if (!b || !this.canRead(p, { kind: "block", data: b } as WireRecord)) continue;
        for (const k of this.subtreeKeys(id)) {
          if (have.has(k)) continue;
          const r = this.store.record(k);
          if (r && this.canRead(p, r)) { records.push(withoutImportMarks(r)); have.add(k); }
        }
      }
    }
    // Zeilen, die der Server nicht lesen kann: ob der Gast sie sehen dürfte, lässt sich ohne ihren Inhalt nicht
    // prüfen. Er erfährt deshalb keinen Schlüssel, nur dass der Bereich unvollständig ist – damit sein Gerät aus der
    // Seite nicht schließt, etwas sei gelöscht.
    const { unreadable, ...rest } = page;
    return unreadable && unreadable.length > 0 ? { ...rest, records, deletions, incomplete: true } : { ...rest, records, deletions };
  }

  /**
   * Übernimmt, was der Principal ändern darf: Bearbeiten (oder voll) dort, wo der Record jetzt ist, *und* dort, wo er
   * hingeht; kein Workspace-Record, nichts für Lesen/Kommentieren. Abgelehnte Records kommen als Server-Kopie zurück
   * (der Client rollt zurück).
   */
  push(p: SharePrincipal, sync: SyncService, body: DecodedPush, owner = false): PushReply & { rejected: RecordKeyString[] } {
    if (p.kind === "owner") return { ...sync.pushDecoded(body, false, owner), rejected: [] };
    const pending = new Map<RecordKeyString, WireRecord>();
    for (const r of body.records) {
      const key = keyOf(r.kind, r.data.id);
      if (!this.store.record(key)) pending.set(key, r);
    }
    const direct = this.directRoles(p);
    const allowed: WireRecord[] = [];
    const rejected: RecordKeyString[] = [];
    for (const r of body.records) {
      const key = keyOf(r.kind, r.data.id);
      let destination = this.role(p, r, pending);
      const old = r.kind === "block" ? this.store.blocks.get(r.data.id) : undefined;
      if (r.kind === "block" && old && old.parent !== r.data.parent) {
        // Verschieben braucht Bearbeiten am Ziel (eine geteilte Seite lässt sich nicht aus dem Bereich ziehen).
        destination = undefined;
        for (const id of this.chainOfParent(r.data.parent, pending)) destination = maxRole(destination, direct.get(id));
      }
      const existing = this.store.record(key);
      const current = existing ? this.role(p, existing) : destination;
      // Papierkorb: was der Gast nicht sieht (fremd gelöscht), ändert er auch nicht – sonst holte er mit einem Record
      // ohne `trashedAt` Fremdes zurück, zöge es heraus oder machte es mit einem neuen `trashedAt` zu „seinem“.
      const into = r.kind === "block" ? this.chainOfParent(r.data.parent, pending) : this.chainOf(r, pending);
      const hidden = (existing !== undefined && !this.canRead(p, existing)) || this.trashOf(p, into) === "foreign";
      if (!hidden && canEdit(destination) && canEdit(current)) allowed.push(existing ? withImportMarksOf(r, existing) : r); // Merkfelder des Imports sieht er nicht, also behält sie der Server
      else rejected.push(key);
    }
    const deletions: RecordKeyString[] = [];
    // BSD-282: Wer nur bearbeiten darf, legt Seiten, Zeilen und Datenbanken in den Papierkorb (das ist eine Änderung
    // am Record), löscht sie aber nicht endgültig. Dazu gehört alles, was eine solche Löschung mitnähme (der Inhalt
    // der Seite) oder verwaisen ließe (ein Block, unter dem nach diesem Push noch eine Seite hängt).
    const kept = new Set<string>();
    const movedTo = new Map<string, string>();
    for (const r of allowed) if (r.kind === "block") movedTo.set(r.data.id, r.data.parent);
    const wanted: { key: RecordKeyString; record: WireRecord; role: ShareRole | undefined }[] = [];
    for (const k of body.deletions) {
      const r = this.store.record(k);
      const role = r ? this.role(p, r) : undefined;
      if (!r || !canEdit(role) || !this.canRead(p, r)) { rejected.push(k); continue; }
      wanted.push({ key: k, record: r, role });
      if (canShare(role)) continue;
      if (r.kind === "block" && this.store.isTrashable(r.data)) kept.add(r.data.id);
      else if (r.kind === "database") kept.add(r.data.blockID);
    }
    for (const w of wanted) {
      if (canShare(w.role)) { deletions.push(w.key); continue; }
      const chain = this.chainOf(w.record);
      const keepsPage = w.record.kind === "block" && this.holdsPage(w.record.data.id, movedTo);
      if (keepsPage || chain.some((id) => kept.has(id))) rejected.push(w.key);
      else deletions.push(w.key);
    }
    const accepted = new Set(deletions);
    const stamps = new Map([...body.stamps].filter(([k]) => accepted.has(k)));
    const who = ShareService.who(p);
    const settle = who ? this.assets.beforePush(who, allowed, deletions, (hash) => this.canReadAsset(p, hash)) : undefined;
    const reply = sync.pushDecoded({ records: allowed, deletions, stamps, seen: body.seen, guest: who ?? "guest" });
    settle?.();
    // Was dieser Push in den Papierkorb gelegt hat, merkt sich der Server als „von diesem Gast gelöscht“: nur das
    // sieht er dort weiter und kann es zurückholen. Maßgeblich ist, was jetzt im Store steht (ein älterer Stand des
    // Gastes verliert gegen einen neueren und zählt nicht).
    if (who) for (const r of allowed) {
      if (r.kind !== "block" || r.data.trashedAt === undefined) continue;
      if (this.store.blocks.get(r.data.id)?.trashedAt === r.data.trashedAt && this.trashedBy.get(r.data.id)?.at !== r.data.trashedAt) this.markTrashed(r.data.id, who, r.data.trashedAt);
    }
    for (const k of rejected) {
      const r = this.store.record(k);
      if (r && this.canRead(p, r)) reply.newer.push(r);
    }
    return { ...reply, newer: reply.newer.map(withoutImportMarks), rejected };
  }

  /**
   * Hängt unter dem Block (ihn selbst ausgenommen) noch eine Seite, Zeile oder eigene Datenbank? `movedTo`: neue
   * Eltern aus demselben Push (der Client zieht eingebettete Seiten vor dem Löschen heraus, BSD-99).
   */
  private holdsPage(id: string, movedTo: Map<string, string>): boolean {
    const stack = [...this.store.children("b:" + id)];
    while (stack.length) {
      const cur = stack.pop()!;
      const b = this.store.blocks.get(cur);
      if (!b) continue;
      const parent = movedTo.get(cur);
      if (parent !== undefined && parent !== b.parent && !this.chainOfParent(parent).includes(id)) continue;
      if (this.store.isTrashable(b)) return true;
      stack.push(...this.store.children("b:" + cur));
    }
    return false;
  }

  // MARK: Veröffentlichen

  /** Gehört die Datei (SHA-256) zu einem Record, den der Principal lesen darf? Der Hash allein genügt nicht (share-assets.ts). */
  canReadAsset(p: SharePrincipal, hash: string): boolean {
    if (p.kind === "owner") return true;
    return this.assets.records(hash).some((r) => this.canRead(p, r));
  }
}

/** Öffentliche Sicht eines Links (ohne Geheimnis-Hash). */
export function linkJSON(l: SharingLink, active: boolean) {
  return {
    id: l.id,
    kind: l.kind,
    role: l.role,
    pageID: l.pageID,
    label: l.label ?? null,
    active,
    createdAt: new Date(fromSwiftDate(l.createdAt)).toISOString(),
    ...(l.expiresAt !== undefined && Number.isFinite(new Date(fromSwiftDate(l.expiresAt)).getTime()) ? { expiresAt: new Date(fromSwiftDate(l.expiresAt)).toISOString() } : {}),
    ...(l.usesLeft !== undefined ? { usesLeft: l.usesLeft } : {}),
    ...(l.kind === "publish" ? { path: `/p/${l.id}`, allowEmbeds: l.allowEmbeds === true } : {}),
  };
}
