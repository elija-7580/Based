// ADR 0016 (E7): Echtzeit-Text für den neuen Block-Editor – ein Y.Text je Textblock in einem Y.Doc je Seite
// (Dokumentname `text:<seite>`, Y.Map „texts“: Block-ID → Y.Text). Struktur (Typ, Eltern, Reihenfolge, Props) bleibt
// in den Records und geht über Sync v2; nur der Text eines Blocks wird über Yjs gemergt.
//
// Abbildung RichText ⇄ Y.Text: gleiche Offsets (UTF-16). Marks sind Attribute (b, i, u, s, c, color, link).
// Erwähnungen und Formeln sind Text mit dem Attribut `mention` bzw. `eq` und einer eigenen `atom`-ID (damit zwei
// gleiche Erwähnungen nebeneinander zwei bleiben); ihre Länge ist ihr Text wie im Kern.
//
// Rollen (wie BSD-220, „nur der Server füllt“):
//  - Server: legt die Y.Texts aus den Records an, schreibt Y-Änderungen der Geräte als Records (Sync v2 → alle
//    Clients, auch Swift) und übernimmt Records von außen (MCP, Swift, Geräte ohne Echtzeit) per Diff ins Y.Doc.
//    Gepushte Records von Geräten, die gerade selbst an diesem Dokument hängen, übernimmt er nicht in ein schon
//    vorhandenes Y.Text: deren Text kommt über Yjs, ein Record kann dagegen schon veraltet sein.
//  - Gerät: Für Blöcke mit Y.Text ist das Y.Doc die Quelle. Eigene Befehle (Records) gehen per Diff ins Y.Text;
//    Records von außen und Y-Änderungen anderer werden aus dem Y.Doc abgeleitet („derived“, nicht gepusht). Ein Block
//    ohne Y.Text (gerade neu angelegt) läuft über Records, bis der Server sein Y.Text anlegt; was man bis dahin
//    tippt, geht beim ersten Binden ins Y.Text.
//
// Das alte Seiten-Y.Doc (`page:<id>`, y-prosemirror) gibt es nicht mehr (BSD-407 Teil 4c): sein Inhalt stand immer in
// den Records, aus denen dieses Dokument gefüllt wird.
import { alignTextUnits, arrivedText, blockCommands, isPageLike, mergeConcurrentText, plainText, runsOf, textDistance, toRichText, type Block, type RichText, type StoreChange, type WorkspaceStore } from "@based/core";
import * as Y from "yjs";

/** Y.Map mit den Texten im Dokument. */
export const TEXTS = "texts";
/** Dokumentname auf dem Server. */
export const textDocName = (rootID: string) => `text:${rootID}`;
/** Origin für Änderungen aus dem Store (Server: Records → Y; Gerät: eigene Befehle → Y). */
export const TEXT_STORE_ORIGIN = { source: "based-text-store" } as const;
/** Origin für Änderungen aus einem anderen Fenster dieses Geräts (Gerät; `CollabBinder`). */
export const WINDOW_ORIGIN = { source: "based-window" } as const;

const MARK_KEYS = ["b", "i", "u", "s", "c", "color", "link"] as const;
type Attrs = Record<string, unknown>;
interface Run { t: string; m: Attrs; mention?: unknown; eq?: string }

// MARK: Abbildung

/** RichText eines Blocks als Läufe (Marks ohne leere Werte). */
function runsFrom(text: RichText | undefined): Run[] {
  return runsOf(text).map((r) => {
    const run: Run = { t: r.t, m: { ...r.m } };
    if (r.mention !== undefined) run.mention = r.mention;
    if (r.eq !== undefined) run.eq = r.eq;
    return run;
  });
}

/** Attribute eines Laufs für Y.Text – alle bekannten Schlüssel, nicht gesetzte als `null` (sonst erbt Yjs von links). */
function attrsOf(r: Run, atom?: string): Attrs {
  const a: Attrs = {};
  for (const k of MARK_KEYS) {
    const v = r.m[k];
    a[k] = v === undefined || v === false ? null : v;
  }
  a.mention = r.mention ?? null;
  a.eq = r.eq ?? null;
  a.atom = r.mention !== undefined || r.eq !== undefined ? atom ?? newAtom() : null;
  return a;
}

const newAtom = () => globalThis.crypto.randomUUID().slice(0, 8);

