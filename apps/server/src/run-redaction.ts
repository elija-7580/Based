// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Redact sensitive details“ für Läufe, die ganz auf dem Server laufen (28.12.2026). docs/server.md „Schwärzen“.
//
// - Die Einstellung liegt in der Server-Datenbank und gilt für Läufe, Mail-Sortierung, Ideen und Projektplanung. Die Apps
//   des Besitzers lesen und schreiben sie mit (web brain/redactSync.ts), damit ein Schalter überall gilt.
// - API-Modelle: wie in der App, Platzhalter vor jedem Aufruf (`RedactingProvider`). Lokale Modelle (Ollama) nie.
// - Abo-Agenten (Claude Code, Codex …): Auftrag und Verlauf gehen mit Platzhaltern raus. Ihre Werkzeuge rufen sie über
//   `/mcp?session=`; dort setzt der Server echte Angaben in den Aufruf ein und schwärzt die Antwort. Das geht nur, weil
//   die Zuordnung hier entsteht. Was die CLI selbst öffnet (Dateien, Web, Befehle), sieht Based nicht.
// - Die Zuordnung bleibt im Speicher und gilt für genau einen Lauf.
import { type CodexChatBackend, REDACT_KINDS, Redactor, RedactingProvider, type AIProvider, type ModelEngine, type RedactKind } from "@based/brain";
import type { JSONValue } from "@based/core";
import type { SqlDatabase } from "@based/sync";
import type { AuditLog } from "./audit.js";
import { error, type RouteResult, type Router } from "./router.js";

export interface RedactionSetting { enabled: boolean; kinds: RedactKind[]; names: string[]; updatedAt: number }

const MAX_NAMES = 2000;

export class RunRedaction {
  /** Sitzungen der Abo-Agenten, die gerade einen geschwärzten Lauf ausführen. */
  private readonly sessions = new Map<string, Redactor>();

  /** `people`: Namen aus dem Gedächtnis des Workspaces. */
  constructor(private readonly db: SqlDatabase, private readonly people: () => string[], private readonly now: () => number = Date.now) {
    db.exec("CREATE TABLE IF NOT EXISTS run_redaction (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL, kinds TEXT NOT NULL, names TEXT NOT NULL, updated REAL NOT NULL)");
  }

  /** `undefined`: noch nie gesetzt (dann aus). */
  setting(): RedactionSetting | undefined {
    const r = this.db.all("SELECT enabled, kinds, names, updated FROM run_redaction WHERE id = 1")[0];
    if (!r) return undefined;
    const list = (v: unknown): string[] | undefined => {
      try { const l = JSON.parse(String(v)) as unknown; return Array.isArray(l) ? l.filter((x): x is string => typeof x === "string") : undefined; } catch { return undefined; }
    };
    // Unlesbar heißt: alles schwärzen, nicht weniger.
    const kinds = list(r.kinds)?.filter((k): k is RedactKind => (REDACT_KINDS as readonly string[]).includes(k)) ?? [...REDACT_KINDS];
    return { enabled: Number(r.enabled) === 1, kinds, names: list(r.names) ?? [], updatedAt: Number(r.updated) };
  }
  set(s: Omit<RedactionSetting, "updatedAt">) {
    const at = Math.max(this.now(), (this.setting()?.updatedAt ?? 0) + 1);
    this.db.run("INSERT OR REPLACE INTO run_redaction(id, enabled, kinds, names, updated) VALUES(1, ?, ?, ?, ?)", [s.enabled ? 1 : 0, JSON.stringify(s.kinds), JSON.stringify(s.names), at]);
  }

  /** Ein frischer Redactor für einen Lauf; `undefined`, wenn nicht geschwärzt wird. Fehlen die Namen, scheitert der Lauf. */
  redactor(): Redactor | undefined {
    const s = this.setting();
    return s?.enabled ? new Redactor({ names: [...(s.kinds.includes("PERSON") ? this.people() : []), ...s.names], kinds: new Set(s.kinds) }) : undefined;
  }

  /** Für `/mcp`: der Redactor des Laufs, zu dem diese Sitzung gehört. */
  ofSession(id: string): Redactor | undefined { return this.sessions.get(id); }

  /** Backend für einen geschwärzten Lauf: merkt sich seine Sitzungen; Rückfragen der CLI nennen wieder echte Angaben. */
  backend<B extends CodexChatBackend>(inner: B, r: Redactor): B {
    return {
      ...inner,
      create: async (input) => {
        const view = await inner.create(input);
        this.sessions.set(view.id, r);
        return view;
      },
      inbox: async (since, waitMs, signal) => {
        const found = await inner.inbox(since, waitMs, signal);
        return { ...found, items: found.items.map((i) => ({ ...i, ...(r.restoreJSON({ title: i.title, detail: i.detail, ...(i.argument === undefined ? {} : { argument: i.argument }) }) as { title: string; detail: string; argument?: string }) })) };
      },
      close: async (id) => {
        this.sessions.delete(id);
        await inner.close(id);
      },
    };
  }

  /** Hintergrundplanung: Das Modell steht seit dem Start fest, ob geschwärzt wird, entscheidet jeder Aufruf. */
  around(model: ModelEngine): ModelEngine {
    return model.withStream((provider: AIProvider) => (messages, o) => {
      const r = isLocalModel(provider.id) ? undefined : this.redactor();
      return (r ? new RedactingProvider(provider, r) : provider).stream(messages, o);
    });
  }
}

/** Läuft das Modell im eigenen Haus? Wie in der App nur Ollama. */
export const isLocalModel = (provider: string) => provider === "ollama";

export function registerRunRedaction(router: Router, redaction: RunRedaction, audit: AuditLog) {
  const path = "/agents/v1/redaction";
  const view = (): RouteResult => {
    const s = redaction.setting();
    return { status: 200, json: s ? { configured: true, ...s } : { configured: false }, headers: { "Cache-Control": "no-store" } };
  };
  router.add("GET", path, view);
  router.add("POST", path, ({ body }) => {
    let v: { [k: string]: JSONValue };
    try { v = (JSON.parse(body.toString("utf8")) as { [k: string]: JSONValue } | null) ?? {}; } catch { return error("invalid request", 400); }
    const { enabled, kinds, names } = v;
    if (typeof enabled !== "boolean" || !Array.isArray(kinds) || !Array.isArray(names) || names.length > MAX_NAMES) return error("expected enabled, kinds and names", 400);
    const next = {
      enabled,
      kinds: REDACT_KINDS.filter((k) => kinds.includes(k)),
      names: [...new Set(names.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter((n) => n && n.length <= 200))],
    };
    const before = redaction.setting();
    audit.atomic(() => {
      redaction.set(next);
      if ((before?.enabled ?? false) !== enabled || (enabled && before && String(before.kinds) !== String(next.kinds))) audit.add("run_redaction_changed", { detail: { enabled, kinds: next.kinds.length } });
    });
    router.config.log.info("run redaction changed", { enabled });
    return view();
  }, { bodyLimit: 512 * 1024 });
}
