// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Regeln für alle Agenten (brain agents/companyPolicy.ts) am Server. Die Wahrheit steht in einer eigenen Tabelle, die
// kein Werkzeug und kein Sync-Push erreicht; geändert wird sie nur über `POST /agents/v1/policy` mit dem Passwort des
// Besitzers. Ein Record im Workspace trägt sie in die Apps. Weicht er ab (gelöscht, Backup zurückgespielt), schreibt
// der Server ihn neu.
import {
  addCompanyPolicySource, checkCompanyPolicy, COMPANY_POLICY_ID, COMPANY_POLICY_TYPE, companyPolicyOf, companyPolicyRecord, limitsAnything, parseCompanyRules, putRecord, readCompanyPolicy, removeRecord,
  type CompanyPolicy, type CompanyPolicyData,
} from "@based/brain";
import { canonicalEqual, keyOf, type RecordKeyString, type WireRecord, type WorkspaceStore } from "@based/core";
import type { SqlDatabase } from "@based/sync";
import type { OwnerAccount } from "./account.js";
import { canManage } from "./account.js";
import type { AuditLog } from "./audit.js";
import { error, type Caller, type RouteResult, type Router } from "./router.js";

export const POLICY_KEY: RecordKeyString = keyOf("block", COMPANY_POLICY_ID);

export class AgentPolicy {
  /** Wird nach jeder Änderung gerufen (z. B. offene Sitzungen von Claude Code und Codex beenden). */
  readonly onChange = new Set<() => void>();
  private row: CompanyPolicyData | undefined;
  private readonly stop: (() => void)[] = [];
  private closed = false;

  constructor(private readonly db: SqlDatabase, private readonly store: WorkspaceStore, private readonly nowMillis: () => number = Date.now) {
    try { db.exec("CREATE TABLE IF NOT EXISTS agent_policy (id INTEGER PRIMARY KEY CHECK (id = 1), policy TEXT NOT NULL, updated REAL NOT NULL)"); } catch { /* schreibgeschützte Datei: es gilt der Record */ }
    this.row = this.read();
    if (!this.row) this.adopt(companyPolicyRecord(store));
    this.stop.push(
      addCompanyPolicySource(() => this.current(), store),
      store.observe((c) => { if ([...c.keys].includes(POLICY_KEY)) queueMicrotask(() => this.settle()); }),
    );
    this.settle();
  }

  close() {
    this.closed = true;
    for (const s of this.stop.splice(0)) s();
  }

  /** Was hier gilt; `undefined`: es wurde nie etwas gesetzt. */
  current(): CompanyPolicyData | undefined { return this.row ?? companyPolicyRecord(this.store); }

  set(policy: CompanyPolicy): CompanyPolicyData {
    // Immer neuer als die alte Fassung, auch wenn die Uhr zurückgestellt wurde.
    return this.save({ ...policy, updatedAt: Math.max(this.nowMillis(), (this.row?.updatedAt ?? 0) + 1) });
  }

  /**
   * Filtert einen Sync-Push: Geräte können die Regeln weder ändern noch löschen. Gibt die Schlüssel zurück, deren
   * Server-Fassung das Gerät übernehmen soll. `trusted`: ein anderer eigener Server (peer-sync.ts), dessen neuere
   * Fassung gilt. `owner`: der Push kommt vom Besitzer selbst. Nur dann übernimmt ein neu aufgesetzter Server die
   * Regeln, die das Gerät noch hat; jedes andere Gerät könnte sonst vor dem Besitzer eigene setzen.
   */
  guard(p: { records: WireRecord[]; deletions: RecordKeyString[] }, trusted: boolean, owner = false): RecordKeyString[] {
    const mine = (r: WireRecord) => r.kind === "block" && r.data.id === COMPANY_POLICY_ID;
    const sent = p.records.find(mine);
    if (!sent && !p.deletions.includes(POLICY_KEY)) return [];
    if (sent?.kind === "block" && (trusted || (owner && !this.row))) this.adopt(companyPolicyOf(sent.data));
    p.records = p.records.filter((r) => !mine(r));
    p.deletions = p.deletions.filter((k) => k !== POLICY_KEY);
    this.settle();
    return [POLICY_KEY];
  }

