// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Rules for everyone“ unter Settings → Agents (24.12.2026): was der Besitzer eines Servers für alle Agenten festlegt.
// Geändert wird am Server und nur mit seinem Passwort; alle anderen sehen hier, was gilt.
import { checkCompanyPolicy, COMPANY_GROUP_IDS, COMPANY_GROUPS, limitsAnything, parseCompanyRules, type CompanyEffect, type CompanyPolicy, type CompanyGroup } from "@based/brain";
import { BasedButton, BasedField, BasedInlineForm, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSecondFactor } from "../components/SecondFactor.js";
import { Group, Lines, Row, Snippet } from "../screens/settings/parts.js";
import { loadAgentPolicy, saveAgentPolicy, type AgentPolicyState } from "../shell/agentPolicy.js";
import { syncConfig } from "../shell/storage.js";
import type { SyncConfig } from "../worker/protocol.js";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const CHOICES = [{ id: "none", label: "No rule" }, { id: "ask", label: "Always ask" }, { id: "deny", label: "Blocked" }];

/** Ein Satz über das, was gilt: „Blocked: Delete. Always asked: Send messages, Share pages.“ */
export function policySummary(p: CompanyPolicy | undefined): string {
  if (!limitsAnything(p)) return "No rules yet. What agents may do is up to each person.";
  const of = (e: CompanyEffect) => COMPANY_GROUP_IDS.filter((g) => p.groups?.[g] === e).map((g) => COMPANY_GROUPS[g].label);
  const denied = of("deny"), asked = [...(p.askBeforeChanges ? ["Every change"] : []), ...of("ask")];
  const more = parseCompanyRules(p.rules ?? "").rules.length;
  const limits = p.execution;
  return [
    limits?.providers ? `Allowed providers: ${limits.providers.join(", ") || "none"}.` : "",
    limits?.models ? `Allowed models: ${limits.models.join(", ") || "none"}.` : "",
    limits?.monthlyBudgetEUR !== undefined ? `Monthly budget: €${limits.monthlyBudgetEUR}.` : "",
    limits?.subscriptionFallback ? `If a scheduled task hits a limit, it may use the ${limits.subscriptionFallback === "claude/auto" ? "Claude" : "ChatGPT"} subscription.` : "",
    denied.length ? `Blocked: ${denied.join(", ")}.` : "",
    asked.length ? `Always asked: ${asked.join(", ")}.` : "",
    more ? `${more} more ${more === 1 ? "rule" : "rules"} for single tools.` : "",
  ].filter(Boolean).join(" ");
}

export interface CompanyRulesGroupProps {
  /** Was per Sync in dieser App ankam: gilt auch, wenn der Server gerade nicht antwortet. */
  synced: CompanyPolicy | undefined;
  openSync: () => void;
}

export function CompanyRulesGroup({ synced, openSync }: CompanyRulesGroupProps) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  return <Rules key={server ? server.url + server.token : ""} server={server} synced={synced} openSync={openSync} />;
}

