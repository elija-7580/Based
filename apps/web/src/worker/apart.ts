// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text, den dieses Gerät an Yjs vorbei ändert, während eine Seite mit Echtzeit-Text offen ist: Agenten, Rückgängig aus
// dem Worker, ein Fenster ohne Verbindung. Das Fenster leitet seinen Text aus dem Y.Doc ab und schriebe den alten Stand
// darüber. Deshalb schreibt genau ein verbundenes Fenster die Änderung noch einmal, als wäre sie dort getippt.
import { keepsAll, mergeConcurrentText, runsOf, toRichText, type RecordKeyString, type RichText, type StoreChange, type WorkspaceStore } from "@based/core";
import { APART_TAKE_MS, type ApartEdit } from "./protocol.js";

/** Stand des Sync: Nummer der letzten Änderung eines Blocks, und bis wohin alles gesendet ist. */
export interface PushedUpTo { seqOf(id: string): number; pushed(): number }

interface Entry extends ApartEdit {
  at: number; seq: number;
  /** Ein Fenster hat sie bekommen und noch nicht zurückgeschrieben. */
  taken?: ReturnType<typeof setTimeout> | undefined;
  /** Vor dem Senden kam der Text aus dem Y.Doc ohne sie: Über Yjs geht sie erst hinaus, wenn ein Fenster sie übernimmt. Tut es keines, schickt der Worker sie. */
  lost?: ReturnType<typeof setTimeout> | true;
  /** Getippt in diesem Fenster, das den Block gleich selbst über Yjs schickt. */
  window?: number | undefined;
}

/** So lange kann ein Fenster eine Änderung noch übernehmen; danach war keines verbunden. */
const KEEP_MS = 60_000;
const MAX = 500;

export const sameText = (a: RichText | undefined, b: RichText | undefined) => JSON.stringify(toRichText(runsOf(a))) === JSON.stringify(toRichText(runsOf(b)));

/** `text` mit der Änderung von `before` nach `after`; unverändert, wenn sie schon darin steht. */
export function withEdit(edit: Pick<ApartEdit, "before" | "after">, text: RichText | undefined): RichText | undefined {
  const both = mergeConcurrentText(edit.before, edit.after, text);
  return sameText(both, text) ? text : both === "" ? undefined : both;
}

/**
 * `text` (Fenster) mit den übernommenen Änderungen, die in `now` (Worker) noch stehen: der gemeinsame Ausgangsstand. Steht
 * alles, was das Fenster damit hat, der Reihe nach auch im Worker, ist es das Ganze, selbst wenn dort inzwischen jemand
 * direkt daneben weitergeschrieben hat (#781). Verloren geht so nichts: Der Worker hat jedes dieser Zeichen. Fehlt dort
 * etwas, zählt nur, was ein zweites Anwenden nicht ändert: lieber doppelt als verloren.
 */
export function withTaken(edits: readonly Pick<ApartEdit, "before" | "after">[], now: RichText | undefined, text: RichText | undefined): RichText | undefined {
  const all = (those: typeof edits) => those.reduce((t, e) => withEdit(e, t), text), ours = all(edits);
  return keepsAll(ours, now) ? ours : all(edits.filter((e) => sameText(withEdit(e, now), now)));
}

/** Eine überschriebene Änderung, wie sie auf dem Gerät liegt. */
export type SavedEdit = Omit<ApartEdit, "key">;

export class ApartText {
  private readonly entries = new Map<number, Entry>();
  /** Zufällig, damit eine verspätete Meldung an einen neuen Worker (Wechsel des Store-Tabs) nichts Fremdes trifft. */
  private next = Math.floor(Math.random() * 2 ** 48);

  /** `offer`: Fenster fragen, wer die Änderungen übernimmt. `isOpen`: Steht der Block auf einer offenen Seite? */
  constructor(private readonly store: WorkspaceStore, private readonly sync: PushedUpTo, private readonly offer: (edits: { key: number; id: string }[]) => void, private readonly isOpen: (id: string) => boolean = () => true,
    /** Überschriebenes, das nur noch hier steht, auf dem Gerät ablegen: Endet der Tab vor der Übernahme, holt es der nächste Start nach. */
    private readonly keep: (lost: SavedEdit[]) => void = () => undefined) {}

