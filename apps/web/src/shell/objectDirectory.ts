// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Objekt-Vertrag, Etappe 3 (Plan „Based benutzbar machen“, 12.12.2026): Jede Art, die in der App eine Heimat hat,
// meldet hier eine Quelle an – Suche und Titel. Daraus folgt überall gleich: das @-Menü im Editor findet Personen,
// Firmen, Calls, Dateien, Agenten, Läufe und Mails wie Seiten; eine Erwähnung trägt die eine Adresse
// `based://<art>/<id>` (Datenformat: die vorhandene Link-Erwähnung) und zeigt den aktuellen Titel; ein Klick öffnet
// das Ding an seiner Heimat (`routeOfObject`). Bereiche bauen keine eigene Suche oder eigene Verweise mehr.
import { readDeadline } from "../shell/readDeadline.js";
import { fold, objectLink, parseObjectLink, typoBudget, typoDistance } from "@based/core";
import type { ObjectDirectory, ObjectMentionRef } from "@based/editor";
import { OBJECT_NOUN, routeOfObject } from "./objects.js";

/** Ein Ding, wie eine Quelle es liefert. */
export interface ObjectEntry {
  id: string;
  title: string;
  /** Zweite Angabe im Menü („Acme Inc.“, „Yesterday“). */
  detail?: string | undefined;
  /** Archiviert: kein Vorschlag im @-Menü; Titel und Heimat vorhandener Erwähnungen bleiben bekannt. */
  archived?: boolean;
}

export interface ObjectSource {
  type: string;
  /** Alle Dinge dieser Art (für kleine Mengen); die Verzeichnis-Suche filtert nach Titel und Angabe. */
  list?: () => Promise<ObjectEntry[]>;
  /** Für große Mengen (Mail): selbst suchen; ab zwei Zeichen. */
  search?: (query: string, signal?: AbortSignal, titleOnly?: boolean) => Promise<ObjectEntry[]>;
}

const sources = new Map<string, ObjectSource>();
const listeners = new Set<() => void>();

/** Eine Quelle anmelden (je Art eine; eine neue ersetzt die alte). Liefert die Funktion zum Abmelden. */
export function registerObjectSource(source: ObjectSource): () => void {
  sources.set(source.type, source);
  cache.delete(source.type);
  return () => { if (sources.get(source.type) === source) sources.delete(source.type); };
}

/** Arten, für die eine Quelle angemeldet ist (Vertragstest). */
export const objectSourceTypes = (): string[] => [...sources.keys()];

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const objectNoun = (type: string) => capitalize(OBJECT_NOUN[type] ?? type);
const GROUP: Record<string, string> = {
  person: "People", company: "Companies", call: "Meetings", mail: "Mail", file: "Files", folder: "Folders", project: "Projects",
  agent: "Agents", squad: "Squads", run: "Runs", plan: "Plans", event: "Events", routine: "Routines", chat: "Chats",
};

const FRESH_MS = 15_000;
const cache = new Map<string, { at: number; entries: ObjectEntry[]; loading?: Promise<ObjectEntry[]> }>();
const contactsByID = new WeakMap<ObjectEntry[], Map<string, ObjectEntry>>();
/** Titel, die schon einmal gesehen wurden (auch aus der Suche großer Quellen), je Adresse. */
const titles = new Map<string, ObjectMentionRef>();

function remember(type: string, e: ObjectEntry): ObjectMentionRef {
  const ref: ObjectMentionRef = { link: objectLink({ type, id: e.id }), title: e.title, noun: objectNoun(type), group: GROUP[type] ?? objectNoun(type), ...(e.detail ? { detail: e.detail } : {}) };
  const before = titles.get(ref.link);
  if (type === "notion") {
    const old = [...titles.keys()].filter(k=>k.startsWith("based://notion/"));
    if (old.length >= 32) titles.delete(old[0]!);
  }
  titles.set(ref.link, ref);
  if (before && before.title !== ref.title) changed = true;
  return ref;
}
let changed = false;
function notify() {
  if (!changed) return;
  changed = false;
  for (const l of listeners) l();
}

/** Zählt die Änderungen je Art, auch während eine Liste unterwegs ist. */
const changes = new Map<string, number>();
/** Kommt ständig etwas dazu, gilt nach so vielen Versuchen der letzte. */
const REREADS = 3;

