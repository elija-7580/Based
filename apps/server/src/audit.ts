// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Protokoll des Servers (24.12.2026): wer hat sich angemeldet, wen eingeladen, was freigegeben, was einem Agenten
// erlaubt. docs/server.md „Protokoll“.
//
// - Eigene Tabelle in der Server-Datenbank, nie Teil des Arbeitsbereichs: Einträge gehen an kein Gerät und über
//   keinen Sync. Lesen und Exportieren dürfen nur Besitzer und Admins (`manage`).
// - Nur anhängen: es gibt keine Route zum Ändern oder Löschen einzelner Einträge, und die Datenbank lehnt beides per
//   Trigger ab. Einzige Ausnahme: die Frist, die der Besitzer setzen kann (audit-retention.ts), standardmäßig keine.
//   Wer an die Datei selbst kommt, kann sie trotzdem ändern; das Protokoll schützt nicht vor der Server-Konsole.
// - Nie Geheimnisse und nie Inhalte: Seiten und Läufe stehen nur mit ihrer Kennung da (auch kein Seitentitel),
//   Freigaben von Agenten nur mit dem Namen des Werkzeugs, nie mit dessen Argumenten. `clean` ist das letzte Netz.
// - Änderung und Eintrag gehören zusammen (`atomic`): liegt beides in dieser Datenbank, gilt beides oder keines. Zwei
//   Ausnahmen: An- und Abmelden hält das Protokoll nie auf, und was in anderen Dateien liegt (Verbindungen, Mail), steht
//   erst nach dem Erfolg da. Fehlt dort ein Eintrag, meldet das Log des Servers es sofort, und der nächste Eintrag, der
//   gelingt, nennt die Lücke (`log_entries_missed`).
import { createHash } from "node:crypto";
import { noticeTool } from "./security-notifications.js";
import { AsyncLocalStorage } from "node:async_hooks";
import type { SqlDatabase, SqlValue } from "@based/sync";
import { getRecord, isToolRequest, RUN_TYPE, type AgentRunnerOptions, type RunData } from "@based/brain";
import type { WorkspaceStore } from "@based/core";
import type { Logger } from "./log.js";
import { error, type Caller, type RouteResult, type Router } from "./router.js";

/** Was protokolliert wird, nach Bereich. Namen sind Teil des Exports: nur ergänzen, nie umbenennen. */
export const AUDIT_ACTIONS = {
  sign_in: ["sign_in", "sign_in_failed", "access_locked", "sign_out", "account_created", "account_recovered", "account_reset", "account_deleted", "password_changed", "recovery_codes_created", "server_token_access_changed", "two_factor_enabled", "two_factor_disabled", "two_factor_policy_changed", "two_factor_sign_out", "company_sign_in_changed", "company_sign_in_removed", "company_sign_in_connected", "company_sign_in_disconnected"],
  members: ["member_invited", "member_code_withdrawn", "member_joined", "member_role_changed", "member_reset_code_created", "member_password_reset", "member_removed", "member_deleted_account", "member_two_factor_removed"],
  devices: ["device_added", "device_paired", "device_revoked", "app_added", "app_commands_changed", "app_revoked", "connection_added", "connection_changed", "connection_removed"],
  sharing: ["share_link_created", "share_link_changed", "share_link_revoked", "share_invite_accepted", "share_access_set", "share_access_removed", "booking_link_created", "booking_link_removed", "form_link_created", "form_link_removed"],
  agents: ["agent_request_allowed", "agent_request_denied", "agent_request_closed", "agent_policy_blocked", "agent_rules_changed", "run_redaction_changed"],
  log: ["log_exported", "log_export_stopped", "log_retention_changed", "log_entries_removed", "log_entries_missed", "content_exported", "mail_exported", "backup_restored"],
} as const;
export type AuditCategory = keyof typeof AUDIT_ACTIONS;
export type AuditAction = (typeof AUDIT_ACTIONS)[AuditCategory][number];