/** Y.Text → RichText (wie im Record gespeichert: zusammengefasst, reiner Text als String, leer = undefined). */
export function richTextOf(ytext: Y.Text): RichText | undefined {
  const raw: Record<string, unknown>[] = [];
  for (const op of ytext.toDelta() as { insert?: unknown; attributes?: Attrs }[]) {
    if (typeof op.insert !== "string" || op.insert === "") continue;
    const at = op.attributes ?? {};
    const run: Record<string, unknown> = { t: op.insert };
    const m: Attrs = {};
    for (const k of MARK_KEYS) if (at[k] !== undefined && at[k] !== null && at[k] !== false) m[k] = at[k];
    if (Object.keys(m).length) run.m = m;
    if (at.mention !== undefined && at.mention !== null) run.mention = at.mention;
    if (typeof at.eq === "string") run.eq = at.eq;
    raw.push(run);
  }
  const t = toRichText(runsOf(raw as never));
  return t === "" ? undefined : t;
}

/** Ein Zeichen mit seinen Attributen, zum Vergleichen (Atome als Ganzes). Ganze Codepoints: Yjs zerstört halbierte Emoji. */
interface Piece { t: string; key: string; run: Run; atom?: string }

function piecesOfRuns(runs: readonly Run[]): Piece[] {
  const out: Piece[] = [];
  for (const r of runs) {
    const key = JSON.stringify(attrsOf(r, ""));
    if (r.mention !== undefined || r.eq !== undefined) out.push({ t: r.t, key, run: r });
    else for (const t of r.t) out.push({ t, key, run: r });
  }
  return out;
}

function piecesOfY(ytext: Y.Text): Piece[] {
  const runs: (Run & { atom?: string })[] = [];
  for (const op of ytext.toDelta() as { insert?: unknown; attributes?: Attrs }[]) {
    if (typeof op.insert !== "string") continue;
    const at = op.attributes ?? {};
    const m: Attrs = {};
    for (const k of MARK_KEYS) if (at[k] !== undefined && at[k] !== null && at[k] !== false) m[k] = at[k];
    const run: Run & { atom?: string } = { t: op.insert, m };
    if (at.mention !== undefined && at.mention !== null) run.mention = at.mention;
    if (typeof at.eq === "string") run.eq = at.eq;
    if (typeof at.atom === "string") run.atom = at.atom;
    runs.push(run);
  }
  const out: Piece[] = [];
  for (const r of runs) {
    const key = JSON.stringify(attrsOf(r, ""));
    if (r.mention !== undefined || r.eq !== undefined) out.push({ t: r.t, key, run: r, ...(r.atom ? { atom: r.atom } : {}) });
    else for (const t of r.t) out.push({ t, key, run: r });
  }
  return out;
}

const samePiece = (a: Piece, b: Piece) => a.t === b.t && a.key === b.key;

/**
 * Gleiche Teile behalten ihre Yjs-IDs, auch zwischen zwei Änderungen in einem Record. Sonst könnten zwei
 * getrennte Fenster denselben unveränderten Text löschen und beim Abgleich zwei neue Kopien einfügen (Issue 781).
 */
