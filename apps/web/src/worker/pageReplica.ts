// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Seiten-Repliken des StoreClient (client.ts). Eigene Datei: sie bringt den WorkspaceStore samt Schema mit, den der
// Start nicht braucht; der Client lädt sie mit der ersten Seite.
import { compareStamps, discardedRow, recordKey, setRowContentsLoader, WorkspaceStore, ZERO_STAMP, type Persistence, type RecordKeyString, type RichText, type WireRecord } from "@based/core";
import type { StoreClient } from "./client.js";
import { APART_TAKE_MS, type ApartEdit, type PageRecords, type Request } from "./protocol.js";
import { recentPages } from "../shell/storage.js";
import { withEdit } from "./apart.js";
import { afterComposing } from "./composing.js";
import { EditSetAside, REFUSED, stampKey, stampOf, versionKey, type Kept } from "./unsavedEdits.js";

/**
 * Eine abgelehnte Eingabe, die vorerst nur in diesem Fenster steht. `before`: der letzte Stand, den der Worker davon hat,
 * `refused` und `edit`: die letzte abgelehnte Fassung und ihre Kennung, `record`: was inzwischen gilt (hier noch nicht gezeigt).
 */
interface SetAside { before: WireRecord; refused: WireRecord; record: WireRecord | undefined; edit: string; sent?: boolean }

/** Speicher der Replik: lädt die Records der Seite, schreibt nichts (der Worker speichert). */
class ReplicaPersistence implements Persistence {
  constructor(private records: WireRecord[]) {}
  loadAll(): WireRecord[] {
    const r = this.records;
    this.records = [];
    return r;
  }
  write(): void {}
  tombstone(): undefined {
    return undefined;
  }
}

/**
 * Replik einer Seite im Hauptthread: ein WorkspaceStore mit der Seite und allem darin (Zeilen, Datenbanken,
 * Ansichten). Editor und Datenbank-Ansicht arbeiten darauf wie auf dem echten Store; der Worker ist die Quelle.
 */
export class PageReplica {
  readonly pageID: string;
  readonly store: WorkspaceStore;
  refs = 1;
  /** Gesendet, aber noch nicht bestätigt: Echos davon überschreiben neuere Eingaben nicht. */
  // Records are immutable. Retain references, send only prior versions of edited records.
  private baseline = new Map<RecordKeyString, WireRecord>();
  private inflight = new Map<RecordKeyString, number>();
  /** Zu dem, was unterwegs ist: der letzte Stand, den der Worker wirklich hat (`undefined`: noch keiner). */
  private confirmed = new Map<RecordKeyString, WireRecord | undefined>();
  /** Hier gelöscht: der Ausgangsstand davor. Kommt es zurück, kann der Worker es noch oder wieder haben, mit fremden Änderungen. */
  private removed = new Map<RecordKeyString, WireRecord>();
  /** Abgelehnt: Was damit geschieht, entscheidet sich, wenn nichts mehr unterwegs ist (`settle`). */
  private asides = new Map<RecordKeyString, SetAside>();
  private unobserve: () => void;
  /**
   * Der Text der Seite ist noch unterwegs. Der Worker sagt es mit der Nachricht, die die Seite bringt: Niemand muss auf
   * eine Antwort warten. Eine Seite, die hier schon beschreibbar war, wird nie wieder wartend.
   */
  waiting: boolean;
  private readonly waitingListeners = new Set<() => void>();
  readonly onWaiting = (fn: () => void): (() => void) => {
    this.waitingListeners.add(fn);
    return () => void this.waitingListeners.delete(fn);
  };
  /** Letzter Fehler beim Speichern (z. B. schreibgeschützt). */
  lastError: string | undefined;
  private lastMarked = 0;

