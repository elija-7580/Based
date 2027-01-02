// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verknüpfte Datenbanken: Ansichten einer Datenbank, die auf einer anderen Seite liegt. Der Export zeigt davon nur die
// Zeilen, und `databases/{id}` gibt sie nicht heraus – ihre Ansichten (Name, Layout, Filter, Sortierung, Gruppen) aber
// schon. Gefragt wird erst, wenn der Inhalt einer Seite so einen Container nennt; dadurch braucht ein fortgesetzter
// Lauf keinen gemerkten Zwischenstand.
import type { JSONValue } from "../../json.js";
import type { DatabaseView } from "../../model/records.js";
import { NotionAPIError, type NotionClient } from "../notion-api/client.js";
import { addWidgets, at, isMissing, jarr, jobj, jstr, nid, readContainerViews, readSourceViews, tabSources } from "../notion-api/crawler.js";
import { mapLinkedDatabase, type MappedLinkedDatabase } from "../notion-api/mapper.js";
import type { ImportPlaces } from "../import-places.js";
import { notionUUID } from "../importids.js";

/** Was sich über den Container einer verknüpften Datenbank herausfinden ließ. */
export interface LinkedContainer {
  views: DatabaseView[];
  /** Zeitspalten, die die Quelle für diese Ansichten braucht. */
  properties: MappedLinkedDatabase["properties"];
  /** Notion hat nicht alle Ansichten hergegeben (Serverfehler, oder eine genannte Ansicht oder Quelle ist nicht lesbar). */
  unreadable: boolean;
}

/** Ansichten einer Quelle nach Container; `failed`: warum welche fehlen. */
interface SourceViews { byContainer: Map<string, JSONValue[]>; failed: unknown }

const PERSON_KEYS = ["people", "created_by", "last_edited_by"];

export class LinkedDatabases {
  private readonly sources = new Map<string, Promise<JSONValue | undefined>>();
  private readonly databases = new Map<string, Promise<JSONValue | undefined>>();
  private readonly bySource = new Map<string, Promise<SourceViews>>();
  private readonly names = new Map<string, Promise<string | undefined>>();
  private users: Promise<Map<string, string>> | undefined;
  private alive: { until: number; check: Promise<boolean> } | undefined;
  readonly notes = new Set<string>();
  /** Ziele der Zeilen in `notes` (#898). */
  readonly places: ImportPlaces = {};

  constructor(private readonly client: NotionClient) {}

  private note(text: string, id: string) {
    this.notes.add(text);
    this.places[text] = [{ kind: "database", id, title: "Linked database" }];
  }

  /**
   * Ansichten des Containers, oder `undefined`, wenn er keine verknüpfte Datenbank ist (oder die API ihn nicht kennt).
   * `sourceDatabase`: Datenbank, aus der die Zeilen im Export stammen, falls bekannt.
   */
  async container(container: string, sourceDatabase?: string): Promise<LinkedContainer | undefined> {
    let failed: unknown;
    const skip = (e: unknown) => { failed = e; };
    // Eine einzelne Ansicht, die Notion nennt, aber nicht zeigt, fehlt hier: das gehört gemeldet.
    let partial = false;
    const lostView = (e: unknown) => { if (isMissing(e)) partial = true; else this.each(skip)(e); };
    let raw = await this.tolerate(readContainerViews(this.client, container, lostView), [], skip);
    if (raw.length === 0 && sourceDatabase !== undefined) raw = await this.fromSource(container, sourceDatabase, skip);
    const wanted = [...new Set(raw.flatMap((v) => { const id = nid(at(v, "data_source_id")); return id ? [id] : []; }))];
    const sources = new Map<string, JSONValue>();
    for (const id of wanted) {
      const src = await this.source(id, skip);
      if (src === undefined) continue;
      // Die Datenbank selbst: ihre Ansichten hat die Struktur schon geschrieben.
      if (nid(at(src, "parent", "database_id")) === container) return undefined;
      sources.set(id, src);
    }
    // Erst jetzt prüfen, ob Notion sonst antwortet: ist der Dienst ganz weg, hält der Lauf an und geht später weiter.
    if (failed !== undefined) {
      if (!(await this.responds())) throw failed;
      this.note(`Notion couldn't return all views of the linked database ${container} (${failed instanceof Error ? failed.message : String(failed)}).`, container);
    }
    if (partial) this.note(`Notion listed views of the linked database ${container} that it didn't return.`, container);
    const unshared = tabSources(raw).filter((id) => !sources.has(id));
    if (unshared.length > 0) this.note(`The linked database ${container} has views of ${unshared.length} database${unshared.length === 1 ? "" : "s"} that ${unshared.length === 1 ? "isn't" : "aren't"} shared with the integration.`, container);
    if (sources.size === 0) return failed === undefined && !partial && unshared.length === 0 ? undefined : { views: [], properties: [], unreadable: true };
    const mapped = mapLinkedDatabase({ container, views: raw, sources, users: await this.people(raw), missing: await this.missingTargets(sources) });
    for (const n of mapped.notes) this.note(n, container);
    return { views: mapped.views, properties: mapped.properties, unreadable: failed !== undefined || partial || unshared.length > 0 };
  }