export function writeRuns(ytext: Y.Text, text: RichText | undefined): boolean {
  const target = piecesOfRuns(runsFrom(text));
  const cur = piecesOfY(ytext);
  let p = 0;
  while (p < cur.length && p < target.length && samePiece(cur[p]!, target[p]!)) p++;
  let s = 0;
  while (s < cur.length - p && s < target.length - p && samePiece(cur[cur.length - 1 - s]!, target[target.length - 1 - s]!)) s++;
  const oldMid = cur.slice(p, cur.length - s);
  const newMid = target.slice(p, target.length - s);
  if (oldMid.length === 0 && newMid.length === 0) return false;
  const offset = (pieces: Piece[], n: number) => pieces.slice(0, n).reduce((x, q) => x + q.t.length, 0);
  const from = offset(cur, p);
  const sameText = oldMid.length === newMid.length && oldMid.every((q, i) => q.t === newMid[i]!.t && !q.run.mention && !newMid[i]!.run.mention && !q.run.eq && !newMid[i]!.run.eq);
  if (sameText) {
    // Nur Formatierung: abschnittsweise umformatieren.
    let pos = from;
    for (let i = 0; i < newMid.length;) {
      let j = i;
      let len = 0;
      while (j < newMid.length && newMid[j]!.key === newMid[i]!.key) { len += newMid[j]!.t.length; j++; }
      ytext.format(pos, len, attrsOf(newMid[i]!.run));
      pos += len;
      i = j;
    }
    return true;
  }
  if (oldMid.length && newMid.length) {
    const unit = (q: Piece) => ({ ...q.run, t: q.t });
    const at = alignTextUnits(oldMid.map(unit), newMid.map(unit));
    let start = 0, next = 0, pos = from;
    for (let i = 0; i < oldMid.length; i++) {
      const j = at[i]!;
      if (j < 0) continue;
      if (start < i || next < j) replacePieces(ytext, pos, oldMid.slice(start, i), newMid.slice(next, j));
      while (next < j) pos += newMid[next++]!.t.length;
      // Auch bei gleichzeitigem Einfügen und Formatieren bleiben die ursprünglichen Zeichen erhalten.
      const before = oldMid[i]!, after = newMid[next++]!;
      let len = after.t.length;
      if (before.key !== after.key) {
        if (after.run.mention === undefined && after.run.eq === undefined) {
          while (i + 1 < at.length && at[i + 1] === next && newMid[next]!.key === after.key && oldMid[i + 1]!.key !== after.key) {
            len += newMid[next++]!.t.length;
            i++;
          }
        }
        ytext.format(pos, len, attrsOf(after.run, before.atom));
      }
      pos += len;
      start = i + 1;
    }
    replacePieces(ytext, pos, oldMid.slice(start), newMid.slice(next));
  } else replacePieces(ytext, from, oldMid, newMid);
  return true;
}

function replacePieces(ytext: Y.Text, from: number, oldMid: Piece[], newMid: Piece[]) {
  const delLen = oldMid.reduce((x, q) => x + q.t.length, 0);
  if (delLen > 0) ytext.delete(from, delLen);
  let pos = from;
  for (let i = 0; i < newMid.length;) {
    const q = newMid[i]!;
    if (q.run.mention !== undefined || q.run.eq !== undefined) {
      ytext.insert(pos, q.t, attrsOf(q.run));
      pos += q.t.length;
      i++;
      continue;
    }
    let j = i;
    let str = "";
    while (j < newMid.length && newMid[j]!.key === q.key && newMid[j]!.run.mention === undefined && newMid[j]!.run.eq === undefined) { str += newMid[j]!.t; j++; }
    ytext.insert(pos, str, attrsOf(q.run));
    pos += str.length;
    i = j;
  }
}

/** Was davon aus Records kam: Das schreibt nur, wer das Y.Text angelegt hat, der Server. Der Rest ist live getippt. */
function fromRecords(ytext: Y.Text): string {
  let out = "";
  for (let i = ytext._start; i; i = i.right) if (!i.deleted && i.id.client === ytext._item?.id.client && i.content instanceof Y.ContentString) out += i.content.str;
  return out;
}

/** Eine Änderung an einem Block, dessen Y.Text noch fehlt. `remote`: von außen, sonst hier getippt. */
interface Step { before: RichText | undefined; after: RichText | undefined; remote: boolean }
const MAX_STEPS = 200;
/** Der Text `base` mit dem, was in `steps` von außen dazukam. */
const withRemote = (base: RichText | undefined, steps: readonly Step[]) => steps.reduce((text, s) => (s.remote ? mergeConcurrentText(s.before, text, s.after) : text), base);

// MARK: Welche Blöcke

/** Textblöcke einer Seite (auch in Spalten, Toggles, Listen) – nicht in Unterseiten, Datenbanken oder Synced Blocks. */
export function textBlocksOf(store: WorkspaceStore, rootID: string): Set<string> {
  const out = new Set<string>();
  const walk = (id: string, depth: number) => {
    if (depth > 200) return;
    for (const c of store.children("b:" + id)) {
      const b = store.blocks.get(c);
      if (!b || b.trashedAt !== undefined) continue;
      if (isPageLike(b) || b.type === "databaseInline" || b.type === "syncedBlock" || b.type === "table") continue;
      if (blockCommands.TEXT_TYPES.has(b.type)) out.add(c);
      walk(c, depth + 1);
    }
  };
  walk(rootID, 0);
  return out;
}

