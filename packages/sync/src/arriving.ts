// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Abgleich kommt in mehreren Teilen: Welche leeren Seiten warten noch auf ihren Text? Nur solche, die in diesem
// Abgleich vom Server neu ankamen oder durch ihn leer wurden (der neue Text kann noch folgen). Ihre Kennungen stehen in
// der Datei, geschrieben in derselben Transaktion wie die Records selbst. Aus Stempeln, Zeiten oder dem Change-Log lässt
// es sich nicht ablesen: Eine eigene leere Seite kann alt datiert sein, und eine ältere umbenannt werden.
import type { RecordKeyString, WireRecord, WorkspaceStore } from "@based/core";
import type { SqlitePersistence } from "./persistence.js";

/** JSON `{ seq, at }`, solange ein Abgleich in mehreren Teilen läuft (auch über Abbruch und Neustart). `seq` liest nur eine ältere Version. */
const ARRIVING_KEY = "sync.v2.arriving";
/** Dahinter eine laufende Nummer. JSON `Step`: je Transaktion nur, was sich ändert, nicht die ganze Liste. */
const ARRIVED_PREFIX = "sync.v2.arrived.";

interface Step {
  /** Zu welchem Abgleich (`ARRIVING_KEY`) das gehört. Passt es nicht, hat eine ältere Version ihn beendet. */
  of: string;
  /** Neu angekommen, ohne Text. Oder der Server hat ihren Inhalt gelöscht, und der neue kann noch kommen. */
  wait?: string[];
  /** Ihr Text ist angekommen, oder die Seite ist gelöscht. */
  done?: string[];
}

export class ArrivingPages {
  private loaded: { of: string; waiting: Set<string>; next: number } | undefined;
  /** Seiten, die der Server gerade bringt und die es hier noch nicht gab. */
  private fresh: ReadonlySet<string> | undefined;
  /** Worin die Blöcke liegen, die der Server gerade löscht. */
  private cleared: ReadonlySet<string> = new Set();
  private staged: Step | undefined;

  constructor(private readonly store: WorkspaceStore, private readonly persistence: SqlitePersistence) {
    persistence.alongside = { step: (upserts, deletions) => this.step(upserts, deletions), saved: () => this.saved() };
  }

  get active(): boolean {
    return this.persistence.meta(ARRIVING_KEY) !== undefined;
  }

  /** `false`: Er läuft schon. */
  begin(): boolean {
    if (this.active) return false;
    this.write(JSON.stringify({ seq: this.persistence.maxSeq(), at: Date.now() }));
    return true;
  }

  /** `false`: Es lief keiner. Was eine ältere Version liegen ließ, geht auch dann. */
  end(): boolean {
    const was = this.active;
    this.write(undefined);
    return was;
  }

  private write(began: string | undefined) {
    const steps = this.persistence.metaKeys(ARRIVED_PREFIX);
    if (!began && !steps.length && !this.active) return;
    this.persistence.setMetas({ ...Object.fromEntries(steps.map((key) => [key, undefined])), [ARRIVING_KEY]: began });
    this.loaded = undefined;
  }

  /** `apply` übernimmt `records` und `removed` vom Server. `whole`: Diese Seite ist mit allem darin, auch wenn das nichts ist. */
  applying(records: readonly WireRecord[], apply: () => void, whole?: string, removed: readonly RecordKeyString[] = []): void {
    if (!this.active) return apply();
    const going = blockIDs(removed);
    this.store.prefetchBlocks(going);
    this.cleared = new Set(going.flatMap((id) => {
      const parent = this.store.blocks.peek(id)?.parent;
      return parent?.startsWith("b:") ? [parent.slice(2)] : [];
    }));
    const withText = textParents(records);
    this.fresh = new Set(records.flatMap((r) => {
      if (r.kind !== "block" || r.data.type !== "page" || r.data.id === whole || withText.has(r.data.id) || this.store.blocks.get(r.data.id)?.type === "page") return [];
      // Der Text kann vor seiner Seite gekommen sein.
      return this.store.children("b:" + r.data.id).some((id) => this.store.blocks.get(id)?.type !== "page") ? [] : [r.data.id];
    }));
    this.whole = whole;
    try {
      apply();
    } finally {
      this.fresh = this.whole = undefined;
      this.cleared = new Set();
    }
  }
  private whole: string | undefined;