function Rules({ server, synced, openSync }: CompanyRulesGroupProps & { server: SyncConfig | undefined }) {
  const [state, setState] = useState<AgentPolicyState>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  const latest = useRef(server);
  latest.current = server;
  const load = useCallback(async () => {
    if (!latest.current) return;
    try { setState(await loadAgentPolicy(latest.current)); setError(""); } catch (e) { setError(message(e, "Could not load the rules.")); }
  }, []);
  // Ändert jemand die Regeln, kommt der Record per Sync: dann auch die Antwort des Servers neu holen.
  const version = JSON.stringify(synced ?? null);
  useEffect(() => { void load(); }, [load, version]);

  // Das Formular ist länger als das Fenster: danach zurück zur Zeile, aus der es kam, statt irgendwo weiter unten.
  const edit = useRef<HTMLSpanElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) edit.current?.querySelector("button")?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const policy = state?.policy ?? synced;
  // Ohne Server, der solche Regeln kennt, und ohne geltende Regeln gibt es nichts zu zeigen.
  if (!state && !limitsAnything(policy)) return null;
  if (editing && state && server) {
    return <Group><RulesForm server={server} initial={state} onClose={() => { setEditing(false); void load(); }}
      onSaved={(next) => { setState(next); setError(""); setSaved(true); setEditing(false); }} /></Group>;
  }
  const needsAccount = state?.canChange && !state.hasAccount;
  const who = !state || state.canChange ? "" : " Only the owner of this server can change this.";
  return (
    <Group>
      <Row label="Rules for everyone" hint={<span data-testid="company-rules-summary">{policySummary(policy)}{who}{needsAccount ? " Create your account on this server first: changing these rules needs its password." : ""}</span>}>
        {needsAccount ? <BasedButton label="Open Sync & server" onClick={openSync} />
          : state?.canChange ? <span ref={edit}><BasedButton label="Edit rules" onClick={() => { setSaved(false); setEditing(true); }} /></span> : null}
      </Row>
      {!state?.canChange && policy?.rules?.trim() ? <Snippet testID="company-rules-text">{policy.rules}</Snippet> : null}
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      {saved ? <p role="status" className="t-desc" data-testid="company-rules-saved">Saved. The rules apply to all agents now.</p> : null}
    </Group>
  );
}