  private kept = "[]";
  private keepLost() {
    const lost = [...this.entries.values()].filter((e) => e.lost).map(({ id, before, after }) => ({ id, before, after }));
    const text = JSON.stringify(lost);
    if (text === this.kept) return;
    this.kept = text;
    this.keep(lost);
  }

  /** Beim Start: was der vorige Tab nicht mehr übernehmen konnte. */
  restore(saved: readonly SavedEdit[]) {
    const back = saved.filter((e) => this.store.blocks.has(e.id)).map((e): Entry => ({ id: e.id, before: e.before, after: e.after, key: this.next++, at: Date.now(), seq: this.sync.seqOf(e.id) }));
    for (const e of back) {
      this.entries.set(e.key, e);
      e.lost = this.orElseHere(e);
    }
    this.kept = "";
    this.keepLost();
    this.ask(back);
  }

  /** Eine Änderung in diesem Worker. `live`: Blöcke, deren Text ein Fenster selbst über Yjs schickt, `soon`: gleich (`bound`). */
  note(change: StoreChange, live: ReadonlySet<string>, soon?: { window?: number | undefined; soon?: readonly string[] | undefined }) {
    // Zusammengeführt und neu vorgemerkt: Bis das hinausgeht, ist auch die Änderung darin noch nicht beim Server. Außer
    // sie war es schon vorher: Lehnt er einen Stand ab, wird erst zusammengeführt und dann der Sendestand gespeichert.
    if (change.name === "Merge") {
      this.forgetPushed();
      const pushed = this.sync.pushed();
      for (const e of this.entries.values()) if (e.seq > pushed && change.keys.includes(`block:${e.id}` as RecordKeyString)) e.seq = this.sync.seqOf(e.id);
    }
    // `import`: auch was ein Fenster ohne Echtzeit-Text schickt (`applyLocal`), es bringt seine Stempel mit
    if ((change.origin !== "local" && change.origin !== "undo" && change.origin !== "redo" && change.origin !== "import") || change.name === "Merge") return;
    const now = Date.now();
    let found: Entry[] = [];
    for (const key of change.keys) {
      const before = key.startsWith("block:") ? change.before?.get(key) : undefined;
      const after = before && this.store.record(key);
      if (before?.kind !== "block" || after?.kind !== "block" || live.has(after.data.id) || sameText(before.data.text, after.data.text)) continue;
      found.push({ key: this.next++, id: after.data.id, before: before.data.text, after: after.data.text, at: now, seq: this.sync.seqOf(after.data.id), ...(soon?.soon?.includes(after.data.id) ? { window: soon.window } : {}) });
    }
    if (found.length > MAX) found = found.filter((e) => this.isOpen(e.id)); // „Ersetzen“ in vielen Seiten
    if (found.length === 0) return;
    for (const [key, e] of this.entries) if (!e.taken && !e.lost && (this.entries.size + found.length > MAX || now - e.at > KEEP_MS)) this.entries.delete(key);
    for (const e of found) this.entries.set(e.key, e);
    this.ask(found);
  }

  /** Das Fenster hat jetzt Echtzeit-Text für diese Blöcke, und was dort getippt wurde, steht darin: Noch einmal übernommen stünde es doppelt da. */
  bound({ window, bound }: { window?: number | undefined; bound?: readonly string[] | undefined }) {
    if (!bound || window === undefined) return;
    for (const [key, e] of this.entries) if (e.window === window && bound.includes(e.id)) {
      this.stop(e);
      this.entries.delete(key);
    }
  }

  private ask(edits: readonly Entry[]) {
    if (edits.length > 0) this.offer(edits.map(({ key, id }) => ({ key, id })));
  }

  /**
   * Was ein Fenster aus seinem Y.Doc ableitet, kennt die offenen Änderungen noch nicht. Gespeichert bleiben sie darin:
   * Verschwänden sie hier, bis ein Fenster sie übernimmt, verlöre das Fenster, in dem gerade getippt wird, seine
   * Buchstaben für einen Augenblick, und die nächsten kämen an die falsche Stelle.
   */
  within(id: string, text: RichText | undefined): RichText | undefined {
    if (this.entries.size === 0) return text;
    this.forgetPushed();
    for (const e of this.entries.values()) if (e.id === id) text = withEdit(e, text);
    return text;
  }