/**
 * Wer gehandelt hat. `account` = Kennung des Mitglieds-Kontos, wenn es eines ist (auch bei dessen Geräten). `sources`:
 * wessen Text ein Lauf verarbeitet, der gerade schreibt. `asked`: in wessen Auftrag er es tut, leer für den Besitzer
 * (run-access.ts). Beides steht nie im Protokoll.
 */
export interface AuditActor { kind: "owner" | "admin" | "member" | "guest" | "link" | "device" | "app" | "token" | "server" | "unknown"; id?: string | undefined; label: string; account?: string | undefined; sources?: readonly string[]; asked?: readonly string[] }
export interface AuditTarget { kind: "account" | "device" | "app" | "page" | "link" | "person" | "run" | "connection" | "backup"; id?: string | undefined; label?: string | undefined }
export type AuditDetail = Record<string, string | number | boolean | undefined>;
export interface AuditEntry { seq: number; at: number; action: string; actor: { kind: string; id?: string; label: string }; target?: { kind: string; id?: string; label?: string }; detail?: Record<string, string | number | boolean> }

type RouteNote = readonly [action: AuditAction, kind?: string | undefined, target?: "connection" | "backup"];
/**
 * Routen, deren Erfolg genau ein Eintrag ist; geschrieben an einer Stelle (`noteRoute`), nicht in jeder Datei. `kind`
 * sagt, was verbunden wurde. Als Ziel steht nur die Kennung aus der Adresse da, nie etwas aus Anfrage oder Antwort.
 */
export const AUDITED_ROUTES: Readonly<Record<string, RouteNote>> = {
  "POST /backups/:name/restore": ["backup_restored", undefined, "backup"],
  "POST /mail/v1/archive/export": ["mail_exported"],
  "PUT /connections/v1/mcp/:id": ["connection_added", "service", "connection"],
  "PUT /connections/v1/own/:id": ["connection_added", "service", "connection"],
  "PUT /connections/v1/own/:id/bridge": ["connection_added", "service", "connection"],
  "PUT /connections/v1/mcp/:id/access": ["connection_changed", "service", "connection"],
  "DELETE /connections/v1/mcp/:id": ["connection_removed", "service", "connection"],
  "PUT /connections/v1/models/:kind": ["connection_added", "model", "connection"],
  "DELETE /connections/v1/models/:kind": ["connection_removed", "model", "connection"],
  "PUT /connections/v1/calendars/:id": ["connection_added", "calendar", "connection"],
  "DELETE /connections/v1/calendars/:id": ["connection_removed", "calendar", "connection"],
  "POST /secrets/v1": ["connection_added", "secret"],
  "PUT /secrets/v1/:id": ["connection_changed", "secret", "connection"],
  "PUT /secrets/v1/:id/free": ["connection_changed", "secret", "connection"],
  "DELETE /secrets/v1/:id": ["connection_removed", "secret", "connection"],
  "POST /secrets/v1/vaults": ["connection_added", "vault"],
  "PUT /secrets/v1/vaults/:id": ["connection_changed", "vault", "connection"],
  "DELETE /secrets/v1/vaults/:id": ["connection_removed", "vault", "connection"],
  "POST /calendar/v1/accounts": ["connection_added", "calendar"],
  "DELETE /calendar/v1/accounts/:id": ["connection_removed", "calendar", "connection"],
  "POST /accounts/v1": ["connection_added", "mail"],
  "DELETE /accounts/v1/:key": ["connection_removed", "mail"],
  "POST /mail/v1/accounts": ["connection_added", "mail"],
  "POST /mail/v1/gmail/finish": ["connection_added", "mail"],
  "PATCH /mail/v1/accounts/:id": ["connection_changed", "mail", "connection"],
  "DELETE /mail/v1/accounts/:id": ["connection_removed", "mail", "connection"],
  "PUT /github/v1/connection": ["connection_changed", "github"],
  "DELETE /github/v1/connection": ["connection_removed", "github"],
};

