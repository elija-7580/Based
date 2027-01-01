// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import type { AuditEntry, AuditLog } from "./audit.js";

// Nur eine Projektion des Serverprotokolls. Keine neuen Records, keine Änderung an Zugriffsentscheidungen.
// Feste UTC-Viertelstunden ermöglichen dieselbe Kennung auch nach einem Neustart. Höchstens 24 Stunden
// und 2.000 Zeilen je Bereich auswerten. Abgeschnittene Historie ausdrücklich kennzeichnen.
const WINDOW = 15 * 60_000;
const HISTORY = 24 * 60 * 60_000;
const LIMIT = 2_000;
const tools = ["remember", "create_page", "update_page", "trash_page", "append_markdown", "replace_page_content", "delete_forever"] as const;
type Tool = typeof tools[number];
export const noticeTool = (name: unknown) => tools.find(tool => tool === name);

interface Context {
  /** Eindeutiger Server- und Workspace-Kontext des übergebenen AuditLogs. */
  scope: string;
  manage: () => boolean;
  /** Nur eine zweifelsfrei bestätigte Konto-ID zum Zeitpunkt des Fehlers, nie eine Adresse oder Schätzung. */
  failedAccount: (entry: AuditEntry) => string | undefined;
  /** Nur belegte Zuordnung innerhalb dieses Bereichs. Ohne Nachweis bleibt der Lauf eigenständig. */
  rootRun: (id: string) => string | undefined;
  canReadRun: (id: string) => boolean;
}

interface Period {
  first: number;
  last: number;
  count: number;
}
export type SecurityNotice = Period & {
  id: string;
  /** Nummer der ersten Auslösung, null bei abgeschnittenem Zeitfenster (kein Nachholen). */
  triggered: number | null;
} & (
  | { source: "sign_in"; rule: "access_locked"; urgency: "urgent"; accuracy: "audit_entries" }
  | { source: "sign_in"; rule: "success_after_failures"; urgency: "urgent"; accuracy: "minimum" }
  | { source: "agents"; rule: "repeated_denial" | "repeated_policy_block"; urgency: "normal"; accuracy: "audit_entries"; tool: Tool; runID?: string }
);

type Result = { status: "ok" | "partial" | "forbidden" | "unavailable"; notices: SecurityNotice[] };

function key(scope: string, window: number, rule: SecurityNotice["rule"], subject: string, tool?: Tool) {
  return createHash("sha256").update(JSON.stringify([scope, window, rule, subject, tool])).digest("hex");
}