  /** Ein Fenster hat diese Blöcke eben aus dem Y.Doc überschrieben: Es ist verbunden und kann übernehmen. */
  overwritten(ids: readonly string[]) {
    if (this.entries.size === 0) return;
    this.forgetPushed();
    const pushed = this.sync.pushed(), blocks = new Set(ids);
    const here = [...this.entries.values()].filter((e) => blocks.has(e.id));
    for (const e of here) if (!e.lost && e.seq > pushed) e.lost = e.taken ? true : this.orElseHere(e);
    this.keepLost();
    this.ask(here.filter((e) => !e.taken));
  }

  /** Meldet sich kein Fenster, schreibt der Worker die Änderung selbst; sie geht dann als gewöhnlicher Record hinaus. */
  private orElseHere(e: Entry) {
    return setTimeout(() => {
      if (this.store.isReadOnly) return void (e.lost = this.orElseHere(e));
      this.entries.delete(e.key);
      const now = this.store.blocks.get(e.id), text = withEdit(e, now?.text);
      if (!now) return this.keepLost();
      // Steht sie noch im Record (`within`), kann er schon hinausgegangen sein, als der Server nur auf das Y.Doc hörte
      this.store.transact("Edit", (tx) => { tx.update(e.id, (b) => { if (text === undefined) delete b.text; else b.text = text; }); tx.restamp(`block:${e.id}` as RecordKeyString); }, { undoable: false });
      // Nicht gespeichert (Platte voll): Sie steht weiter nur hier
      if (this.store.isReadOnly) this.entries.set(e.key, Object.assign(e, { lost: this.orElseHere(e) }));
      this.keepLost();
    }, APART_TAKE_MS);
  }

  /** Als Record schon beim Server: Dort steht die Änderung auch im Y.Doc, ein zweites Mal wäre sie doppelt da. */
  private forgetPushed() {
    const pushed = this.sync.pushed();
    for (const [key, e] of this.entries) if (!e.taken && !e.lost && e.seq <= pushed) this.entries.delete(key);
  }

  /**
   * Nur das erste Fenster bekommt eine Änderung, und dann alle offenen am selben Block: Sie bauen aufeinander auf. Ist
   * eine davon noch bei einem Fenster, warten die späteren.
   */
  take(keys: readonly number[]): ApartEdit[] {
    this.forgetPushed();
    const blocks = new Set(keys.flatMap((key) => this.entries.get(key)?.id ?? []));
    for (const e of this.entries.values()) if (e.taken) blocks.delete(e.id);
    return [...this.entries.values()].filter((e) => blocks.has(e.id)).map((e) => {
      if (e.lost && e.lost !== true) clearTimeout(e.lost);
      if (e.lost) e.lost = true;
      e.taken = setTimeout(() => {
        e.taken = undefined;
        if (e.lost) e.lost = this.orElseHere(e);
        this.forgetPushed();
        if (this.entries.has(e.key)) this.ask([e]);
      }, APART_TAKE_MS);
      return { key: e.key, id: e.id, before: e.before, after: e.after };
    });
  }

  /** Was ein Fenster gerade übernommen hat; `done` erst, wenn es gespeichert ist. */
  get(keys: readonly number[]): ApartEdit[] {
    return keys.flatMap((key) => this.entries.get(key) ?? []);
  }

  /** Das Fenster hat sie übernommen (oder sie stand dort schon). */
  done(keys: readonly number[]) {
    const blocks = new Set<string>();
    for (const key of keys) {
      const e = this.entries.get(key);
      if (!e) continue;
      this.stop(e);
      this.entries.delete(key);
      blocks.add(e.id);
    }
    this.keepLost();
    this.ask([...this.entries.values()].filter((e) => blocks.has(e.id) && !e.taken));
  }

  private stop(e: Entry) {
    clearTimeout(e.taken);
    if (e.lost !== true) clearTimeout(e.lost);
  }

  close() {
    for (const e of this.entries.values()) this.stop(e);
    this.entries.clear();
  }
}