export const SERVER_ACTOR: AuditActor = { kind: "server", label: "Server" };
export const AUDIT_PAGE = 50;
export const AUDIT_PAGE_MAX = 200;
/** Falsche Passwörter stehen je Adresse höchstens einmal je Minute im Protokoll, sonst füllt ein Rater die Datenbank. */
export const AUDIT_FAILURE_MS = 60_000;

/** Wiederherstellungs-Code (account.ts `newRecoveryCode`), auch mit Leerzeichen getrennt. Allein stehend: in einer UUID gibt es solche Gruppen auch. */
const RECOVERY_CODE = /(?<![\w-])[a-hjkmnp-z2-9]{4}(?:-[a-hjkmnp-z2-9]{4}-|\s[a-hjkmnp-z2-9]{4}\s)[a-hjkmnp-z2-9]{4}(?![\w-])/gi;
/** Ohne Trennzeichen nur mit einer Ziffer darin, sonst träfe es gewöhnliche Wörter. */
const JOINED_CODE = /(?<![\w-])(?=[a-z]*[2-9])(?=[2-9]*[a-z])[a-hjkmnp-z2-9]{12}(?![\w-])/gi;

/** Eine Zeile, ohne Steuerzeichen, höchstens 120 Zeichen; was wie ein Token oder Code von Based aussieht, fällt heraus. */
function clean(value: string): string {
  return value.replace(/bd[a-z]_[\w-]{8,}/g, "[hidden]").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, 120);
}

/** Was Menschen eintippen (Namen von Geräten und Personen): dort kann auch ein Wiederherstellungs-Code stehen. */
const cleanName = (value: string) => clean(value.replace(RECOVERY_CODE, "[hidden]").replace(JOINED_CODE, "[hidden]"));
/** Einzelheiten, die von Menschen stammen; alles andere (Kennungen, Rollen, Zahlen) bleibt, wie es ist. */
const TYPED = new Set(["person", "tool"]);

/** `audit.atomic`, wo das Protokoll fehlen darf (Tests, einzelne Module). */
export const atomically = <T>(audit: AuditLog | undefined, work: () => T): T => (audit ? audit.atomic(work) : work());

type Scope = { actor: () => AuditActor; open: boolean };

function requestKey(run: string, tool: string, id: string) {
  return createHash("sha256").update(JSON.stringify([run, tool, id])).digest("hex");
}