  /**
   * „Keine Regeln“ heißt nur: Tabelle da, Zeile fehlt (oder eine alte, schreibgeschützte Datei ohne Tabelle). Lässt
   * sich die Zeile nicht lesen, startet der Server nicht, statt die Regeln still zu vergessen.
   */
  private read(): CompanyPolicyData | undefined {
    if (!this.db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_policy'").length) return undefined;
    const r = this.db.all("SELECT policy, updated FROM agent_policy WHERE id = 1")[0];
    if (!r) return undefined;
    let policy: unknown;
    try { policy = JSON.parse(String(r.policy)); } catch { policy = undefined; }
    if (!policy || typeof policy !== "object" || Array.isArray(policy)) throw new Error("The rules for all agents in this server's database can't be read. Restore a backup, or delete the row in agent_policy to start without rules.");
    return { ...(policy as CompanyPolicy), updatedAt: Number(r.updated) };
  }

  private save(data: CompanyPolicyData): CompanyPolicyData {
    const { updatedAt, ...policy } = data;
    this.db.run("INSERT OR REPLACE INTO agent_policy(id, policy, updated) VALUES(1, ?, ?)", [JSON.stringify(policy), updatedAt]);
    this.row = data;
    this.settle();
    for (const fn of this.onChange) fn();
    return data;
  }

  private adopt(data: CompanyPolicyData | undefined) {
    if (!data || typeof data.updatedAt !== "number" || !(data.updatedAt < Number.MAX_SAFE_INTEGER) || data.updatedAt <= (this.row?.updatedAt ?? -1)) return;
    // Der Zeitpunkt bleibt, wie er ist, auch bei einer vorgehenden Uhr: gekürzt wäre dieselbe Fassung beim nächsten
    // Abgleich wieder „neuer“ und verdrängte, was der Besitzer hier inzwischen gesetzt hat. `set` zählt darüber hinaus.
    // Auch eine Fassung, die dieser Server nicht ganz lesen kann, gilt: `readCompanyPolicy` macht sie strenger.
    try { this.save({ ...data }); } catch { /* schreibgeschützt */ }
  }

  /** Record und Tabelle abgleichen. */
  private settle() {
    if (!this.row || this.closed || this.store.isReadOnly) return;
    const row = this.row;
    const shown = companyPolicyRecord(this.store);
    if (shown && canonicalEqual(shown, row)) return;
    this.store.transact("Agent rules", (tx) => {
      if (this.store.blocks.has(COMPANY_POLICY_ID)) removeRecord(tx, COMPANY_POLICY_ID);
      putRecord(this.store, tx, COMPANY_POLICY_TYPE, COMPANY_POLICY_ID, "Rules for all agents", row);
    }, { undoable: false });
  }
}

const noStore = (value: unknown): RouteResult => ({ status: 200, json: value, headers: { "Cache-Control": "no-store" } });

export function registerAgentPolicy(router: Router, policy: AgentPolicy, account: OwnerAccount, withPassword: (req: Parameters<Parameters<Router["add"]>[2]>[0]["req"], caller: Caller<unknown> | undefined, v: Record<string, unknown>, path: string) => Promise<RouteResult>, audit?: AuditLog) {
  // Nur der Besitzer: das Haupt-Token oder ein Gerät, das mit seinem Konto angemeldet ist. Ein Admin sieht die Regeln.
  const owner = canManage(account);
  const view = (caller: Caller<unknown> | undefined) => {
    const now = policy.current();
    const updatedAt = now?.updatedAt, rules = readCompanyPolicy(now) ?? { v: 1 as const };
    return noStore({ policy: rules, active: limitsAnything(rules), ...(updatedAt === undefined ? {} : { updatedAt }), canChange: owner(caller), hasAccount: account.state().configured });
  };
  router.add("GET", "/agents/v1/policy", ({ caller }) => view(caller));
  router.add("POST", "/agents/v1/policy", async ({ req, caller, body }) => {
    if (!owner(caller)) return error("Only the owner of this server can change the rules for all agents", 403);
    let v: Record<string, unknown>;
    try { v = (JSON.parse(body.toString("utf8")) as Record<string, unknown> | null) ?? {}; } catch { return error("invalid request", 400); }
    const checked = checkCompanyPolicy(v.policy);
    if (!checked.ok) return error(checked.error, 400);
    // Mit Passwort: ein Agent mit Befehlszeile auf dem Server kann an das Haupt-Token kommen, an das Passwort nicht.
    // Ist der zweite Faktor des Besitzers an, verlangt `withPassword` auch den Code.
    const refused = await withPassword(req, caller, v, "/agents/v1/policy");
    if (refused) return refused;
    // Check after authentication so a concurrent owner edit cannot silently undo a restriction.
    if (v.expectedUpdatedAt !== undefined && v.expectedUpdatedAt !== (policy.current()?.updatedAt ?? null)) {
      return error("The rules changed while you were editing. Close and reopen the form to review them.", 409);
    }
    // Older editors submit only tool rules. An explicit execution: {} clears execution limits.
    const previous = policy.current()?.execution;
    if (previous !== undefined && checked.policy.execution === undefined) checked.policy.execution = previous;
    policy.set(checked.policy);
    const groups = Object.values(checked.policy.groups ?? {});
    audit?.add("agent_rules_changed", { detail: { ...(checked.policy.execution && { executionLimits: Object.keys(checked.policy.execution).length }), everyChange: checked.policy.askBeforeChanges === true, blocked: groups.filter((e) => e === "deny").length, asked: groups.filter((e) => e === "ask").length, toolRules: parseCompanyRules(checked.policy.rules ?? "").rules.length } });
    router.config.log.info("rules for all agents changed", { areas: Object.keys(checked.policy.groups ?? {}).length, askBeforeChanges: checked.policy.askBeforeChanges === true });
    return view(caller);
  }, { bodyLimit: 64 * 1024 });
}