async function listOf(source: ObjectSource, since = 0): Promise<ObjectEntry[]> {
  if (!source.list) return [];
  const hit = cache.get(source.type);
  if (hit && hit.at >= since && Date.now() - hit.at < FRESH_MS) return hit.entries;
  if (hit?.loading) return hit.loading;
  const read = async () => {
    for (let n = 1; ; n++) {
      const before = changes.get(source.type);
      const entries = await readDeadline(source.list!());
      // Während des Lesens umbenannt: Die Antwort ist von vorher (Astra, E16-022).
      if (changes.get(source.type) === before || n >= REREADS) return entries;
    }
  };
  const loading = read().catch((error) => { cache.delete(source.type); throw error; });
  cache.set(source.type, { at: hit?.at ?? 0, entries: hit?.entries ?? [], loading });
  const entries = await loading;
  cache.set(source.type, { at: Date.now(), entries });
  for (const e of entries) {
    if (!titles.has(objectLink({ type: source.type, id: e.id }))) changed = true;
    remember(source.type, e);
  }
  notify();
  return entries;
}

const stale = new Set<string>();
let reload: ReturnType<typeof setTimeout> | undefined;
/**
 * Dinge dieser Arten haben sich geändert: Die nächste Suche liest neu (eine eben angelegte Person stünde sonst bis zu
 * 15 Sekunden nicht im @-Menü), und sichtbare Erwähnungen bekommen den neuen Namen.
 */
export function objectsChanged(types: readonly string[]) {
  for (const type of types) {
    changes.set(type, (changes.get(type) ?? 0) + 1);
    const hit = cache.get(type);
    if (!hit) continue;
    hit.at = 0;
    stale.add(type);
  }
  if (!stale.size || !listeners.size || reload !== undefined) return;
  reload = setTimeout(() => { reload = undefined; for (const type of [...stale]) refresh(type); }, 1000);
}
function refresh(type: string) {
  const source = sources.get(type);
  if (!stale.delete(type) || !source) return;
  void listOf(source).catch(() => undefined);
}

export function forgetNotionTitles() {
  for (const key of titles.keys()) if (key.startsWith("based://notion/")) titles.delete(key);
  changed = true;
  notify();
}

const WORD_BREAK = /[\s\-_.@]/;

/** Titel und Angabe gefaltet wie im Index der Seiten; einmal je Eintrag, nicht bei jedem Buchstaben. */
const foldedOf = new WeakMap<ObjectEntry, { title: string; detail: string }>();
function folded(e: ObjectEntry) {
  let f = foldedOf.get(e);
  if (!f) foldedOf.set(e, (f = { title: fold(e.title), detail: fold(e.detail ?? "") }));
  return f;
}

/**
 * Treffer bewerten: Anfang des Titels vor Wortanfang vor irgendwo; Angabe und verstreute Wörter zählen schwächer.
 * `q` ist gefaltet („vertrage“ findet „Verträge“, wie bei den Seiten).
 */
export function matchScore(e: ObjectEntry, q: string, titleOnly = false): number {
  if (!q) return 1;
  const { title: t, detail: extra } = folded(e);
  const detail = titleOnly ? "" : extra;
  if (t.startsWith(q)) return 4;
  // Scan only actual occurrences. A query containing a delimiter can match a
  // title or substring but never fit inside one of the old split() words.
  const at = t.indexOf(q);
  if (at >= 0) {
    if (!WORD_BREAK.test(q)) {
      for (let i = at; i >= 0; i = t.indexOf(q, i + 1)) if (WORD_BREAK.test(t[i - 1]!)) return 3;
    }
    return 2;
  }
  if (detail.includes(q)) return 1;
  return q.includes(" ") && q.split(/\s+/).every((w) => t.includes(w) || detail.includes(w)) ? 1 : 0;
}

/** Punkte eines Treffers, der nur bis auf einen Tippfehler passt: er zählt nur, wenn sonst nichts passt. */
const NEAR = 0.5;
function near(e: ObjectEntry, q: string): boolean {
  const words = folded(e).title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return q.split(/\s+/).every((t) => {
    // Bis drei Buchstaben träfe ein Tippfehler fast jedes kurze Wort.
    const budget = t.length > 3 ? typoBudget(t) : 0;
    return words.some((w) => w.startsWith(t) || (budget > 0 && (typoDistance(w, t, budget) <= budget
      || (w.length > t.length && typoDistance(w.slice(0, t.length), t, budget) <= budget))));
  });
}

/** Die Treffergrenze des Verzeichnisses darf eine Kontaktzeile nicht zur gewöhnlichen Seite machen. */
export async function contactRows(ids: Set<string>, since: number): Promise<Map<string, ObjectMentionRef>> {
  const rows = new Map<string, ObjectMentionRef>();
  await Promise.all(["person", "company"].map(async type => {
    const source = sources.get(type);
    if (!source) return;
    const all = await listOf(source, since);
    let index = contactsByID.get(all);
    if (!index) {
      index = new Map(all.map(entry => [entry.id, entry]));
      contactsByID.set(all, index);
    }
    for (const id of ids) {
      const entry = index.get(id);
      if (entry) rows.set(id, remember(type, entry));
    }
  }));
  return rows;
}