export class AuditLog {
  private readonly scope = new AsyncLocalStorage<Scope>();
  private readonly failures = new Map<string, number>();
  private inside = false;
  private later: (() => void)[] = [];
  /** Einträge, die sich nicht schreiben ließen, obwohl die Änderung gilt. */
  private missed: { count: number; since: number } | undefined;
  /** Nach einer zurückgenommenen Änderung: was im Speicher davon steht, neu aus der Datenbank lesen. */
  readonly undone = new Set<() => void>();

  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now, private readonly log?: Logger) {
    db.exec("CREATE TABLE IF NOT EXISTS audit_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, action TEXT NOT NULL, actor_kind TEXT NOT NULL, actor_id TEXT, actor_label TEXT NOT NULL, actor_account TEXT, target_kind TEXT, target_id TEXT, target_label TEXT, detail TEXT)");
    // Nach Bereich blättern, ohne das ganze Protokoll zu lesen (die Nummer steht in jedem Index mit).
    db.exec("CREATE INDEX IF NOT EXISTS audit_log_action ON audit_log(action)");
    db.exec("CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END");
    db.exec("CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END");
  }

  /** Alles, was `run` einträgt, geschah im Namen dieses Aufrufers. Was nach der Antwort weiterläuft, gehört dem Server. */
  async within<T>(actor: () => AuditActor, run: () => Promise<T> | T): Promise<T> {
    const scope: Scope = { actor, open: true };
    try { return await this.scope.run(scope, run); } finally { scope.open = false; }
  }

  /** Wie `within`, für Arbeit ohne `await`. */
  during<T>(actor: () => AuditActor, run: () => T): T {
    const scope: Scope = { actor, open: true };
    try { return this.scope.run(scope, run); } finally { scope.open = false; }
  }

  /** Wer gerade anfragt. Vor einem Schritt holen, der das Gerät des Aufrufers entfernt. */
  actor(): AuditActor {
    const s = this.scope.getStore();
    return s?.open ? s.actor() : SERVER_ACTOR;
  }

  /**
   * Änderung und Eintrag zusammen: `work` ändert diese Datenbank und ruft `add`; scheitert eines davon, gilt keines und
   * der Fehler geht weiter. `work` darf nicht warten (kein `await`) und keine eigene Transaktion öffnen (`afterCommit`).
   */
  atomic<T>(work: () => T): T {
    if (this.inside) return work();
    this.db.exec("SAVEPOINT audited_change");
    this.inside = true;
    let result: T;
    try {
      result = work();
      this.db.exec("RELEASE audited_change");
    } catch (e) {
      // Bei voller Platte kann SQLite schon selbst alles zurückgenommen haben; dann gibt es den Punkt nicht mehr.
      try { this.db.exec("ROLLBACK TO audited_change"); this.db.exec("RELEASE audited_change"); } catch { /* schon zurück */ }
      this.inside = false;
      this.later = [];
      for (const undo of this.undone) undo();
      throw e;
    }
    this.inside = false;
    for (const next of this.later.splice(0)) next();
    this.noteMissed();
    return result;
  }

  /** Was eine eigene Transaktion braucht: nach der laufenden Änderung, sonst sofort. */
  afterCommit(next: () => void) {
    if (this.inside) this.later.push(next); else next();
  }

  /** Eine Lücke gehört ins Protokoll, sobald es sich wieder schreiben lässt. */
  private noteMissed() {
    const gap = this.missed;
    if (!gap || this.inside) return;
    this.missed = undefined;
    if (this.add("log_entries_missed", { actor: SERVER_ACTOR, detail: { count: gap.count, since: new Date(gap.since).toISOString() } }) === undefined) this.missed = gap;
  }

  /** Nummer des Eintrags; `undefined`, wenn er sich nicht schreiben ließ (in `atomic` wirft es stattdessen). */
  add(action: AuditAction, o: { actor?: AuditActor | undefined; target?: AuditTarget | undefined; detail?: AuditDetail | undefined } = {}): number | undefined {
    let seq: number;
    try {
      const actor = o.actor ?? this.actor(), t = o.target;
      // Bei einer veröffentlichten Seite ist die Kennung des Links ihre Adresse.
      const given = o.detail?.kind === "publish" ? { ...o.detail, link: undefined } : o.detail ?? {};
      const detail = Object.entries(given).filter((e): e is [string, string | number | boolean] => e[1] !== undefined).map(([k, v]) => [k, typeof v === "string" ? (TYPED.has(k) ? cleanName(v) : clean(v)) : v] as const);
      this.db.run("INSERT INTO audit_log(at, action, actor_kind, actor_id, actor_label, actor_account, target_kind, target_id, target_label, detail) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        this.now(), action, actor.kind, actor.id ?? null, cleanName(actor.label), actor.account ?? null,
        t?.kind ?? null, t?.id === undefined ? null : clean(t.id), t?.label === undefined ? null : cleanName(t.label),
        detail.length ? JSON.stringify(Object.fromEntries(detail)) : null,
      ]);
      seq = Number(this.db.all("SELECT last_insert_rowid() AS n")[0]!.n);
    } catch (e) {
      this.log?.error("audit log entry not written", { action, undone: this.inside, error: e instanceof Error ? e.name : "unknown" });
      if (this.inside) throw e;
      if (action !== "log_entries_missed") this.missed = { count: (this.missed?.count ?? 0) + 1, since: this.missed?.since ?? this.now() };
      return undefined;
    }
    this.noteMissed();
    return seq;
  }

  /** Nach jeder beantworteten Anfrage: steht die Route in `AUDITED_ROUTES` und ist sie gelungen, gibt es einen Eintrag. */
  noteRoute(at: { method: string; path: string; params: Record<string, string> }, status: number | undefined, actor: AuditActor) {
    const note = Object.hasOwn(AUDITED_ROUTES, `${at.method} ${at.path}`) ? AUDITED_ROUTES[`${at.method} ${at.path}`] : undefined;
    if (!note || status === undefined || status < 200 || status > 299) return;
    const [action, kind, target] = note, id = Object.values(at.params)[0];
    this.add(action, { actor, ...(target && id !== undefined ? { target: { kind: target, id } } : {}), ...(kind ? { detail: { kind } } : {}) });
  }

  /**
   * Falsches Passwort. `login` nur, wenn es das Konto gibt: in das Feld der Adresse tippt mancher sein Passwort, und
   * eine unbekannte Eingabe hat deshalb im Protokoll nichts verloren.
   */
  failedSignIn(login: string | undefined, step?: "second_factor" | "company", accountID?: string) {
    const t = this.now(), key = `${step ?? ""}\n${login ?? ""}`;
    const last = this.failures.get(key);
    // Geht die Uhr zurück, gilt die Pause nicht mehr. Und sie beginnt erst mit einem Eintrag, der wirklich dasteht.
    if (last !== undefined && t >= last && t - last < AUDIT_FAILURE_MS) return;
    const seq = this.add("sign_in_failed", { actor: { kind: "unknown", label: "Someone" }, ...(login ? { target: { kind: "account", label: login, ...(accountID ? { id: accountID } : {}) } } : {}), ...(step ? { detail: { step } } : {}) });
    if (seq !== undefined) this.failures.set(key, t);
  }

  private entry(r: Record<string, SqlValue>): AuditEntry {
    const text = (v: SqlValue | undefined) => (v == null ? undefined : String(v));
    let detail: AuditEntry["detail"];
    try { detail = r.detail == null ? undefined : JSON.parse(String(r.detail)) as AuditEntry["detail"]; } catch { /* ohne Einzelheiten */ }
    const actorID = text(r.actor_id), kind = text(r.target_kind), id = text(r.target_id), label = text(r.target_label);
    return {
      seq: Number(r.seq), at: Number(r.at), action: String(r.action),
      actor: { kind: String(r.actor_kind), ...(actorID ? { id: actorID } : {}), label: String(r.actor_label) },
      ...(kind ? { target: { kind, ...(id ? { id } : {}), ...(label ? { label } : {}) } } : {}),
      ...(detail ? { detail } : {}),
    };
  }

  private where(category: AuditCategory | undefined): { sql: string; params: string[] } {
    const actions: readonly string[] = category ? AUDIT_ACTIONS[category] : [];
    return actions.length ? { sql: `action IN (${actions.map(() => "?").join(", ")})`, params: [...actions] } : { sql: "1", params: [] };
  }

  /** Neueste zuerst; `before` = Nummer des ältesten schon gezeigten Eintrags. */
  list(o: { before?: number | undefined; limit?: number | undefined; category?: AuditCategory | undefined } = {}): { entries: AuditEntry[]; more: boolean } {
    const limit = Math.min(AUDIT_PAGE_MAX, Math.max(1, o.limit ?? AUDIT_PAGE)), before = o.before ?? Number.MAX_SAFE_INTEGER;
    // Je Art die neuesten aus dem Index, dann zusammenlegen: mit `action IN (…)` liest SQLite das Protokoll rückwärts,
    // bei einem seltenen Bereich bis zum Anfang.
    const rows = o.category
      ? AUDIT_ACTIONS[o.category].flatMap((a) => this.db.all("SELECT * FROM audit_log INDEXED BY audit_log_action WHERE action = ? AND seq < ? ORDER BY seq DESC LIMIT ?", [a, before, limit + 1])).sort((a, b) => Number(b.seq) - Number(a.seq)).slice(0, limit + 1)
      : this.db.all("SELECT * FROM audit_log WHERE seq < ? ORDER BY seq DESC LIMIT ?", [before, limit + 1]);
    return { entries: rows.slice(0, limit).map((r) => this.entry(r)), more: rows.length > limit };
  }

  /** Alle Einträge, älteste zuerst (Export). */
  all(category?: AuditCategory): AuditEntry[] {
    const w = this.where(category);
    return this.db.all(`SELECT * FROM audit_log WHERE ${w.sql} ORDER BY seq`, w.params).map((r) => this.entry(r));
  }

  /** Wie `all`, in Stücken; dazwischen kommen andere Anfragen dran. Endet beim jüngsten Eintrag von jetzt. */
  async *pages(category?: AuditCategory, size = 1_000): AsyncGenerator<AuditEntry[]> {
    const w = this.where(category), last = Number(this.db.all("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log")[0]!.n);
    // `+action`: der Reihe nach lesen statt über den Index; ein Bereich ist meist ein großer Teil des Protokolls.
    for (let from = 0; from < last; from += size) {
      const rows = this.db.all(`SELECT * FROM audit_log WHERE seq > ? AND seq <= ? AND ${w.sql.replace("action", "+action")} ORDER BY seq`, [from, Math.min(last, from + size), ...w.params]);
      if (rows.length) yield rows.map((r) => this.entry(r));
      await new Promise((next) => setImmediate(next));
    }
  }

  guardAgentEngine(engine: AgentRunnerOptions["engine"]): AgentRunnerOptions["engine"] {
    return request => {
      const run = request.runID;
      if (!run) return engine(request);
      return engine({ ...request, policy: { ...request.policy, onPolicyBlock: (id, name) => {
        const tool = noticeTool(name);
        if (!id || !tool) return;
        this.add("agent_policy_blocked", { actor: SERVER_ACTOR, target: { kind: "run", id: run },
          detail: { tool, request: requestKey(run, tool, id) } });
      } } });
    };
  }

  /** Wer diese Rückfrage eines Agenten erlaubt hat (für Freigaben, die daraus entstehen). */
  approver(runID: string): AuditActor | undefined {
    const r = this.db.all("SELECT * FROM audit_log WHERE action = 'agent_request_allowed' AND target_id = ? ORDER BY seq DESC LIMIT 1", [runID])[0];
    if (!r) return undefined;
    return { ...this.entry(r).actor as AuditActor, account: r.actor_account == null ? undefined : String(r.actor_account) };
  }

  /**
   * Antworten auf Rückfragen von Agenten. Sie kommen als Änderung am Lauf (Sync-Push einer App oder `resolve_inbox`);
   * gemerkt wird, worauf ein Lauf wartet, und der erste Stand danach entscheidet. Rückgabe: Beobachten beenden.
   */
  watchApprovals(store: WorkspaceStore): () => void {
    const waiting = new Map<string, { name: string; memories: boolean; request: string }>();
    const look = (id: string) => {
      const run = getRecord<RunData>(store, RUN_TYPE, id)?.data;
      if (run?.status === "needsYou" && run.approval) {
        // Läufe liegen immer direkt im Arbeitsbereich. Was ein Mitglied unter eine geteilte Seite schiebt, ist keiner,
        // und sein „Werkzeugname“ wäre freier Text im Protokoll.
        if (store.blocks.get(id)?.parent !== "w") return;
        waiting.set(id, { request: requestKey(id, run.approval.name, run.approval.scope?.id ?? run.approval.callID), name: /^[\w.:/-]{1,100}$/.test(run.approval.name) ? run.approval.name : "other", memories: run.approval.name === "remember" && !isToolRequest(run) });
        return;
      }
      const asked = waiting.get(id);
      if (!asked) return;
      waiting.delete(id);
      const answer = run ? decision(run, asked) : "closed";
      this.add(answer === "allowed" ? "agent_request_allowed" : answer === "denied" ? "agent_request_denied" : "agent_request_closed",
        { target: { kind: "run", id }, detail: { tool: asked.name, ...(answer === "denied" ? { request: asked.request } : {}) } });
    };
    for (const id of store.blocks.keys()) look(id);
    return store.observe((change) => {
      for (const key of change.keys) if (key.startsWith("block:")) look(key.slice(6));
    });
  }
}