  constructor(private readonly client: StoreClient, data: PageRecords) {
    this.pageID = data.pageID;
    this.waiting = data.waiting === true;
    for (const r of data.records) this.baseline.set(recordKey(r), r);
    // BSD-30: gleiche Form wie der Worker – so schickt eine Schema-Änderung nur die geänderte Property zurück
    this.store = new WorkspaceStore({ node: data.node, persistence: new ReplicaPersistence(data.records), propertyRecords: data.propertyRecords === true, resumeClock: false });
    if (data.flat) setRowContentsLoader(this.store, (ids) => this.loadRows(ids));
    this.unobserve = this.store.observe((c) => {
      if (c.origin !== "local" && c.origin !== "undo" && c.origin !== "redo" && c.origin !== "derived") return;
      const upserts: WireRecord[] = [];
      const deletions: RecordKeyString[] = [];
      // BSD-30: nur was wirklich geschrieben wurde (nicht die bloß benachrichtigte Datenbank einer Property)
      const sent = c.notified?.length ? c.keys.filter((k) => !c.notified!.includes(k)) : c.keys;
      const [only] = sent, single = sent.length === 1 && c.origin !== "derived" && !this.applying && only!.startsWith("block:")
        && this.store.record(only!) !== undefined && this.baseline.has(only!);
      for (const key of sent) {
        const r = this.store.record(key);
        // BSD-604: ohne structuredClone – Records im Store werden nie an Ort und Stelle geändert, und postMessage
        // kopiert ohnehin (bei 100 000 Zeilen kostete die doppelte Kopie ~150 ms am Stück)
        if (r) upserts.push(r);
        else deletions.push(key);
        if (!this.inflight.has(key)) this.confirmed.set(key, this.baseline.get(key));
        this.inflight.set(key, (this.inflight.get(key) ?? 0) + 1);
      }
      const done = () => {
        for (const key of sent) {
          const n = (this.inflight.get(key) ?? 1) - 1;
          if (n <= 0) { this.inflight.delete(key); this.confirmed.delete(key); }
          else this.inflight.set(key, n);
        }
      };
      const expected = sent.flatMap(key => this.baseline.get(key) ?? []);
      const restored = upserts.flatMap((r) => { const key = recordKey(r); return this.baseline.has(key) ? [] : this.removed.get(key) ?? []; });
      for (const key of deletions) { const before = this.baseline.get(key); if (before) this.removed.set(key, before); }
      for (const r of upserts) this.removed.delete(recordKey(r));
      const mine = new Map(upserts.map((r) => [recordKey(r), r] as const));
      for (const [key, r] of mine) this.baseline.set(key, r);
      for (const key of deletions) this.baseline.delete(key);
      const edit = `${this.name}-${++this.edits}`;
      const req: Request = { type: "applyLocal", pageID: this.pageID, upserts, deletions, edit };
      const discards = discardedRow(this.store);
      if (discards) req.discards = discards;
      // Nur dieses Fenster kann die eben zurückgenommene Unteraufgabe durch eine neue ersetzen.
      if (discards || (c.created && c.origin === "local")) req.window = this.window;
      if (this.applying) req.apart = this.applying;
      if (expected.length && c.origin !== "derived") req.expected = expected;
      if (restored.length && c.origin !== "derived") req.restored = restored;
      if (c.origin === "derived") req.derived = true;
      if (c.origin !== "derived" && this.store.liveText.size > 0) {
        const texts = upserts.flatMap((r) => (r.kind === "block" ? [r.data.id] : [])), live = texts.filter((id) => this.isLive(id));
        const soon = texts.filter((id) => !live.includes(id) && this.isLive(id, true));
        if (live.length > 0) req.live = live;
        if (soon.length > 0) {
          Object.assign(req, { soon, window: this.window });
          for (const id of soon) this.soon.add(id);
        }
      }
      if (single && !req.discards && !req.live && !req.soon) req.holds = true;
      Object.assign(req, this.nowBound());
      this.client.request(req).then(
        () => {
          this.lastError = undefined;
          for (const key of sent) this.confirmed.set(key, mine.get(key));
          done();
          for (const key of sent) {
            // Ging sie vom letzten gemeinsamen Stand aus, ist auch alles davor Abgelehnte mit drin.
            const held = this.asides.get(key);
            if (held && expected.includes(held.before)) this.asides.delete(key);
            this.settle(key);
          }
          this.forgetRefused();
          // Keep storage off the typing path. Agent handoffs and derived repairs are not personal edits.
          const now = Date.now();
          if (sent.length && !req.derived && !req.apart && now - this.lastMarked >= 60_000) {
            this.lastMarked = now;
            recentPages.edited(this.pageID, now);
          }
        },
        (e: Error) => {
          this.lastError = e.message;
          const key = sent[0]!, held = this.asides.get(key), before = held?.before ?? this.confirmed.get(key);
          if (e instanceof EditSetAside && before) this.asides.set(key, { ...held, before, refused: upserts[0]!, record: e.aside.record, edit });
          else if (e instanceof EditSetAside) this.client.showNotice(REFUSED);
          // Nicht angenommen: die nächste Änderung geht wieder vom letzten gemeinsamen Stand aus. Sonst beriefe sie sich
          // auf eine Fassung, die es nur hier gibt, und bliebe für immer ungespeichert. Das gilt auch für neue Blöcke
          // (für sie gibt es keinen gemeinsamen Stand) und für mehrere abgelehnte Änderungen hintereinander (C18-3).
          for (const key of sent) {
            if (this.baseline.get(key) !== mine.get(key)) continue;
            const last = this.confirmed.get(key);
            if (last) this.baseline.set(key, last);
            else this.baseline.delete(key);
          }
          done();
          for (const key of sent) this.settle(key);
          this.forgetRefused();
        },
      );
    });
  }