  /** Steht der Text dieser Seite noch aus? */
  waits(page: string): boolean {
    return this.state()?.waiting.has(page) === true;
  }

  private state() {
    const of = this.persistence.meta(ARRIVING_KEY);
    if (of === undefined) return (this.loaded = undefined);
    if (this.loaded?.of === of) return this.loaded;
    const number = (key: string) => Number(key.slice(ARRIVED_PREFIX.length));
    const keys = this.persistence.metaKeys(ARRIVED_PREFIX).sort((a, b) => number(a) - number(b));
    const waiting = new Set<string>();
    for (const key of keys) {
      let s: Partial<Step> | null = null;
      try {
        s = JSON.parse(this.persistence.meta(key) ?? "null") as Partial<Step> | null;
      } catch { /* unlesbar: Die Seiten darin sehen leer aus, bis ihr Text kommt */ }
      if (s?.of !== of) continue;
      for (const id of Array.isArray(s.wait) ? s.wait : []) waiting.add(id);
      for (const id of Array.isArray(s.done) ? s.done : []) waiting.delete(id);
    }
    return (this.loaded = { of, waiting, next: keys.length ? number(keys.at(-1)!) + 1 : 0 });
  }

  /** In jeder Schreibtransaktion des Speichers: was sie an der Liste ändert. */
  private step(upserts: readonly WireRecord[], deletions: readonly RecordKeyString[]): readonly [key: string, value: string] | undefined {
    this.staged = undefined;
    const fresh = this.fresh;
    this.fresh = undefined; // Was ein Beobachter danach selbst schreibt, kommt nicht vom Server
    // Beim Tippen ist nichts zu tun: Ohne laufenden Abgleich gibt es die Liste nicht.
    if (!fresh && !deletions.length) return undefined;
    const s = this.state();
    if (!s) return undefined;
    // Der Speicher ist hier schon auf dem neuen Stand: Ist vom Inhalt noch etwas da oder kam neuer mit, fehlt nichts.
    const emptied = (id: string) => !s.waiting.has(id) && this.store.blocks.get(id)?.type === "page" && !this.store.children("b:" + id).length;
    const wait = fresh ? [...upserts.flatMap((r) => (r.kind === "block" && fresh.has(r.data.id) ? [r.data.id] : [])), ...[...this.cleared].filter(emptied)] : [];
    const done = [...new Set([...blockIDs(deletions), ...(fresh ? [...textParents(upserts), ...(this.whole ? [this.whole] : [])] : [])])].filter((id) => s.waiting.has(id));
    if (wait.length + done.length === 0) return undefined;
    this.staged = { of: s.of, ...(wait.length ? { wait } : {}), ...(done.length ? { done } : {}) };
    return [ARRIVED_PREFIX + s.next, JSON.stringify(this.staged)];
  }

  private saved() {
    const { staged, loaded } = this;
    this.staged = undefined;
    if (!staged || !loaded) return;
    loaded.next += 1;
    for (const id of staged.wait ?? []) loaded.waiting.add(id);
    for (const id of staged.done ?? []) loaded.waiting.delete(id);
  }
}

const blockIDs = (keys: readonly RecordKeyString[]): string[] => keys.flatMap((k) => (k.startsWith("block:") ? [k.slice(6)] : []));

/** Seiten, von deren Inhalt etwas dabei ist. Unterseiten zählen nicht: Die Gliederung bringt sie ohne den Text. */
function textParents(records: readonly WireRecord[]): Set<string> {
  return new Set(records.flatMap((r) => (r.kind === "block" && r.data.type !== "page" && r.data.parent.startsWith("b:") ? [r.data.parent.slice(2)] : [])));
}