/** Was aus der Rückfrage wurde. `closed`: der Lauf ging ohne erkennbare Antwort weiter (abgebrochen, abgelaufen). */
function decision(run: RunData, asked: { memories: boolean }): "allowed" | "denied" | "closed" {
  if (run.resume?.ok || run.grantedCall) return "allowed";
  if (run.declinedApprovalID || /^(Declined:|Stopped: you declined)/.test(run.result ?? "")) return "denied";
  if (run.status === "cancelled") return "closed";
  // Eine Rückfrage, die die App selbst ausführt, steht gleich mit ihrem Ergebnis da.
  if (isToolRequest(run)) return run.status === "done" || run.status === "failed" ? "allowed" : "closed";
  // Abgelehnte Merksätze beenden den Lauf mit seinem Ergebnis; ein laufender Agent arbeitet nach „Deny“ weiter.
  return (asked.memories && run.status === "done") || run.status === "running" ? "denied" : "closed";
}

// MARK: Export

export const AUDIT_COLUMNS = ["number", "time", "action", "actor_type", "actor", "actor_id", "target_type", "target", "target_id", "details"] as const;

/**
 * Eine Zelle, die keine Formel werden kann: Excel, Numbers und Google Sheets rechnen, was mit = + - @ (auch in voller
 * Breite) oder einem Tabulator beginnt. Namen kommen von außen; solche Zellen beginnen deshalb mit einem Apostroph.
 */
