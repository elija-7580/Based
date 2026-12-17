// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Objekt-Vertrag, Etappe 3 (Plan „Based benutzbar machen“, 12.12.2026): Jede Art, die in der App eine Heimat hat,
// meldet hier eine Quelle an – Suche und Titel. Daraus folgt überall gleich: das @-Menü im Editor findet Personen,
// Firmen, Calls, Dateien, Agenten, Läufe und Mails wie Seiten; eine Erwähnung trägt die eine Adresse
// `based://<art>/<id>` (Datenformat: die vorhandene Link-Erwähnung) und zeigt den aktuellen Titel; ein Klick öffnet
// das Ding an seiner Heimat (`routeOfObject`). Bereiche bauen keine eigene Suche oder eigene Verweise mehr.
import { readDeadline } from "../shell/readDeadline.js";
import { objectLink, parseObjectLink } from "@based/core";
import type { ObjectDirectory, ObjectMentionRef } from "@based/editor";
import { OBJECT_NOUN, routeOfObject } from "./objects.js";

/** Ein Ding, wie eine Quelle es liefert. */
export interface ObjectEntry {
  id: string;
  title: string;
  /** Zweite Angabe im Menü („Acme Inc.“, „Yesterday“). */
  detail?: string | undefined;
}

export interface ObjectSource {
  type: string;
  /** Alle Dinge dieser Art (für kleine Mengen); die Verzeichnis-Suche filtert nach Titel und Angabe. */
  list?: () => Promise<ObjectEntry[]>;
  /** Für große Mengen (Mail): selbst suchen; ab zwei Zeichen. */
  search?: (query: string) => Promise<ObjectEntry[]>;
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
  person: "People", company: "Companies", call: "Calls", mail: "Mail", file: "Files", folder: "Folders", project: "Projects",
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

async function listOf(source: ObjectSource, since = 0): Promise<ObjectEntry[]> {
  if (!source.list) return [];
  const hit = cache.get(source.type);
  if (hit && hit.at >= since && Date.now() - hit.at < FRESH_MS) return hit.entries;
  if (hit?.loading) return hit.loading;
  const loading = readDeadline(source.list()).catch((error) => { cache.delete(source.type); throw error; });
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

/** Treffer bewerten: Anfang des Titels vor Wortanfang vor irgendwo; Angabe zählt schwächer. */
export function matchScore(e: ObjectEntry, q: string): number {
  if (!q) return 1;
  const t = e.title.toLowerCase();
  if (t.startsWith(q)) return 4;
  if (t.split(/[\s\-_.@]+/).some((w) => w.startsWith(q))) return 3;
  if (t.includes(q)) return 2;
  return e.detail?.toLowerCase().includes(q) ? 1 : 0;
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

export function objectDirectory(open: (link: string) => void, since = 0): ObjectDirectory {
  return {
    async search(query, unavailable) {
      const q = query.trim().toLowerCase();
      const all = await Promise.all([...sources.values()].map(async (s) => {
        try {
          // Eigene Suche ab zwei Zeichen (große Mengen: Mail, ganze Lauf-Geschichte); sonst die Liste der Art
          if (s.search && q.length >= 2) return (await readDeadline(s.search(q))).map((e) => ({ e, type: s.type, score: Math.max(2, matchScore(e, q)) }));
          if (s.search && !s.list) return [];
          return (await listOf(s, ["person", "company", "file", "folder"].includes(s.type) ? since : 0)).map((e) => ({ e, type: s.type, score: matchScore(e, q) }));
        } catch { unavailable?.(s.type); return []; }
      }));
      const hits = all.flat().filter((h) => h.score > 0);
      // Ohne Suchwort: die ersten Dinge jeder Art, damit jede Art einmal sichtbar wird
      if (!q) {
        const firstOf = new Map<string, (typeof hits)[number]>();
        for (const h of hits) if (!firstOf.has(h.type)) firstOf.set(h.type, h);
        return [...firstOf.values()].slice(0, LIMIT).map((h) => remember(h.type, h.e));
      }
      hits.sort((a, b) => b.score - a.score || a.e.title.localeCompare(b.e.title));
      const refs = hits.slice(0, LIMIT).map((h) => remember(h.type, h.e));
      notify();
      return refs;
    },
    get(link) {
      const known = titles.get(link);
      if (known) return known;
      // Unbekannt: Liste der Art im Hintergrund laden; die Erwähnung zeigt bis dahin den gespeicherten Text
      const ref = parseObjectLink(link);
      const source = ref && sources.get(ref.type);
      if (source?.list && !cache.get(source.type)?.loading) void listOf(source).catch(() => undefined);
      return undefined;
    },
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
  changed = false;
}