const LIMIT = 8;

interface WorkspaceDirectory extends ObjectDirectory {
  search(query: string, unavailable?: (type: string) => void,
    localHits?: (refs: ObjectMentionRef[]) => void, signal?: AbortSignal,
    options?: { type: string; titleOnly: boolean }): Promise<ObjectMentionRef[]>;
}

type Ranked = { e: ObjectEntry; type: string; score: number };
const order = (a: Ranked, b: Ranked) => b.score - a.score || a.e.title.localeCompare(b.e.title);

// A source cannot contribute more than LIMIT entries to the combined result.
// Insert after ties to preserve source order, including across async replies.
function rank(entries: ObjectEntry[], type: string, q: string, searched: boolean, titleOnly = false): Ranked[] {
  const best: Ranked[] = [];
  if (!q) {
    const e = entries.find(x => !x.archived);
    return e ? [{ e, type, score: 1 }] : best;
  }
  for (const e of entries) {
    if (e.archived) continue;
    let score = Math.max(searched && !titleOnly ? 2 : 0, matchScore(e, q, titleOnly));
    if (!score && (best[0]?.score ?? NEAR) <= NEAR && near(e, q)) score = NEAR;
    if (!score) continue;
    const last = best[LIMIT - 1];
    if (last && (last.score > score || (last.score === score && last.e.title.localeCompare(e.title) <= 0))) continue;
    const hit = { e, type, score };
    let at = best.length;
    while (at && order(hit, best[at - 1]!) < 0) at--;
    best.splice(at, 0, hit);
    if (best.length > LIMIT) best.pop();
  }
  return best;
}

export function objectDirectory(open: (link: string) => void, since = 0): WorkspaceDirectory {
  return {
    async search(query, unavailable, localHits, signal, options) {
      const raw = query.trim();
      const q = fold(raw);
      const combine = (groups: Ranked[][]) => {
        const hits = groups.flat();
        if (q) hits.sort(order);
        const exact = hits.some(h => h.score > NEAR);
        const refs = hits.filter(h => !exact || h.score > NEAR).slice(0, LIMIT).map(h => remember(h.type, h.e));
        notify();
        return refs;
      };
      const local: Promise<Ranked[]>[] = [];
      let pending = 0;
      const all = [...sources.values()].filter(s => !options || (options.type === "all" ? s.type !== "chat" : s.type === options.type)).map(s => {
        const searched = !!s.search && q.length >= 2;
        if (searched) pending++;
        const read = async () => {
          try {
            const entries = searched ? await readDeadline(s.search!(raw.toLowerCase(), signal, options?.titleOnly))
              : await listOf(s, ["person", "company", "file", "folder"].includes(s.type) ? since : 0);
            return signal?.aborted ? [] : rank(entries, s.type, q, searched, options?.titleOnly);
          } catch {
            if (!signal?.aborted) unavailable?.(s.type);
            return [];
          } finally {
            if (searched) pending--;
          }
        };
        const result = read();
        if (!searched) local.push(result);
        return result;
      });
      // Quick Find can show contacts, projects and files while mail and run
      // history are still in flight. Other callers only consume the final list.
      if (localHits && pending) {
        const groups = await Promise.all(local);
        if (pending && !signal?.aborted && groups.some(g => g.some(h => h.score > NEAR))) localHits(combine(groups));
      }
      const groups = await Promise.all(all);
      return signal?.aborted ? [] : combine(groups);
    },
    get(link) {
      const known = titles.get(link);
      const ref = parseObjectLink(link);
      if (known) {
        if (ref && stale.has(ref.type)) refresh(ref.type);
        return known;
      }
      // Unbekannt: Liste der Art im Hintergrund laden; die Erwähnung zeigt bis dahin den gespeicherten Text
      const source = ref && sources.get(ref.type);
      if (source?.list && !cache.get(source.type)?.loading) void listOf(source).catch(() => undefined);
      return undefined;
    },
    hidden: (id) => ["person", "company"].some(type => cache.get(type)?.entries.some(e => e.archived && e.id === id)),
    open,
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

/** Kann die App diese Adresse öffnen (hat die Art eine Heimat)? */
export const canOpenObject = (link: string): boolean => {
  const ref = parseObjectLink(link);
  return !!ref && !!routeOfObject(ref);
};

/** Nur für Tests: Zwischenstand leeren. */
export function resetObjectDirectory(): void {
  sources.clear();
  cache.clear();
  titles.clear();
  listeners.clear();
  stale.clear();
  if (reload !== undefined) clearTimeout(reload);
  reload = undefined;
  changed = false;
}
