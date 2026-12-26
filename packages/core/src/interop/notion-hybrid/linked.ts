// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verknüpfte Datenbanken: Ansichten einer Datenbank, die auf einer anderen Seite liegt. Der Export zeigt davon nur die
// Zeilen, und `databases/{id}` gibt sie nicht heraus – ihre Ansichten (Name, Layout, Filter, Sortierung, Gruppen) aber
// schon. Gefragt wird erst, wenn der Inhalt einer Seite so einen Container nennt; dadurch braucht ein fortgesetzter
// Lauf keinen gemerkten Zwischenstand.
import type { JSONValue } from "../../json.js";
import type { DatabaseView } from "../../model/records.js";
import type { NotionClient } from "../notion-api/client.js";
import { at, isMissing, jarr, jstr, nid, readContainerViews, readSourceViews } from "../notion-api/crawler.js";
import { mapLinkedDatabase } from "../notion-api/mapper.js";

export class LinkedDatabases {
  private readonly sources = new Map<string, Promise<JSONValue | undefined>>();
  private readonly bySource = new Map<string, Promise<Map<string, JSONValue[]>>>();
  private users: Promise<Map<string, string>> | undefined;
  readonly notes = new Set<string>();

  constructor(private readonly client: NotionClient) {}

  /**
   * Ansichten des Containers, oder `undefined`, wenn er keine verknüpfte Datenbank ist (oder nicht lesbar).
   * `sourceDatabase`: Datenbank, aus der die Zeilen im Export stammen, falls bekannt.
   */
  async views(container: string, sourceDatabase?: string): Promise<DatabaseView[] | undefined> {
    let raw = await this.orMissing(readContainerViews(this.client, container, this.skipMissing), []);
    if (raw.length === 0 && sourceDatabase !== undefined) raw = await this.fromSource(container, sourceDatabase);
    const wanted = [...new Set(raw.flatMap((v) => { const id = nid(at(v, "data_source_id")); return id ? [id] : []; }))];
    const sources = new Map<string, JSONValue>();
    for (const id of wanted) {
      const src = await this.source(id);
      if (src === undefined) continue;
      // Die Datenbank selbst: ihre Ansichten hat die Struktur schon geschrieben.
      if (nid(at(src, "parent", "database_id")) === container) return undefined;
      sources.set(id, src);
    }
    if (sources.size === 0) return undefined;
    const mapped = mapLinkedDatabase({ container, views: raw, sources, users: await this.people(raw) });
    for (const n of mapped.notes) this.notes.add(n);
    return mapped.views.length > 0 ? mapped.views : undefined;
  }

  /** Umweg über die Quelle: alle ihre Ansichten, nach Container sortiert (einmal je Quelle). */
  private async fromSource(container: string, database: string): Promise<JSONValue[]> {
    const db = await this.orMissing(this.client.get(`databases/${database}`), null);
    const out: JSONValue[] = [];
    for (const x of jarr(at(db, "data_sources"))) {
      const ds = nid(at(x, "id"));
      if (!ds) continue;
      let all = this.bySource.get(ds);
      if (all === undefined) {
        all = this.orMissing(readSourceViews(this.client, ds, this.skipMissing), []).then((views) => {
          const m = new Map<string, JSONValue[]>();
          for (const v of views) { const c = nid(at(v, "parent", "database_id")); if (c) m.set(c, [...(m.get(c) ?? []), v]); }
          return m;
        });
        this.bySource.set(ds, all);
      }
      out.push(...((await all).get(container) ?? []));
    }
    return out;
  }

  private source(id: string): Promise<JSONValue | undefined> {
    let p = this.sources.get(id);
    if (p === undefined) { p = this.orMissing<JSONValue | undefined>(this.client.get(`data_sources/${id}`), undefined); this.sources.set(id, p); }
    return p;
  }

  /** Personenfilter nennen Nutzer-IDs, Based kennt Namen. Nur holen, wenn eine Ansicht nach Personen filtert. */
  private async people(views: readonly JSONValue[]): Promise<Map<string, string>> {
    if (!/"(people|created_by|last_edited_by)"/.test(JSON.stringify(views.map((v) => [at(v, "filter") ?? null, at(v, "quick_filters") ?? null])))) return new Map();
    this.users ??= this.orMissing(this.client.paginateGet("users"), []).then((list) => new Map(list.flatMap((u): [string, string][] => {
      const id = nid(at(u, "id")), n = jstr(at(u, "name")) ?? jstr(at(u, "person", "email"));
      return id && n !== undefined ? [[id, n]] : [];
    })));
    return this.users;
  }

  private readonly skipMissing = (e: unknown) => { if (!isMissing(e)) throw e; };
  private orMissing<T>(p: Promise<T>, fallback: T): Promise<T> { return p.catch((e: unknown) => { if (!isMissing(e)) throw e; return fallback; }); }
}