/** Liegt der Block (noch) in dieser Seite? `trashed`: auch unter etwas, das gerade in den Papierkorb kam. */
function inRoot(store: WorkspaceStore, rootID: string, b: Block | undefined, trashed = false): boolean {
  for (let cur = b, n = 0; cur && n < 400; n++) {
    if (cur.trashedAt !== undefined && !trashed) return false;
    if (!cur.parent.startsWith("b:")) return false;
    const pid = cur.parent.slice(2);
    if (pid === rootID) return true;
    const p = store.blocks.get(pid);
    if (!p || isPageLike(p) || p.type === "databaseInline" || p.type === "syncedBlock" || p.type === "table") return false;
    cur = p;
  }
  return false;
}

// MARK: Sitzung

/** Text eines Blocks, wie er über Yjs hinausging. */
export type LiveText = readonly [blockID: string, text: RichText | undefined];
/** So viele unbestätigte Texte je Block, und so viele Zeichen zusammen (die Verbindung bestätigt sonst nach Millisekunden). */
const MAX_UNCONFIRMED = 200;
const MAX_UNCONFIRMED_CHARS = 200_000;
const mostTexts = (text: RichText | undefined) => Math.max(8, Math.min(MAX_UNCONFIRMED, Math.floor(MAX_UNCONFIRMED_CHARS / (1 + plainText(text).length))));
/** So lange kann ein bestätigter Text beim Server noch ungespeichert sein (er speichert spätestens nach 10 s). */
const RECENT_MS = 15_000;
/** Einer davon ist älter: Der steht beim Server auf der Platte. */
const fresh = <T extends { at: number }>(texts: readonly T[]): T[] => texts.slice(Math.max(0, texts.findLastIndex((t) => t.at < Date.now() - RECENT_MS)));
/** So lange wartet der Server nach einem fehlgeschlagenen Schreiben, bevor er es noch einmal versucht. */
const RETRY_MS = 5000;
/** So lange wartet ein Gerät darauf, dass der als Record schon bekannte Text der anderen auch über Yjs kommt. */
const BIND_MS = 5000;

export interface TextSessionOptions {
  doc: Y.Doc;
  role: "server" | "device";
  /** Server: Sammelzeit für Y-Änderungen der Geräte, bevor sie als Records geschrieben werden (Standard 120 ms). */
  debounceMs?: number;
  /** Server: So lange liegt zwischen zwei solchen Schreibvorgängen mindestens (Standard 0). `flush` wartet nicht darauf. */
  minGapMs?: number;
  /** Server: Knoten der Geräte, die gerade an diesem Dokument hängen (Awareness). */
  participants?: () => ReadonlySet<string>;
  /** Gerät: ein anderer hat den Text eines Blocks geändert (für die Schreibmarke: `delta` wie Y.Text). */
  onRemoteEdit?: (blockID: string, delta: readonly { insert?: unknown; delete?: number | undefined; retain?: number | undefined }[]) => void;
  onError?: (error: unknown) => void;
  /**
   * Gerät: Texte, die über Yjs hinausgingen oder kamen. `confirmed`: Der Server hat sie; sonst je Block die möglichen
   * Stände in Reihenfolge, weil offen blieb, wie viel davon ankam.
   */
  onSent?: (texts: readonly LiveText[], confirmed: boolean) => void;
  /**
   * Server: läuft, bevor Y-Änderungen als Records geschrieben werden (Y-Zustand sichern, prüfen, was Gäste schreiben).
   * Was es zurückgibt, läuft danach.
   */
  beforeRecords?: (blocks: readonly Block[]) => (() => void) | void;
  /** Server: Taugt dieser Text für einen Record? Sonst bleibt der Block, wie er ist. */
  accepts?: (block: Block) => boolean;
}

export class TextSession {
  readonly texts: Y.Map<Y.Text>;
  private writing = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dueAt = 0;
  /** Server: wann zuletzt Y-Änderungen als Records geschrieben wurden (`performance.now`, unabhängig von der Uhrzeit). */
  private wroteAt = -Infinity;
  private readonly pending = new Set<string>();
  /** Gerät: lokal geänderte Blöcke ohne Y.Text und was seither geschah (das Eigene geht beim Binden ins Y.Text). */
  private readonly unbound = new Map<string, Step[]>();
  private readonly bindTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Gerät: hier geänderte Blöcke, deren Text der Server noch nicht bestätigt hat. */
  private readonly unconfirmed = new Map<string, (RichText | undefined)[]>();
  /** Gerät: die letzten bestätigten Texte je Block (`close`). */
  private readonly recent = new Map<string, { at: number; text: RichText | undefined }[]>();
  private readonly unobserve: () => void;
  private readonly writes = (id: string, soon = false) => (this.texts.has(id) && !this.unbound.has(id)) || (soon && inRoot(this.store, this.rootID, this.store.blocks.get(id)));
  private readonly onY: (events: Y.YEvent<Y.AbstractType<unknown>>[], tx: Y.Transaction) => void;