  /**
   * Erst wenn nichts mehr unterwegs ist und keine Eingabemethode schreibt, steht fest, was von einer abgelehnten Eingabe
   * bleibt. Steht der Block wieder wie davor, gibt es nichts zu sichern. Sonst schreibt der Worker, was er noch nicht hat,
   * auf eine eigene Seite, und erst danach zeigt dieses Fenster den geltenden Stand.
   */
  private settle(key: RecordKeyString) {
    const held = this.asides.get(key);
    if (!held || held.sent || this.inflight.has(key) || afterComposing(() => { this.settle(key); this.forgetRefused(); })) return;
    const { before, edit } = held, here = this.store.record(key);
    if (here && WorkspaceStore.sameContent(here, before)) {
      this.asides.delete(key);
      this.take(key, held.record);
      return;
    }
    this.asides.set(key, { ...held, sent: true });
    this.client.request<Kept | true | undefined>({
      type: "applyLocal", pageID: "", edit, holds: true, lww: true, expected: [before], upserts: [here ?? held.refused], deletions: [],
      seen: [stampKey(stampOf(before))], versions: [versionKey(before)],
    }).then(
      (kept) => typeof kept === "object" ? this.kept(key, kept) : this.stays(key),
      () => this.stays(key),
    );
  }

  private kept(key: RecordKeyString, { page, title, record }: Kept) {
    this.asides.delete(key);
    // Inzwischen weitergeschrieben: Darüber entscheidet die Antwort auf diese Eingabe.
    if (!this.inflight.has(key)) this.take(key, record);
    if (page) this.client.showNotice(`Changed in another window. Your version is on the page “${title}”.`, page);
    this.forgetRefused();
  }

  /** Den geltenden Stand eines Blocks zeigen; ohne Stand gibt es ihn nicht mehr. */
  private take(key: RecordKeyString, record: WireRecord | undefined) {
    this.receive(record ? [record] : [], record ? [] : [key], [key]);
  }

  /** Nicht gesichert: Die Eingabe bleibt hier stehen und kommt beim Verlassen ins Journal. */
  private stays(key: RecordKeyString) {
    const held = this.asides.get(key);
    if (held) this.asides.set(key, { ...held, sent: false });
    this.client.showNotice(REFUSED);
  }