export function csvCell(value: string | number | undefined): string {
  let s = value === undefined ? "" : String(value);
  // Auch hinter einem Trennzeichen im Text: wer die Datei mit anderem Trenner öffnet, bekommt dort eine neue Zelle.
  if (typeof value === "string") s = s.replace(/(?<!^)([;,|\t]\s*)(?=[=+\-@＝＋－＠])/gu, "$1'");
  if (typeof value === "string" && /^\s*[=+\-@\t\r\n＝＋－＠]/u.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Kopfzeile mit BOM: ohne sie liest Excel Umlaute falsch. */
const CSV_HEAD = "\uFEFF" + AUDIT_COLUMNS.map(csvCell).join(",") + "\r\n";
function csvRows(entries: readonly AuditEntry[]): string {
  const rows = entries.map((e) => [e.seq, new Date(e.at).toISOString(), e.action, e.actor.kind, e.actor.label, e.actor.id, e.target?.kind, e.target?.label, e.target?.id,
    Object.entries(e.detail ?? {}).map(([k, v]) => `${k}=${v}`).join("; ")]);
  return rows.map((r) => r.map(csvCell).join(",") + "\r\n").join("");
}

export const auditCSV = (entries: readonly AuditEntry[]): string => CSV_HEAD + csvRows(entries);

/**
 * Die Datei des Exports in Stücken: zusammen dasselbe wie `auditCSV` bzw. `JSON.stringify({ exportedAt, entries }, null, 2)`.
 * Nie steht mehr als ein Stück im Speicher.
 */
export async function* auditFile(format: "csv" | "json", pages: AsyncIterable<AuditEntry[]>, exportedAt: string): AsyncGenerator<Buffer> {
  if (format === "csv") {
    yield Buffer.from(CSV_HEAD);
    for await (const page of pages) yield Buffer.from(csvRows(page));
    return;
  }
  yield Buffer.from(`{\n  "exportedAt": ${JSON.stringify(exportedAt)},\n  "entries": [`);
  let any = false;
  for await (const page of pages) {
    // Eine Seite als Liste, zwei Stufen eingerückt: ohne ihre Klammern steht sie so in der ganzen Datei.
    const list = JSON.stringify({ x: page.map((e) => ({ ...e, at: new Date(e.at).toISOString() })) }, null, 2);
    yield Buffer.from((any ? "," : "") + list.slice(list.indexOf("[") + 1, list.lastIndexOf("\n  ]")));
    any = true;
  }
  yield Buffer.from((any ? "\n  ]" : "]") + "\n}\n");
}

const isCategory = (value: string): value is AuditCategory => Object.hasOwn(AUDIT_ACTIONS, value);

export function registerAudit(router: Router, audit: AuditLog, manage: (caller: Caller<unknown> | undefined) => boolean, now: () => number = Date.now) {
  const refused = () => error("Only the owner or an admin can see the activity log", 403);
  const category = (url: URL): { ok: true; value: AuditCategory | undefined } | { ok: false } => {
    const raw = url.searchParams.get("category") ?? "";
    return raw === "" ? { ok: true, value: undefined } : isCategory(raw) ? { ok: true, value: raw } : { ok: false };
  };

  router.add("GET", "/audit/v1", ({ caller, url }): RouteResult => {
    if (!manage(caller)) return refused();
    const c = category(url), before = url.searchParams.get("before"), limit = url.searchParams.get("limit");
    if (!c.ok || [before, limit].some((n) => n !== null && !/^\d{1,15}$/.test(n))) return error("expected category, before and limit", 400);
    return { status: 200, json: audit.list({ category: c.value, ...(before !== null ? { before: Number(before) } : {}), ...(limit !== null ? { limit: Number(limit) } : {}) }), headers: { "Cache-Control": "no-store" } };
  });

  router.add("GET", "/audit/v1/export", async ({ req, caller, url, res, signal }): Promise<RouteResult> => {
    if (!manage(caller)) return refused();
    const format = url.searchParams.get("format") ?? "csv", c = category(url);
    if (!c.ok || (format !== "csv" && format !== "json")) return error("format must be csv or json", 400);
    // Der Export steht selbst im Protokoll, vor dem Lesen: auch in der Datei, die gerade entsteht.
    const who = audit.actor(), entry = audit.add("log_exported", { detail: { format, category: c.value } });
    // Der Eintrag oben sagt, dass jemand exportiert hat. Kam die Datei nicht ganz an, steht das eigens da.
    const stopped = (reason: "cancelled" | "access_ended" | "error") => audit.add("log_export_stopped", { actor: who, detail: { format, reason, export: entry } });
    const at = new Date(now());
    res.writeHead(200, {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="based-activity-${at.toISOString().slice(0, 10)}.${format}"`,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    });
    try {
      for await (const part of auditFile(format, audit.pages(c.value), at.toISOString())) {
        // Zwischen den Stücken kommen andere Anfragen dran: ein Widerruf zählt auch für den Rest dieser Datei.
        const reason = signal.aborted ? "cancelled" : !manage(router.callerOf(req)) ? "access_ended" : undefined;
        if (reason) { stopped(reason); res.destroy(); return undefined; }
        if (!res.write(part)) await new Promise<void>((next) => { const go = () => { res.off("drain", go); res.off("close", go); next(); }; res.on("drain", go); res.on("close", go); });
      }
      if (signal.aborted) stopped("cancelled");
      res.end();
    } catch (e) {
      // Der Kopf ist schon weg. Abbrechen, damit niemand eine halbe Datei für eine ganze hält.
      router.config.log.error("activity log export failed", { error: e instanceof Error ? e.name : "unknown" });
      stopped("error");
      res.destroy();
    }
    return undefined;
  });
}