  constructor(readonly store: WorkspaceStore, readonly rootID: string, private readonly opts: TextSessionOptions) {
    this.texts = opts.doc.getMap<Y.Text>(TEXTS);
    if (opts.role === "server") this.guarded(() => this.fill());
    else this.guarded(() => {
      for (const [id, yt] of this.texts) this.keep(id, [richTextOf(yt)]);
      const changed = this.materialize([...this.texts.keys()]);
      if (changed.length > 0) opts.onSent?.(changed, false);
    });

    this.onY = (events, tx) => {
      if (this.closed || tx.origin === TEXT_STORE_ORIGIN) return;
      const changed = new Set<string>();
      for (const ev of events) {
        if (ev.target === this.texts) {
          for (const [key, change] of (ev as Y.YMapEvent<Y.Text>).changes.keys) {
            if (change.action === "delete") continue;
            changed.add(key);
            // Gerät: ein neues Y.Text für einen Block, in den hier schon getippt wurde → lokaler Stand geht hinein.
            if (this.unbound.has(key)) this.bindLocal(key);
          }
        } else if (ev.target instanceof Y.Text) {
          const id = ev.path[0];
          if (typeof id !== "string") continue;
          changed.add(id);
          if (this.unbound.has(id)) this.bindLocal(id);
          else if (opts.role === "device") opts.onRemoteEdit?.(id, (ev as Y.YTextEvent).delta);
        }
      }
      if (changed.size === 0) return;
      if (opts.role === "device") {
        this.guarded(() => {
          this.materialize([...changed]);
          this.received(changed, tx.origin === WINDOW_ORIGIN);
        });
      }
      else this.schedule(changed);
    };
    this.texts.observeDeep(this.onY);
    if (opts.role === "device") store.liveText.add(this.writes);

    this.unobserve = store.observe((change) => {
      if (this.writing || this.closed) return;
      const ids = change.keys.filter((k) => k.startsWith("block:")).map((k) => k.slice(6));
      if (ids.length === 0) return;
      this.guarded(() => {
        if (opts.role === "server") this.fromStoreServer(ids, change.origin, change.before);
        else this.fromStoreDevice(ids, change.origin, change.before);
      });
    });
  }

  private guarded(fn: () => void) {
    if (!this.opts.onError) return fn();
    try {
      fn();
    } catch (e) {
      this.opts.onError(e);
    }
  }

  /** Server: alle Textblöcke der Seite ins Y.Doc (neue anlegen, abweichende per Diff, gelöschte weg). */
  fill() {
    const want = textBlocksOf(this.store, this.rootID);
    this.opts.doc.transact(() => {
      for (const id of want) this.toY(id);
      for (const key of [...this.texts.keys()]) if (!want.has(key)) this.texts.delete(key);
    }, TEXT_STORE_ORIGIN);
  }

  /** Record → Y.Text (legt es an, wenn es fehlt). */
  private toY(id: string): void {
    const b = this.store.blocks.get(id);
    if (!b) return;
    let yt = this.texts.get(id);
    if (!yt) {
      yt = new Y.Text();
      this.texts.set(id, yt);
    }
    writeRuns(yt, b.text);
  }

