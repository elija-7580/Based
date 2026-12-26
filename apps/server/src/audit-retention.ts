// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Wie lange das Protokoll (audit.ts) Einträge behält (docs/server.md „Aufbewahrung“). Ohne Einstellung für immer; nur der
// Besitzer kann mit seinem Passwort eine Frist setzen.
//
// Das Protokoll bleibt nur anhängend: die Datenbank lehnt Löschen weiter ab. Gelöscht wird ausschließlich hier, in einer
// Transaktion, die den Trigger für diesen Schritt weglegt, die abgelaufenen Einträge entfernt, einen Eintrag darüber
// schreibt und den Trigger unverändert zurücklegt. Misslingt ein Teil davon, bleibt alles, wie es war.
import type { IncomingMessage } from "node:http";
import type { SqlDatabase } from "@based/sync";
import { SERVER_ACTOR, type AuditActor, type AuditLog } from "./audit.js";
import type { Logger } from "./log.js";
import { error, type Caller, type RouteResult, type Router } from "./router.js";

/** 0 = für immer. */
export const RETENTION_YEARS = [0, 1, 2, 5] as const;
export type RetentionYears = (typeof RETENTION_YEARS)[number];
const DAY = 86_400_000;
/** Abgelaufenes geht einmal je Woche: jeder Durchgang hinterlässt selbst einen Eintrag. */
export const RETENTION_SWEEP_MS = 7 * DAY;
/**
 * Lag der letzte Durchgang länger zurück, war der Server lange aus, oder seine Uhr ist gesprungen. Eine falsche Uhr
 * löschte sonst auf einen Schlag alles: erst eine Woche später weitermachen.
 */
export const RETENTION_PAUSE_MS = 60 * DAY;

const isYears = (v: unknown): v is RetentionYears => (RETENTION_YEARS as readonly unknown[]).includes(v);

export class AuditRetention {
  constructor(private readonly db: SqlDatabase, private readonly audit: AuditLog, private readonly now: () => number = Date.now, private readonly log?: Logger) {
    db.exec("CREATE TABLE IF NOT EXISTS audit_retention (id INTEGER PRIMARY KEY CHECK (id = 1), years INTEGER NOT NULL, swept REAL NOT NULL)");
  }

  private row(): { years: RetentionYears; swept: number } {
    const r = this.db.all("SELECT years, swept FROM audit_retention WHERE id = 1")[0], years = Number(r?.years ?? 0);
    // Eine unbekannte Frist (neuerer Server) löscht nichts.
    return { years: isYears(years) ? years : 0, swept: Number(r?.swept ?? 0) };
  }

  get years(): RetentionYears { return this.row().years; }

  /** Vor diesem Zeitpunkt ist ein Eintrag abgelaufen: derselbe Kalendertag, so viele Jahre früher. */
  private cutoff(years: number): number {
    const d = new Date(this.now());
    d.setUTCFullYear(d.getUTCFullYear() - years);
    return d.getTime();
  }

  /** Wie viele Einträge jede Frist jetzt löschen würde. */
  expired(): Record<string, number> {
    const years = RETENTION_YEARS.filter((y) => y > 0);
    const r = this.db.all(`SELECT ${years.map((y) => `COALESCE(SUM(at < ?), 0) AS y${y}`).join(", ")} FROM audit_log`, years.map((y) => this.cutoff(y)))[0]!;
    return Object.fromEntries(years.map((y) => [y, Number(r[`y${y}`])]));
  }

  /** Frist setzen und Abgelaufenes gleich löschen, beides ganz oder gar nicht. Gibt die Zahl der gelöschten Einträge zurück. */
  set(years: RetentionYears): number {
    const from = this.row().years;
    return this.audit.atomic(() => {
      this.db.run("INSERT OR REPLACE INTO audit_retention(id, years, swept) VALUES(1, ?, ?)", [years, this.now()]);
      if (from !== years) this.audit.add("log_retention_changed", { detail: { from, to: years } });
      return this.remove(years, this.audit.actor());
    });
  }

