// BSD-220 Teil 3: Geräte-Seite von `/collab` (Echtzeit-Text). Entscheidet je Dokument-Wurzel, ob der Editor auf einem
// mit dem Server abgeglichenen Y.Doc arbeitet, und hält die Verbindung (eine je Wurzel, geteilt wie die Sitzung).
//
// Abstammung (docs/server.md, „Nur der Server füllt“): Ein Y.Doc darf nur dann mit dem Server abgeglichen werden,
// wenn es vom Server abstammt (`based.origin = "server"`). Ein lokal aus Records gefüllter Stand hätte andere
// Yjs-Items für denselben Text – beim Zusammenführen stünde alles doppelt da. Deshalb:
// - gespeicherter Stand vom Server → sofort damit öffnen und verbinden (geht auch offline weiter);
// - sonst leer verbinden und auf den ersten Abgleich warten; klappt der nicht rechtzeitig (offline, kein Zugriff),
//   arbeitet der Editor wie ohne /collab (Records + Sync v2) und versucht es beim nächsten Öffnen wieder.
// Nach einer Unterbrechung gibt es für dieselbe Eingabe zwei Wege zum Server: das Y.Doc und den Record (Sync v2). Kommt
// der Record zuerst an, legt der Server eigene Yjs-Items dafür an, und mit dem Y.Doc des Geräts steht der Text doppelt
// da. Deshalb verbindet sich eine getrennte Wurzel nicht von selbst wieder: Der Sync ruft vor jedem Push `settle`.
// Dann ist entweder zuerst das Y.Doc abgeglichen, oder es wird verworfen, und der Text geht nur über die Records.
// Die Verbindung selbst (Hocuspocus-Provider, Token) baut die Hülle (`connect`); hier liegt nur die Regel.
import * as Y from "yjs";
import { textDocName, type LiveText } from "./text-session.js";
import { LOAD_ORIGIN, type YDocStore } from "./ydoc-store.js";

/** Y.Map mit Metadaten im Dokument (wie apps/server/src/collab.ts). */
export const COLLAB_META_MAP = "based";
export const COLLAB_META_ORIGIN = "origin";

/**
 * ADR 0016 (E7): Präsenz über die Awareness des Providers (y-protocols): wer gerade wo in der Seite ist. Nur die
 * Teile, die der Editor braucht, damit Tests ohne Provider auskommen.
 */
export interface PresenceChannel {
  readonly clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  setLocalStateField(field: string, value: unknown): void;
  on(event: "change", fn: () => void): void;
  off(event: "change", fn: () => void): void;
}

/** Eine offene Verbindung eines Y.Doc mit dem Server. */
export interface CollabConnection {
  /** Erfüllt nach dem ersten vollständigen Abgleich. */
  synced: Promise<void>;
  destroy(): void;
  /** Meldet jeden Abbruch nach dem ersten Abgleich. Die Verbindung kommt dann nur über `resume` zurück. */
  onLost?(fn: () => void): void;
  /** Wieder verbinden; erfüllt, sobald der Server alles hat, was hier getippt wurde. */
  resume?(): Promise<void>;
  /** Meldet jedes Mal, wenn der Server alles hat, was bis dahin hier getippt wurde. */
  onAcked?(fn: () => void): void;
  /** Präsenz (Awareness), wenn der Provider sie hat. */
  presence?: PresenceChannel | undefined;
}

export interface CollabHandle {
  readonly doc: Y.Doc;
  readonly presence?: PresenceChannel | undefined;
  release(): void;
  /** Das Dokument gilt nicht mehr (`settle`): Sitzung schließen, über Records weiterarbeiten, später neu öffnen. */
  onDropped(fn: () => void): void;
  /** Der Server hat alles bis hierher. */
  onAcked?(fn: () => void): void;
  /** Über Yjs hinausgegangene Texte weitergeben (`CollabBinderOptions.onSent`). */
  sent?(texts: readonly LiveText[], confirmed: boolean): void;
}