  private fromStoreServer(ids: string[], origin: string, before: StoreChange["before"]) {
    const parts = origin === "remote" ? this.opts.participants?.() : undefined;
    const doc = this.opts.doc;
    const stale: string[] = [], moved: string[] = [];
    // Getippt, aber noch nicht als Record geschrieben: Wer den Record änderte, kannte das nicht. Beides bleibt.
    const both = (id: string, b: Block): boolean => {
      const old = before?.get(`block:${id}`), yt = this.texts.get(id);
      // War er schon vorher woanders, gehört sein Text dem Dokument dort
      if (!yt || old?.kind !== "block" || !this.pending.has(id) || !inRoot(this.store, this.rootID, old.data, true)) return false;
      const typed = richTextOf(yt), merged = mergeConcurrentText(old.data.text, b.text, typed);
      if (JSON.stringify(merged) !== JSON.stringify(typed ?? "")) writeRuns(yt, merged);
      return true;
    };
    doc.transact(() => {
      // Auf eine andere Seite gezogen: Das Getippte kommt noch in den Record, bevor sein Y.Text hier verschwindet
      for (const id of ids) {
        const b = this.store.blocks.get(id);
        if (b && b.trashedAt === undefined && blockCommands.TEXT_TYPES.has(b.type) && !inRoot(this.store, this.rootID, b) && both(id, b)) moved.push(id);
      }
    }, TEXT_STORE_ORIGIN);
    // Mit einer Spalte oder einem Toggle ziehen auch die Blöcke darin um, ohne selbst geändert zu sein
    const gone = ids.some((id) => {
      const b = this.store.blocks.get(id), old = before?.get(`block:${id}`);
      return b !== undefined && old?.kind === "block" && old.data.parent !== b.parent && !inRoot(this.store, this.rootID, b, true) && inRoot(this.store, this.rootID, old.data, true);
    });
    const inside = gone ? [...this.texts.keys()].filter((id) => !ids.includes(id) && !inRoot(this.store, this.rootID, this.store.blocks.get(id), true)) : [];
    moved.push(...inside.filter((id) => this.pending.has(id)));
    if (moved.length > 0) this.materialize(moved, true);
    doc.transact(() => {
      for (const id of inside) this.texts.delete(id);
      for (const id of ids) {
        const b = this.store.blocks.get(id);
        const has = this.texts.has(id);
        const want = b !== undefined && blockCommands.TEXT_TYPES.has(b.type) && inRoot(this.store, this.rootID, b);
        if (!want) {
          if (has) this.texts.delete(id);
          continue;
        }
        // Text eines Geräts, das selbst über Yjs schreibt: kommt über das Y.Doc. Der Record kann älter sein und trotzdem
        // den neueren Stempel haben (er gewinnt dann LWW) – deshalb die Records wieder aus dem Y.Doc ableiten.
        if (has && parts && b.stamp && parts.has(b.stamp.node)) {
          stale.push(id);
          continue;
        }
        if (both(id, b)) continue; // `flush` schreibt es gleich als Record
        this.toY(id);
      }
    }, TEXT_STORE_ORIGIN);
    if (stale.length) this.schedule(stale, true);
  }

  private fromStoreDevice(ids: string[], origin: string, before: StoreChange["before"]) {
    const remote = origin === "remote" || origin === "load" || origin === "import";
    const toWrite: string[] = [];
    this.opts.doc.transact(() => {
      for (const id of ids) {
        const yt = this.texts.get(id);
        const b = this.store.blocks.get(id);
        if (!b || !blockCommands.TEXT_TYPES.has(b.type)) continue;
        const steps = this.unbound.get(id);
        if (!yt || steps) {
          if (!steps && (remote || !inRoot(this.store, this.rootID, b))) continue;
          const old = before?.get(`block:${id}`);
          this.noteStep(id, { before: old?.kind === "block" ? old.data.text : undefined, after: b.text, remote });
          if (yt && remote) this.bindLocal(id);
          continue;
        }
        if (remote) toWrite.push(id);
        else if (writeRuns(yt, b.text)) this.sent(id, b.text);
      }
    }, TEXT_STORE_ORIGIN);
    // Records von außen: Y ist die Quelle (der Record vom Server kann älter sein als das Y.Doc).
    if (toWrite.length) this.materialize(toWrite);
  }

  private noteStep(id: string, step: Step) {
    let steps = [...(this.unbound.get(id) ?? []), step];
    if (steps.length > MAX_STEPS) steps = [{ before: withRemote(steps[0]!.before, steps.slice(0, 2)), after: steps[1]!.after, remote: false }, ...steps.slice(2)];
    this.unbound.set(id, steps);
  }