  /** Ablehnungen, auf denen nichts Unbeantwortetes mehr aufbaut, braucht das Journal nicht. */
  private forgetRefused() {
    for (const [id, req] of this.client.refused) {
      if (req.type !== "applyLocal" || req.pageID !== this.pageID) continue;
      if (![...req.upserts.map(recordKey), ...req.deletions].some((key) => this.inflight.has(key) || this.asides.has(key))) this.client.refused.delete(id);
    }
  }

  private isLive(id: string, soon = false): boolean {
    return [...this.store.liveText].some((writes) => writes(id, soon));
  }

  /** Jede Bearbeitung hat eine eigene Kennung, auch über Fenster und Neuladen hinweg. */
  private readonly name = crypto.randomUUID();
  private edits = 0;
  /** Kennung dieses Fensters für `soon` und `bound`. */
  private readonly window = Math.random();
  /** Hier Getipptes, das der Worker noch als an Yjs vorbei geändert führt. */
  private readonly soon = new Set<string>();
  private nowBound(): { bound?: string[]; window?: number } {
    const bound = [...this.soon].filter((id) => this.isLive(id));
    for (const id of bound) this.soon.delete(id);
    return bound.length > 0 ? { bound, window: this.window } : {};
  }

  private closed = false;
  /** Gerade läuft die Übernahme dieser Änderungen aus dem Worker. */
  private applying: number[] | undefined;

  /** Was ein Agent im Worker an einem Text geändert hat, den dieses Fenster über Echtzeit-Text schreibt. */
  async takeApart(offered: readonly { key: number; id: string }[]) {
    const mine = offered.filter((e) => this.isLive(e.id)).map((e) => e.key);
    if (mine.length === 0) return;
    const asked = Date.now();
    const edits = await this.client.request<ApartEdit[]>({ type: "apartTake", keys: mine, ...this.nowBound() }).catch(() => []);
    // Inzwischen geschlossen: Der Worker bietet sie einem anderen Fenster an oder schreibt sie selbst.
    // Ebenso, wenn dieses Fenster so lange eingefroren war, dass sie schon weitergegeben sind.
    if (edits.length === 0 || this.closed || Date.now() - asked > APART_TAKE_MS - 1000) return;
    // In der Zwischenzeit gelöscht, verschoben oder getrennt: Was dieses Fenster nicht mehr schreibt, bestätigt es nicht
    const still = edits.filter((e) => this.store.blocks.has(e.id) && this.isLive(e.id));
    if (still.length === 0) return;
    const texts = new Map<string, RichText | undefined>();
    for (const e of still) {
      const text = texts.has(e.id) ? texts.get(e.id) : this.store.blocks.get(e.id)?.text;
      texts.set(e.id, withEdit(e, text));
    }
    const before = this.store.revision;
    this.applying = still.map((e) => e.key);
    try {
      this.store.transact("Edit", (tx) => {
        for (const [id, text] of texts) tx.update(id, (b) => { if (text === undefined) delete b.text; else b.text = text; });
      }, { undoable: false });
    } finally {
      this.applying = undefined;
    }
    if (this.store.revision === before) await this.client.request({ type: "apartDone", keys: still.map((e) => e.key) }).catch(() => undefined);
  }