  /** Vom Takt gerufen. */
  sweep(): number {
    const { years, swept } = this.row(), t = this.now();
    if (!years || (t >= swept && t - swept < RETENTION_SWEEP_MS)) return 0;
    return this.audit.atomic(() => {
      this.db.run("UPDATE audit_retention SET swept = ? WHERE id = 1", [t]);
      return t < swept || t - swept > RETENTION_PAUSE_MS ? 0 : this.remove(years, SERVER_ACTOR);
    });
  }

  private remove(years: RetentionYears, actor: AuditActor): number {
    if (!years) return 0;
    const before = this.cutoff(years);
    const count = Number(this.db.all("SELECT COUNT(*) AS n FROM audit_log WHERE at < ?", [before])[0]!.n);
    if (!count) return 0;
    const trigger = this.db.all("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'audit_log_no_delete'")[0];
    if (!trigger) throw new Error("the audit log has no delete guard");
    this.db.exec("DROP TRIGGER audit_log_no_delete");
    this.db.run("DELETE FROM audit_log WHERE at < ?", [before]);
    this.db.exec(String(trigger.sql));
    // In `atomic`: ohne diesen Eintrag wird nichts gelöscht.
    this.audit.add("log_entries_removed", { actor, detail: { count, before: new Date(before).toISOString().slice(0, 10) } });
    return count;
  }

  /** Kurz nach dem Start und dann stündlich nachsehen; Rückgabe beendet es. */
  start(everyMs = 3_600_000, firstMs = 60_000): () => void {
    const look = () => {
      try { const count = this.sweep(); if (count) this.log?.info("audit log: expired entries removed", { count }); } catch (e) { this.log?.warning("audit log: expired entries not removed", { error: e instanceof Error ? e.name : "unknown" }); }
    };
    const timer = setInterval(look, everyMs);
    timer.unref?.();
    const first = setTimeout(look, firstMs);
    first.unref?.();
    return () => { clearTimeout(first); clearInterval(timer); };
  }
}

export interface RetentionRoutes {
  /** Lesen: Besitzer und Admins. */
  manage: (caller: Caller<unknown> | undefined) => boolean;
  /** Ändern: nur der Besitzer. */
  owner: (caller: Caller<unknown> | undefined) => boolean;
  hasAccount: () => boolean;
  /** Passwort (und zweiter Faktor) des Besitzers wie bei den Regeln für alle Agenten: ein Agent mit Befehlszeile kommt an das Haupt-Token, an das Passwort nicht. */
  withPassword: (req: IncomingMessage, caller: Caller<unknown> | undefined, v: Record<string, unknown>, path: string) => Promise<RouteResult>;
}

export function registerAuditRetention(router: Router, retention: AuditRetention, o: RetentionRoutes) {
  const path = "/audit/v1/retention";
  const view = (caller: Caller<unknown> | undefined, more: Record<string, unknown> = {}): RouteResult =>
    ({ status: 200, json: { years: retention.years, canChange: o.owner(caller), hasAccount: o.hasAccount(), ...more }, headers: { "Cache-Control": "no-store" } });

  // `?count=1`: dazu, wie viele Einträge jede Frist jetzt löschen würde (für die Rückfrage).
  router.add("GET", path, ({ caller, url }) => {
    if (!o.manage(caller)) return error("Only the owner or an admin can see the activity log", 403);
    return view(caller, url.searchParams.get("count") === "1" ? { expired: retention.expired() } : {});
  });
  router.add("POST", path, async ({ req, caller, body }) => {
    if (!o.owner(caller)) return error("Only the owner of this server can change how long the activity log is kept", 403);
    let v: Record<string, unknown>;
    try { v = (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return error("invalid request", 400); }
    if (!isYears(v.years)) return error("years must be 0 (forever), 1, 2 or 5", 400);
    const refused = await o.withPassword(req, caller, v, path);
    if (refused) return refused;
    const removed = retention.set(v.years);
    router.config.log.info("audit log retention changed", { years: v.years, removed });
    return view(caller, { removed });
  }, { bodyLimit: 4096 });
}