  /** Umweg über die Quelle: alle ihre Ansichten, nach Container sortiert (einmal je Quelle). */
  private async fromSource(container: string, database: string, onError: (e: unknown) => void): Promise<JSONValue[]> {
    const db = await this.tolerate(this.client.get(`databases/${database}`), null, onError);
    const out: JSONValue[] = [];
    for (const x of jarr(at(db, "data_sources"))) {
      const ds = nid(at(x, "id"));
      if (!ds) continue;
      let all = this.bySource.get(ds);
      if (all === undefined) {
        const got: SourceViews = { byContainer: new Map(), failed: undefined };
        const note = (e: unknown) => { got.failed = e; };
        let missing = 0;
        const lostView = (e: unknown) => { if (isMissing(e)) missing += 1; else this.each(note)(e); };
        all = this.tolerate(readSourceViews(this.client, ds, lostView), [], note).then((views) => {
          // Zu welchem Container sie gehören, sagt Notion nicht; still fehlen sollen sie trotzdem nicht.
          if (missing > 0) this.note(`Notion didn't return ${missing} view${missing === 1 ? "" : "s"} of database ${database}; a linked database may lack a tab.`, database);
          for (const v of views) { const c = nid(at(v, "parent", "database_id")); if (c) got.byContainer.set(c, [...(got.byContainer.get(c) ?? []), v]); }
          // Widgets eines Dashboards können unter einer anderen Datenbank stehen.
          const all = new Map(views.flatMap((v): [string, JSONValue][] => { const id = nid(at(v, "id")); return id ? [[id, v]] : []; }));
          for (const [c, mine] of got.byContainer) got.byContainer.set(c, addWidgets(mine, all));
          return got;
        });
        this.bySource.set(ds, all);
      }
      const { byContainer, failed } = await all;
      const mine = byContainer.get(container) ?? [];
      out.push(...mine);
      // Zu welchem Container eine unlesbare Ansicht gehört, sagt Notion nicht: gemeldet wird, wer keine bekam.
      if (failed !== undefined && mine.length === 0) onError(failed);
      else if (failed !== undefined) this.note(`Notion couldn't return all views of database ${database} (${failed instanceof Error ? failed.message : String(failed)}); a linked database may lack a tab.`, database);
    }
    return out;
  }

  /**
   * Relationsziele, die Notion nicht hergibt. Der Import der Quelle macht aus so einer Spalte Text; ein Filter auf
   * Seiten-IDs stünde dann wirkungslos in der Ansicht, ohne dass der Bericht ihn nennt.
   */
  private async missingTargets(sources: ReadonlyMap<string, JSONValue>): Promise<Set<string>> {
    const out = new Set<string>();
    for (const src of sources.values()) {
      for (const prop of Object.values(jobj(at(src, "properties")) ?? {})) {
        const ds = nid(at(prop, "relation", "data_source_id")), db = nid(at(prop, "relation", "database_id"));
        const target = ds ?? db;
        if (target === undefined || sources.has(target) || out.has(target)) continue;
        const own = ds !== undefined ? [ds] : jarr(at(await this.database(target), "data_sources")).flatMap((x) => { const id = nid(at(x, "id")); return id ? [id] : []; });
        if (own.length !== 1 || (await this.source(own[0]!, () => undefined)) === undefined) out.add(target);
      }
    }
    return out;
  }

  private database(id: string): Promise<JSONValue | undefined> {
    let p = this.databases.get(id);
    if (p === undefined) { p = this.client.get(`databases/${id}`); this.databases.set(id, p); }
    return this.tolerate<JSONValue | undefined>(p, undefined);
  }

  private source(id: string, onError: (e: unknown) => void): Promise<JSONValue | undefined> {
    let p = this.sources.get(id);
    if (p === undefined) { p = this.client.get(`data_sources/${id}`); this.sources.set(id, p); }
    return this.tolerate<JSONValue | undefined>(p, undefined, onError);
  }