/** Jeweils neu lesen, auch beim Öffnen. Keine Sperre aus der Anzahl von Fehlern oder Ablehnungen ableiten. */
export function securityNotices(audit: Pick<AuditLog, "list">, context: Context, now: number): Result {
  try {
    if (!context.manage()) return { status: "forbidden", notices: [] };
    const rows = new Map<number, AuditEntry>();
    let before = Number.MAX_SAFE_INTEGER;
    let partial = false;
    // Das älteste Fenster als Ganzes verwerfen, damit der erste Auslöser nicht nachträglich wandert.
    const since = Math.ceil((now - HISTORY) / WINDOW) * WINDOW;
    let truncatedWindow: number | undefined;
    for (let remaining = LIMIT; remaining > 0;) {
      const page = audit.list({ before, limit: Math.min(remaining, 200) });
      for (const row of page.entries) {
        if (row.at > now || row.at < since) continue;
        if (row.action === "log_entries_missed") partial = true;
        if (["access_locked", "sign_in_failed", "sign_in", "agent_request_denied", "agent_policy_blocked"].includes(row.action)) rows.set(row.seq, row);
      }
      if (!page.more) break;
      const next = page.entries.at(-1)?.seq;
      remaining -= page.entries.length;
      if (next === undefined || next >= before || remaining <= 0) {
        partial = true;
        const oldest = page.entries.at(-1);
        if (oldest) truncatedWindow = Math.floor(oldest.at / WINDOW);
        break;
      }
      before = next;
    }

    const requests = new Set<string>();
    const pending = new Map<string, Period>();
    const notices = new Map<string, SecurityNotice>();
    for (const row of [...rows.values()].sort((a, b) => a.seq - b.seq)) {
      const { at, seq, actor, target } = row;
      const window = Math.floor(at / WINDOW);
      const trigger = window === truncatedWindow ? null : seq;
      if (row.action === "access_locked") {
        const id = key(context.scope, window, "access_locked", "server");
        const previous = notices.get(id);
        notices.set(id, { id, triggered: previous ? previous.triggered : trigger,
          first: previous?.first ?? at, last: at, count: (previous?.count ?? 0) + 1,
          source: "sign_in", rule: "access_locked", urgency: "urgent", accuracy: "audit_entries" });
        continue;
      }
      if (row.action === "agent_request_denied" || row.action === "agent_policy_blocked") {
        if (target?.kind !== "run" || !target.id) continue;
        const tool = noticeTool(row.detail?.tool);
        if (!tool) continue;
        const rule = row.action === "agent_policy_blocked" ? "repeated_policy_block" : "repeated_denial";
        const request = row.detail?.request;
        if (typeof request === "string" && /^[a-f0-9]{64}$/.test(request)) {
          const identity = JSON.stringify([rule, target.id, tool, request]);
          if (requests.has(identity)) continue;
          requests.add(identity);
        } else if (rule === "repeated_policy_block") continue;
        const runID = context.rootRun(target.id) ?? target.id;
        const id = key(context.scope, window, rule, runID, tool);
        const previous = pending.get(id);
        const period = { first: previous?.first ?? at, last: at, count: (previous?.count ?? 0) + 1 };
        pending.set(id, period);
        if (period.count >= 2) {
          notices.set(id, { ...period, id, triggered: notices.get(id)?.triggered ?? trigger,
            source: "agents", rule, urgency: "normal", accuracy: "audit_entries", tool,
            ...(context.canReadRun(runID) ? { runID } : {}) });
        }
        continue;
      }

      // Zwei getrennte Fehlerzeilen vor dem Erfolg. AuditLog drosselt sie, daher nur eine Untergrenze.
      if (row.action === "sign_in_failed") {
        if (target?.kind !== "account" || !target.label) continue;
        const account = context.failedAccount(row);
        if (!account) continue;
        const id = key(context.scope, window, "success_after_failures", account);
        const previous = pending.get(id);
        pending.set(id, { first: previous?.first ?? at, last: at, count: (previous?.count ?? 0) + 1 });
      } else if (actor.id && ["owner", "admin", "member"].includes(actor.kind)) {
        const id = key(context.scope, window, "success_after_failures", actor.id);
        const failures = pending.get(id);
        pending.delete(id);
        if (!failures || failures.count < 2 || failures.last > at) continue;
        const previous = notices.get(id);
        notices.set(id, { id, triggered: previous?.triggered ?? trigger, first: previous?.first ?? failures.first,
          last: at, count: (previous?.count ?? 0) + failures.count,
          source: "sign_in", rule: "success_after_failures", urgency: "urgent", accuracy: "minimum" });
      }
    }
    return { status: partial ? "partial" : "ok", notices: [...notices.values()].sort((a, b) => b.last - a.last) };
  } catch {
    return { status: "unavailable", notices: [] };
  }
}

interface Device {
  enabled: boolean;
  permission: "granted" | "denied" | "default";
  /** Letzte Auditnummer beim Verbinden oder Erteilen der Erlaubnis. Offline gibt es keine Nummer. */
  connectedAfter?: number;
  /** Aktuelle Berechtigung und Übereinstimmung von Server, Konto und Gerät prüfen. */
  authorized: (noticeID: string) => boolean;
  /** Pro Gerät atomar und dauerhaft reservieren, über alle Fenster hinweg. Nur die opake ID speichern. */
  claim: (id: string) => boolean;
}

/** Nur die Entscheidung für eine Systemmeldung. Keine Zustellung, keine Warteschlange. */
export function reserveSecurityNotification(notice: SecurityNotice, device: Device) {
  try {
    if (notice.urgency !== "urgent" || !device.enabled || device.permission !== "granted"
      || device.connectedAfter === undefined || notice.triggered === null || notice.triggered <= device.connectedAfter
      || !device.authorized(notice.id) || !device.claim(notice.id)) return undefined;
    return "New security notice in Based";
  } catch {
    return undefined;
  }
}