  /**
   * Gerät: erstes Y.Text für einen hier schon bearbeiteten Block. Hinein geht nur das hier Getippte: Was die anderen
   * schrieben, steht vielleicht schon im Record, kommt aber über Yjs mit ihren eigenen Items; von hier noch einmal
   * eingefügt, stünde es doppelt da. Fehlt davon noch etwas, wartet der Block.
   */
  private bindLocal(id: string, late = false) {
    // Der lokale Text von jetzt (ein Record vom Server, der gleich noch kommen kann, ist älter); geschrieben wird nach
    // dem laufenden Y-Ereignis. Bis dahin bleibt der Block „ungebunden“ (nicht aus dem Y.Doc abgeleitet).
    const local = this.store.blocks.get(id)?.text, steps = this.unbound.get(id);
    queueMicrotask(() => {
      if (this.closed || !steps || !this.unbound.has(id)) return;
      const yt = this.texts.get(id);
      if (!yt || !this.store.blocks.has(id)) return void this.unbound.delete(id);
      // Mit einem Stand von hier angelegt? Dann ist er der gemeinsame, sonst der von vor dem ersten Tippen.
      const now = richTextOf(yt), filled = fromRecords(yt), own = steps.findLastIndex((s) => plainText(s.after) === filled);
      const known = withRemote(own < 0 ? steps[0]!.before : steps[own]!.after, steps.slice(own + 1));
      const there = arrivedText(undefined, known, now);
      if (!late && textDistance(known, there) > 0) {
        if (!this.bindTimers.has(id)) this.bindTimers.set(id, setTimeout(() => this.bindLocal(id, true), BIND_MS));
        return;
      }
      this.unbound.delete(id);
      clearTimeout(this.bindTimers.get(id));
      this.bindTimers.delete(id);
      const text = mergeConcurrentText(there, mergeConcurrentText(known, local, there), now);
      this.guarded(() => {
        this.opts.doc.transact(() => { if (writeRuns(yt, text)) this.sent(id, text); }, TEXT_STORE_ORIGIN);
        if (this.opts.onRemoteEdit && plainText(local) !== plainText(text)) {
          // Die Schreibmarke steht noch im Text von hier
          const shown = new Y.Doc().getText();
          writeRuns(shown, local);
          shown.observe((ev) => this.opts.onRemoteEdit!(id, ev.delta));
          writeRuns(shown, text);
        }
        this.materialize([id]);
      });
    });
  }

  /** `correct`: Im Record steht etwas Älteres als eben noch. Das wartet den Abstand nicht ab. */
  private schedule(ids: Iterable<string>, correct = false) {
    for (const id of ids) this.pending.add(id);
    const ms = this.opts.debounceMs ?? 120;
    if (ms <= 0) return this.guarded(() => this.flush());
    if (this.timer !== undefined && !correct) return;
    this.arm(correct ? ms : Math.max(ms, this.wroteAt + (this.opts.minGapMs ?? 0) - performance.now()));
  }

  /** `flush` nach `ms`; wartet schon eines, gilt das frühere. */
  private arm(ms: number) {
    const due = performance.now() + ms;
    if (this.timer !== undefined && this.dueAt <= due) return;
    clearTimeout(this.timer);
    this.dueAt = due;
    this.timer = setTimeout(() => this.guarded(() => this.flush()), ms);
  }