  /** Personenfilter nennen Nutzer-IDs, Based kennt Namen. Nur holen, wenn eine Ansicht nach Personen filtert. */
  private async people(views: readonly JSONValue[]): Promise<Map<string, string>> {
    const wanted = views.flatMap((v) => {
      const source = nid(at(v, "data_source_id"));
      const quick = Object.entries(jobj(at(v, "quick_filters")) ?? {}).map(([property, c]): JSONValue => ({ property, ...jobj(c) }));
      return source === undefined ? [] : [at(v, "filter") ?? null, ...quick].flatMap((f) => personFilters(f)).map((x) => ({ ...x, source }));
    });
    if (wanted.length === 0) return new Map();
    this.users ??= this.tolerate(this.client.paginateGet("users"), []).then((list) => new Map(list.flatMap((u): [string, string][] => {
      const id = nid(at(u, "id")), n = jstr(at(u, "name")) ?? jstr(at(u, "person", "email"));
      return id && n !== undefined ? [[id, n]] : [];
    })));
    const out = new Map(await this.users);
    for (const w of wanted) {
      if (out.has(w.user) || w.rows === false) continue;
      const name = await this.nameFromRows(w);
      if (name !== undefined) out.set(w.user, name);
    }
    return out;
  }

  /** Gäste und frühere Mitglieder fehlen in `GET /users`: ihr Name steht in einer Zeile, die sie nennt. */
  private nameFromRows(w: PersonFilter & { source: string }): Promise<string | undefined> {
    const key = `${w.source}|${w.property}|${w.user}`;
    let p = this.names.get(key);
    if (p === undefined) {
      const query = { page_size: 1, filter: { property: w.property, [w.key]: { contains: w.user } } };
      p = this.tolerate(this.client.post(`data_sources/${w.source}/query`, query), null).then((r) => {
        for (const row of jarr(at(r, "results"))) {
          for (const v of Object.values(jobj(at(row, "properties")) ?? {})) {
            const body = at(v, w.key);
            for (const u of Array.isArray(body) ? body : [body]) if (nid(at(u, "id")) === w.user) { const n = jstr(at(u, "name")); if (n) return n; }
          }
        }
        return undefined;
      });
      this.names.set(key, p);
    }
    return p;
  }

  /** Antwortet Notion auf eine einfache Anfrage? Trennt eine kaputte Ansicht von einem Ausfall. */
  private responds(): Promise<boolean> {
    const now = Date.now();
    if (this.alive === undefined || now > this.alive.until) {
      this.alive = { until: now + 60_000, check: this.client.get("users/me").then(() => true, (e: unknown) => { if (isServerError(e)) return false; if (!isMissing(e)) throw e; return true; }) };
    }
    return this.alive.check;
  }

  private readonly each = (onServerError: (e: unknown) => void) => (e: unknown) => {
    if (isMissing(e)) return;
    if (!isServerError(e)) throw e;
    onServerError(e);
  };

  /** „Nicht gefunden“ und (nach den Wiederholungen des Clients) Serverfehler halten den Lauf nicht auf; alles andere schon. */
  private tolerate<T>(p: Promise<T>, fallback: T, onServerError?: (e: unknown) => void): Promise<T> {
    return p.catch((e: unknown) => { this.each(onServerError ?? (() => undefined))(e); return fallback; });
  }
}

const isServerError = (e: unknown) => e instanceof NotionAPIError && e.kind === "http" && e.status >= 500;

interface PersonFilter { property: string; key: string; user: string; /** `false`: steht nicht in einer Personenspalte der Zeile. */ rows?: boolean }

/** Alle Nutzer-IDs, nach denen ein Filter fragt, mit Eigenschaft und Art. */
function personFilters(f: JSONValue | undefined): PersonFilter[] {
  const items = at(f, "and") ?? at(f, "or");
  if (Array.isArray(items)) return items.flatMap(personFilters);
  const property = jstr(at(f, "property"));
  if (property === undefined) return [];
  // Rollup über Personen: der Name kommt aus der Nutzerliste; nach dem Rollup selbst lässt sich so nicht fragen.
  const rollup = Object.values(jobj(at(f, "rollup")) ?? {}).flatMap((x) => personFilters({ ...jobj(x), property }));
  if (rollup.length > 0) return rollup.map((x) => ({ ...x, rows: false }));
  return PERSON_KEYS.flatMap((key) => Object.values(jobj(at(f, key)) ?? {}).flatMap((v) => (Array.isArray(v) ? v : [v])).flatMap((v) => {
    const user = typeof v === "string" ? notionUUID(v) : undefined;
    return user === undefined ? [] : [{ property, key, user }];
  }));
}