  /** Änderungen aus dem Worker übernehmen (Sync, Seitenleiste, Bestätigung eigener Änderungen). */
  receive(upserts: WireRecord[], deletions: RecordKeyString[], corrected?: readonly RecordKeyString[], waiting = this.waiting) {
    const was = this.waiting;
    // Vor den Records: Wer bei ihnen neu zeichnet, sieht beides zusammen.
    this.waiting = waiting && (was || !this.store.blocks.has(this.pageID));
    // Das Fenster zeigt noch seine eigene Fassung: Übernommen wird dieser Stand, auch eine Löschung, mit der Entscheidung darüber.
    const withheld = (key: RecordKeyString, record?: WireRecord) => {
      const held = this.asides.get(key);
      if (held) this.asides.set(key, { ...held, record });
      return held !== undefined;
    };
    const take = upserts.filter((r) => {
      const key = recordKey(r);
      if (!this.inflight.has(key)) return !withheld(key, r);
      // eigenes Echo: nur den Stempel übernehmen, wenn der Inhalt schon stimmt; sonst kommt unsere neuere Fassung noch
      return WorkspaceStore.sameContent(this.store.record(key), r);
    });
    const del = deletions.filter((k) => !this.inflight.has(k) && !withheld(k));
    for (const r of take) {
      const key = recordKey(r), here = this.store.record(key);
      // Ist die Fassung hier neuer, nimmt der Store diese nicht an. Dann bleibt auch der Ausgangsstand: Sonst nähme die
      // nächste Änderung zurück, was hier nie zu sehen war.
      if (here && !corrected?.includes(key) && compareStamps(stampOf(here) ?? ZERO_STAMP, stampOf(r) ?? ZERO_STAMP) > 0) continue;
      this.baseline.set(key, r);
    }
    for (const key of del) this.baseline.delete(key);
    if (take.length || del.length) this.store.applyRemote(take, del, undefined, corrected && new Set(corrected));
    if (this.waiting !== was) this.waitingListeners.forEach((fn) => fn());
  }

  /** Hat die Replik alles (`reset`)? Dann wartet niemand mehr auf einzelne Zeilen. */
  private whole!: () => void;
  private readonly filled = new Promise<void>((done) => { this.whole = done; });

  /**
   * Den Inhalt von Zeilen nachholen, die ohne ihn gekommen sind. Was hier steht und in der Antwort fehlt, bleibt:
   * Gelöschtes meldet der Worker selbst, sonst ist es noch nicht gespeichert oder gerade zurückgeholt.
   */
  private async loadRows(ids: readonly string[]) {
    // Auch wenn jemand die Datenbank inzwischen verlässt: Worauf gewartet wird (Duplizieren), soll noch gespeichert werden.
    const release = this.hold();
    try {
      const rows = this.client.request<WireRecord[]>({ type: "rowContents", pageID: this.pageID, ids: [...ids] }).then(
        (records) => this.receive(records, []),
        async (e: Error) => {
          if (this.closed) throw e;
          // Ein neuer Store-Tab kennt die Seite noch nicht: ganz holen.
          this.reset(await this.client.request<PageRecords>({ type: "openPage", pageID: this.pageID }));
        });
      // Ein älterer Store-Tab, der gerade übernommen hat, kennt die Frage nicht und antwortet nie; dann kommt alles.
      await Promise.race([rows, this.filled]);
    } finally {
      release();
    }
  }

  /** Vollständiger Stand der Seite (nach einem Wechsel des Store-Tabs): übernehmen, Fehlendes entfernen. */
  reset({ records, waiting }: Pick<PageRecords, "records" | "waiting">) {
    const have = new Set(records.map(recordKey));
    const gone: RecordKeyString[] = [];
    const s = this.store;
    for (const b of s.blocks.values()) gone.push(recordKey({ kind: "block", data: b }));
    for (const d of s.databases.values()) gone.push(recordKey({ kind: "database", data: d }));
    for (const v of s.views.values()) gone.push(recordKey({ kind: "view", data: v }));
    for (const p of s.properties.values()) gone.push(recordKey({ kind: "property", data: p }));
    this.receive(records, gone.filter((k) => !have.has(k)), undefined, waiting === true);
    setRowContentsLoader(this.store, undefined);
    this.whole();
  }

  /** Noch einmal offen halten (laufendes Hochladen); das Ergebnis lässt genau einmal los. */
  hold(): () => void {
    this.refs += 1;
    let held = true;
    return () => { if (held) { held = false; this.close(); } };
  }

  close() {
    this.refs -= 1;
    if (this.refs > 0) return;
    // Erst nach dem aktuellen Abbau freigeben: React räumt die Seite vor dem Editor auf, und der Editor schreibt beim
    // Schließen seine gesammelten Änderungen (DocSession.close → flush). Ohne Aufschub gingen die verloren.
    setTimeout(() => {
      if (this.refs > 0) return;
      this.closed = true;
      this.unobserve();
      this.client._release(this);
    }, 0);
  }
}