function RulesForm({ server, initial, onClose, onSaved }: { server: SyncConfig; initial: AgentPolicyState; onClose: () => void; onSaved: (s: AgentPolicyState) => void }) {
  const [{ policy, updatedAt }] = useState(initial);
  const [every, setEvery] = useState(policy.askBeforeChanges === true);
  const [groups, setGroups] = useState<Partial<Record<CompanyGroup, CompanyEffect>>>(policy.groups ?? {});
  const [rules, setRules] = useState(policy.rules ?? "");
  const [providers, setProviders] = useState(policy.execution?.providers?.join("\n"));
  const [models, setModels] = useState(policy.execution?.models?.join("\n"));
  const [budget, setBudget] = useState(policy.execution?.monthlyBudgetEUR?.toString() ?? "");
  const [fallback, setFallback] = useState<string>(policy.execution?.subscriptionFallback ?? "");
  const lines = (text: string) => [...new Set(text.split("\n").map(line => line.trim()).filter(Boolean))];
  const amount = budget.trim().replace(",", ".");
  const validBudget = !amount || (/^\d+(?:\.\d+)?$/.test(amount) && Number.isFinite(Number(amount)));
  const limits = checkCompanyPolicy({ v: 1, execution: {
    ...(providers !== undefined && { providers: lines(providers) }),
    ...(models !== undefined && { models: lines(models) }),
    ...(amount && { monthlyBudgetEUR: Number(amount) }),
    ...(fallback && { subscriptionFallback: fallback }),
  } });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const second = useSecondFactor();
  const unread = parseCompanyRules(rules).errors;
  const ready = validBudget && limits.ok && !!password && !unread.length && !second.missing;

  const save = async () => {
    if (busy || !ready || !limits.ok) return;
    setBusy(true);
    setError("");
    try {
      onSaved(await saveAgentPolicy(server, { ...limits.policy, ...(every ? { askBeforeChanges: true } : {}), groups, ...(rules.trim() ? { rules } : {}) }, password, updatedAt, second.value));
    } catch (e) {
      setError(second.explain(e, "Could not save the rules."));
      setBusy(false);
    }
  };
  const choose = (g: CompanyGroup, id: string) => setGroups(({ [g]: _, ...rest }) => (id === "ask" || id === "deny" ? { ...rest, [g]: id } : rest));

  return (
    <BasedInlineForm title="Rules for everyone" testID="company-rules-form" busy={busy} onClose={onClose} onSubmit={() => void save()}
      subtitle="These rules apply to every agent on this server, whatever a person allows for themselves. They can only limit, never allow more. Without a rule, each person’s own setting counts."
      actions={<>
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} />
        <BasedButton label="Save rules" variant="primary" busy={busy} disabled={!ready} onClick={() => void save()} keys="Mod+Enter" />
      </>}>
      <div className="form-wide">
        <Lines gap={4}>
          <Row label="Every change" hint="Ask before an agent changes anything, also where someone chose “Work freely”">
            <BasedSwitcher label="Every change" value={every ? "ask" : "none"} disabled={busy} onChange={(v) => setEvery(v === "ask")} items={CHOICES.slice(0, 2)} />
          </Row>
          {COMPANY_GROUP_IDS.map((g) => (
            <Row key={g} label={COMPANY_GROUPS[g].label} hint={COMPANY_GROUPS[g].hint}>
              <BasedSwitcher label={COMPANY_GROUPS[g].label} value={groups[g] ?? "none"} disabled={busy} onChange={(v) => choose(g, v)} items={CHOICES} />
            </Row>
          ))}
        </Lines>
      </div>
      <BasedTextArea label="Rules for single tools" rows={3} value={rules} onChange={setRules} disabled={busy} placeholder={"ask based.create_page\ndeny based.*(path:Private/**)"}
        hint="Optional. One rule per line: ask or deny, then a tool, like in your own rules."
        {...(unread.length ? { error: `Only ask and deny rules work here: ${unread.join(" · ")}` } : {})} />
      <div className="form-wide">
        <Lines gap={4}>
          <Row label="Providers" hint="Only listed providers can run agents. An empty list blocks all providers.">
            <BasedSwitcher label="Providers" disabled={busy} value={providers === undefined ? "all" : "list"}
              items={[{ id: "all", label: "Any" }, { id: "list", label: "Only listed" }]}
              onChange={v => setProviders(v === "list" ? policy.execution?.providers?.join("\n") ?? "" : undefined)} />
          </Row>
          {providers !== undefined && <BasedTextArea label="Allowed providers" rows={2} disabled={busy} value={providers} onChange={setProviders}
            hint="One provider ID per line, such as chatgpt or anthropic." />}
          <Row label="Models" hint="Models must also match the provider rule. An empty list blocks all models.">
            <BasedSwitcher label="Models" disabled={busy} value={models === undefined ? "all" : "list"}
              items={[{ id: "all", label: "Any" }, { id: "list", label: "Only listed" }]}
              onChange={v => setModels(v === "list" ? policy.execution?.models?.join("\n") ?? "" : undefined)} />
          </Row>
          {models !== undefined && <BasedTextArea label="Allowed models" rows={2} disabled={busy} value={models} onChange={setModels}
            hint="One exact provider/model ID per line, such as chatgpt/auto." />}
          <Row label="When a subscription runs out" hint="Scheduled tasks without a fixed model or account may use this other subscription. API credits are never used as a fallback.">
            <BasedSwitcher label="Subscription fallback" disabled={busy} value={fallback || "wait"}
              items={[{ id: "wait", label: "Wait" }, { id: "claude/auto", label: "Claude" }, { id: "chatgpt/auto", label: "ChatGPT" }]}
              onChange={v => setFallback(v === "wait" ? "" : v)} />
          </Row>
        </Lines>
      </div>
      <BasedField label="Monthly budget (EUR)" disabled={busy} value={budget} onChange={setBudget}
        hint="Leave blank for no workspace limit. Enter 0 to block paid usage."
        {...(!validBudget ? { error: "Enter a nonnegative amount." } : {})} />
      {validBudget && !limits.ok && <p role="alert" className="dialog-error">Check the provider and model IDs. Use one ID per line without spaces.</p>}
      <BasedField label="Your password" type="password" autoComplete="current-password" value={password} onChange={(v) => { setPassword(v); setError(""); }} disabled={busy}
        hint="The password of your account on this server. It keeps agents from changing their own rules." />
      {second.field({ disabled: busy, onEnter: () => void save() })}
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
    </BasedInlineForm>
  );
}