/** Was der Editor braucht: ein abgeglichenes Y.Doc für eine Wurzel – oder `undefined` (ohne /collab arbeiten). */
export interface CollabSource {
  open(rootID: string): Promise<CollabHandle | undefined>;
}

export interface CollabBinderOptions {
  /** Verbindung aufbauen; `undefined` = gerade kein Echtzeit-Text (aus, kein Server). */
  connect: (name: string, doc: Y.Doc) => CollabConnection | undefined;
  /** Gespeicherte Y-Zustände (dieselbe Ablage wie der Editor). */
  docStore: YDocStore;
  /** ADR 0016 (E7): Dokumentname je Wurzel (Standard `text:<id>`; `page:<id>` weist der Server seit BSD-407 Teil 4c ab). */
  docName?: (rootID: string) => string;
  /** Nur diese Wurzeln (der Server kennt nur Seiten). Standard: alle. */
  accepts?: (rootID: string) => boolean;
  /** So lange auf den ersten Abgleich warten, wenn es keinen Stand vom Server gibt (Standard 4000 ms). */
  syncTimeoutMs?: number;
  /** Offline und kein Stand vom Server: gar nicht erst verbinden (sofort ohne /collab öffnen). */
  online?: () => boolean;
  /**
   * BSD-252: Hat diese Wurzel lokale Änderungen, die der Server über Sync v2 noch nicht hat? Dann (ohne Stand vom
   * Server) diesmal ohne /collab öffnen – das Y.Doc des Servers würde sie beim Ableiten der Records überschreiben.
   * Sobald der Push durch ist, verbindet das nächste Öffnen.
   */
  unsynced?: (rootID: string) => Promise<boolean>;
  /**
   * Texte, die über Yjs hinausgingen; `confirmed`: Der Server hat sie. Bricht die Verbindung ab, ist das der gemeinsame
   * Stand, von dem aus der Sync zusammenführt.
   */
  onSent?: (texts: readonly LiveText[], confirmed: boolean) => void;
  /** Es gibt getrennte Wurzeln, die auf `settle` warten (`true`), bzw. keine mehr. */
  onWaiting?: (waiting: boolean) => void;
}

interface OpenRoot { doc: Y.Doc; conn: CollabConnection; refs: number; lost: boolean; settling: boolean; dropped: Set<() => void>; acked: Set<() => void> }

export function fromServer(doc: Y.Doc): boolean {
  return doc.getMap(COLLAB_META_MAP).get(COLLAB_META_ORIGIN) === "server";
}

export class CollabBinder implements CollabSource {
  private readonly open_ = new Map<string, OpenRoot>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private waiting = false;

  constructor(private readonly opts: CollabBinderOptions) {}

  async open(rootID: string): Promise<CollabHandle | undefined> {
    // Gleichzeitiges Öffnen derselben Wurzel (zwei Editoren): eine Verbindung, nicht zwei.
    for (let p = this.pending.get(rootID); p; p = this.pending.get(rootID)) await p.catch(() => undefined);
    const run = this.openNow(rootID);
    this.pending.set(rootID, run);
    try {
      return await run;
    } finally {
      if (this.pending.get(rootID) === run) this.pending.delete(rootID);
    }
  }