  /** Server: gesammelte Y-Änderungen jetzt als Records schreiben. */
  flush() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const ids = [...this.pending];
    this.pending.clear();
    if (ids.length === 0) return;
    this.wroteAt = performance.now();
    const again = () => {
      for (const id of ids) this.pending.add(id);
      if (!this.closed) this.arm(RETRY_MS);
    };
    try {
      this.materialize(ids);
    } catch (e) {
      again();
      throw e;
    }
    // Ließ es sich nicht speichern (Platte voll), meldet das der Store, nicht `transact`
    if (this.store.isReadOnly) again();
  }

  /** Wie `flush`; ein Fehler geht an `onError`, der Text bleibt vorgemerkt. */
  flushSafely() {
    if (!this.closed && this.pending.size > 0) this.guarded(() => this.flush());
  }

  /**
   * Server, vor dem Einspielen eines Pushs: Was über Yjs schon da ist, aber noch nicht als Record steht, kennt kein
   * Gerät ohne Echtzeit-Text. Als Record geschrieben ist es der neuere Stand; das Gerät führt dann seine Änderung damit
   * zusammen. Sonst löschte der Abgleich gegen dessen Record genau diese Zeichen aus dem Y.Doc.
   */
  settle(records: readonly { id: string; node: string | undefined }[]) {
    if (this.closed || this.pending.size === 0) return;
    const parts = this.opts.participants?.();
    if (records.some((r) => this.pending.has(r.id) && !(r.node !== undefined && parts?.has(r.node)))) this.guarded(() => this.flush());
  }

  /** Server: Getippt, aber noch nicht als Record geschrieben. */
  isUnwritten(id: string): boolean {
    return this.pending.has(id);
  }
  get unwritten(): ReadonlySet<string> {
    return this.pending;
  }
  get hasUnwritten(): boolean {
    return this.pending.size > 0;
  }

  private sent(id: string, text: RichText | undefined) {
    this.unconfirmed.set(id, [...(this.unconfirmed.get(id) ?? []), text].slice(-mostTexts(text)));
  }

  private keep(id: string, texts: readonly (RichText | undefined)[]) {
    const at = Date.now(), all = fresh([...(this.recent.get(id) ?? []), ...texts.map((text) => ({ at, text }))]);
    this.recent.set(id, all.slice(-mostTexts(all.at(-1)?.text)));
  }

  /** Kam etwas vom Server und ist hier nichts unbestätigt, hat er genau diesen Text. Aus einem anderen Fenster (`local`): nicht. */
  private received(ids: Iterable<string>, local: boolean) {
    const same: LiveText[] = [];
    for (const id of ids) {
      const yt = this.texts.get(id);
      if (!yt || this.unbound.has(id)) continue;
      if (local || this.unconfirmed.has(id)) this.sent(id, richTextOf(yt));
      else {
        same.push([id, richTextOf(yt)]);
        this.keep(id, [richTextOf(yt)]);
      }
    }
    if (same.length > 0) this.opts.onSent?.(same, true);
  }

  /** Gerät: Der Server hat alles bis hierher. */
  confirmed() {
    const texts = [...this.unconfirmed].flatMap(([id, list]): LiveText[] => {
      const yt = this.texts.get(id);
      this.keep(id, list);
      return yt ? [[id, richTextOf(yt)]] : [];
    });
    this.unconfirmed.clear();
    if (texts.length > 0) this.opts.onSent?.(texts, true);
  }

  /** Server: Der Text dieses Blocks kommt von diesem Gerät über Yjs. */
  isLive(id: string, node: string): boolean {
    return !this.closed && this.texts.has(id) && inRoot(this.store, this.rootID, this.store.blocks.get(id), true) && this.opts.participants?.().has(node) === true;
  }

  /** Y.Text → Records (Server: normale Transaktion, wird gepusht; Gerät: „derived“, wird nicht gepusht). */
  private materialize(ids: readonly string[], elsewhere = false): LiveText[] {
    const changes: [string, RichText | undefined][] = [], next: Block[] = [];
    for (const id of ids) {
      const yt = this.texts.get(id);
      const b = this.store.blocks.get(id);
      if (!yt || !b || b.trashedAt !== undefined || !blockCommands.TEXT_TYPES.has(b.type)) continue;
      if (this.opts.role === "device" && this.unbound.has(id)) continue;
      // Ein Block einer anderen Seite gehört deren Dokument
      if (!elsewhere && !inRoot(this.store, this.rootID, b, true)) continue;
      const text = richTextOf(yt);
      if (JSON.stringify(text ?? "") === JSON.stringify(b.text ?? "")) continue;
      const { text: _old, ...rest } = b, block = (text === undefined ? rest : { ...rest, text }) as Block;
      if (this.opts.accepts && !this.opts.accepts(block)) continue;
      changes.push([id, text]);
      next.push(block);
    }
    if (changes.length === 0) return changes;
    const after = this.opts.beforeRecords?.(next);
    this.writing = true;
    try {
      this.store.transact("Edit", (tx) => {
        for (const [id, text] of changes) tx.update(id, (x) => {
          if (text === undefined) delete x.text;
          else x.text = text;
        });
      }, this.opts.role === "device" ? { derived: true } : { undoable: false });
    } finally {
      this.writing = false;
      after?.();
    }
    return changes;
  }

  close() {
    if (this.closed) return;
    this.store.liveText.delete(this.writes);
    // Bestätigt heißt: beim Server im Speicher. Startet er neu, bevor er speichern konnte (Platte voll), steht dort ein
    // Text von davor. Und was er nicht mehr bestätigt hat, kam vielleicht trotzdem an.
    const left = [
      ...[...this.recent].flatMap(([id, list]) => (fresh(list).length > 1 ? fresh(list).map((r): LiveText => [id, r.text]) : [])),
      ...[...this.unconfirmed].flatMap(([id, list]) => list.map((t): LiveText => [id, t])),
    ];
    this.unconfirmed.clear();
    if (left.length > 0) this.opts.onSent?.(left, false);
    if (this.opts.role === "server") this.flush();
    this.closed = true;
    clearTimeout(this.timer);
    for (const t of this.bindTimers.values()) clearTimeout(t);
    this.unobserve();
    this.texts.unobserveDeep(this.onY);
  }
}