  private async openNow(rootID: string): Promise<CollabHandle | undefined> {
    const have = this.open_.get(rootID);
    if (have) {
      have.refs++;
      return this.handle(rootID, have);
    }
    if (this.opts.accepts && !this.opts.accepts(rootID)) return undefined;
    const name = (this.opts.docName ?? textDocName)(rootID);
    try {
      await this.opts.docStore.prepare?.(rootID);
    } catch {
      // kein gespeicherter Stand
    }
    const saved = this.opts.docStore.load(rootID);
    const doc = new Y.Doc();
    if (saved && saved.length) {
      try {
        const probe = new Y.Doc();
        Y.applyUpdate(probe, saved);
        if (fromServer(probe)) Y.applyUpdate(doc, saved, LOAD_ORIGIN);
        probe.destroy();
      } catch {
        // kaputt: wie kein Stand
      }
    }
    if (!fromServer(doc) && this.opts.online && !this.opts.online()) {
      doc.destroy();
      return undefined;
    }
    // Auch mit gespeichertem Stand: Er kann älter sein als das, was hier noch auf den Weg zum Server wartet.
    if (this.opts.unsynced) {
      let pending = true;
      try { pending = await this.opts.unsynced(rootID); } catch { pending = true; }
      if (pending) {
        doc.destroy();
        return undefined;
      }
    }
    const conn = this.opts.connect(name, doc);
    if (!conn) {
      doc.destroy();
      return undefined;
    }
    if (!fromServer(doc)) {
      const ok = await Promise.race([
        conn.synced.then(() => true, () => false),
        new Promise<boolean>((r) => setTimeout(() => r(false), this.opts.syncTimeoutMs ?? 4000)),
      ]);
      if (!ok || !fromServer(doc)) {
        conn.destroy();
        doc.destroy();
        return undefined;
      }
      // Während des Verbindens getippt: der Stand vom Server würde es überschreiben.
      if (this.opts.unsynced && await this.opts.unsynced(rootID).catch(() => true)) {
        conn.destroy();
        doc.destroy();
        return undefined;
      }
    }
    const entry: OpenRoot = { doc, conn, refs: 1, lost: false, settling: false, dropped: new Set(), acked: new Set() };
    this.open_.set(rootID, entry);
    conn.onAcked?.(() => { for (const fn of [...entry.acked]) fn(); });
    conn.onLost?.(() => {
      if (this.open_.get(rootID) !== entry) return;
      entry.lost = true;
      this.report();
    });
    return this.handle(rootID, entry);
  }

  /**
   * Vor dem Push der Records: getrennte Wurzeln wieder abgleichen. Klappt das nicht in `timeoutMs`, wird das Y.Doc
   * verworfen. `discard`: alle offenen Wurzeln verwerfen (der Server ist ein anderer oder aus einer Sicherung
   * zurückgespielt, sein Y.Doc kennt den Text womöglich nicht mehr).
   */
  async settle(discard: boolean, timeoutMs = 3000): Promise<void> {
    await Promise.all([...this.open_].map(async ([rootID, entry]) => {
      if (!discard) {
        if (!entry.lost || entry.settling) return;
        entry.settling = true;
        entry.lost = false; // ein neuer Abbruch währenddessen setzt es wieder
        const ok = await Promise.race([
          (entry.conn.resume?.() ?? Promise.reject(new Error("no resume"))).then(() => true, () => false),
          new Promise<boolean>((r) => setTimeout(() => r(false), timeoutMs)),
        ]);
        entry.settling = false;
        if (ok && !entry.lost) return;
      }
      this.drop(rootID, entry);
    }));
    this.report();
  }

  private drop(rootID: string, entry: OpenRoot) {
    if (this.open_.get(rootID) !== entry) return;
    this.open_.delete(rootID);
    entry.conn.destroy();
    for (const fn of [...entry.dropped]) fn();
  }

  private report() {
    const waiting = [...this.open_.values()].some((e) => e.lost || e.settling);
    if (waiting === this.waiting) return;
    this.waiting = waiting;
    this.opts.onWaiting?.(waiting);
  }

  /** Offene Verbindungen (Tests, Diagnose). */
  get openRoots(): string[] {
    return [...this.open_.keys()];
  }

  private handle(rootID: string, entry: OpenRoot): CollabHandle {
    let released = false;
    const mine: (() => void)[] = [];
    return {
      doc: entry.doc,
      presence: entry.conn.presence,
      onDropped: (fn) => { if (!released) entry.dropped.add(fn); },
      onAcked: (fn) => { if (!released) { mine.push(fn); entry.acked.add(fn); } },
      sent: (texts, confirmed) => this.opts.onSent?.(texts, confirmed),
      release: () => {
        if (released) return;
        released = true;
        for (const fn of mine) entry.acked.delete(fn);
        if (--entry.refs > 0) return;
        if (this.open_.get(rootID) !== entry) return; // schon verworfen
        this.open_.delete(rootID);
        entry.conn.destroy();
        this.report();
      },
    };
  }
}
