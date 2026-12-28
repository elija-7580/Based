// BSD-160: Einstellungen des Hauptagenten auf der Seite „Agents“ – Planer-Modell, Budget (€ pro Monat, Grenze
// pro Auftrag ohne Rückfrage, Kurs USD→€), Berechtigungen (Modus + Regeln wie Claude Code), gelernte Korrekturen,
// Zeitpläne. Gespeichert als Record im Workspace (synct), nicht im Browser.
import { Icon } from "../icons.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { runUndoable } from "../shell/pageUndo.js";
import { MainWriteTargets } from "../team/WriteTargets.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { budgetLevel, CHECK_IN_HOURS, checkInSettings, deviceTimeZone, formatEUR, formatFire, parseLayer, toMs, type AgentData, type CheckInSettings, type PermissionMode } from "@based/brain";
import { useEffect, useState, useSyncExternalStore } from "react";
import { aiConfig } from "../chat/aiConfig.js";
import { PERMISSIONS } from "../chat/AiSettingsSection.js";
import { AgentMailRow } from "./AgentMailRow.js";
import { AgentBrowserGroup } from "./AgentBrowserGroup.js";
import { CompanyRulesGroup } from "./CompanyRulesGroup.js";
import { scheduleHint, useServerRuns } from "./serverRuns.js";
import { Group, Row } from "../screens/settings/parts.js";
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";
import { BasedField, BasedPicker } from "@based/ui/astryx";
import { plainDecimal } from "@based/core";

const SAME = "same";

/** Getippter Betrag: leer = keiner (`null`), sonst eine Zahl ab 0, mit Komma oder Punkt. `undefined`: nicht lesbar. */
export function readAmount(text: string): number | null | undefined {
  const t = text.trim().replace(/^€\s*|\s*€$/, "");
  if (!t) return null;
  const n = /^[\d.,]+$/.test(t) ? Number(plainDecimal(t)) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
const shown = (n: number | undefined) => (n === undefined ? "" : String(n));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const HOURS: readonly string[] = ["8-20", "7-22", "8-18", "0-0"];
const hoursLabel = (id: string) => {
  const [from, to] = id.split("-");
  return from === to ? "Day and night" : `${from!.padStart(2, "0")}:00 to ${to!.padStart(2, "0")}:00`;
};

export function AgentSettingsSection({ client, state, navigate }: SettingsSectionProps) {
  const snap = state.agents;
  // BSD-243 Teil 3b: laufen Zeitpläne auch bei geschlossener App (Server mit Modellzugang)?
  const serverRuns = useServerRuns();
  const config = aiConfig();
  const ai = useSyncExternalStore(config.subscribe, config.getState);
  const main = snap?.main;
  const [rules, setRules] = useState("");
  const [budget, setBudget] = useState("");
  const [perTask, setPerTask] = useState("");
  const [rate, setRate] = useState("");
  const [status, setStatus] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [loadedFor, setLoadedFor] = useState<AgentData | undefined>();

  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  // Formular einmal aus dem gespeicherten Stand füllen (spätere Sync-Änderungen überschreiben keine Eingabe)
  useEffect(() => {
    if (!main || loadedFor) return;
    setLoadedFor(main);
    setRules(main.permissions.rules);
    setBudget(shown(main.monthlyBudgetEUR));
    setPerTask(shown(main.perTaskEUR));
    setRate(shown(main.eurPerUSD));
  }, [main, loadedFor]);

  if (loadError) return loadError;
  if (!snap || !main) return <Text type="supporting" color="secondary">Loading…</Text>;
  void ai;
  const checks = checkInSettings(snap.checkIn);
  const check = (patch: Partial<CheckInSettings>) => void client.agents({ op: "setCheckIn", patch, timeZone: deviceTimeZone() }).then(() => setProblem(undefined), (e: unknown) => setProblem(message(e)));
  const send = (patch: Record<string, unknown>, clear: string[] = []) => client.agents({ op: "saveMain", patch, clear: clear as (keyof AgentData)[] });
  // Was oben steht, gilt sofort. „Saved“ neben dem Knopf meint nur Regeln und Budget (C02-14).
  const save = (patch: Record<string, unknown>, clear: string[] = []) => send(patch, clear).then(() => setProblem(undefined), (e: unknown) => setProblem(message(e)));
  const typed = <T,>(set: (v: T) => void) => (v: T) => { set(v); setStatus(undefined); };
  const parsed = parseLayer(rules);
  // Getippt gilt sofort: Ein Feld, das eine Eingabe verwirft und „Saved“ meldet, ließ die Grenze offen (M204).
  const amounts = { budget: readAmount(budget), perTask: readAmount(perTask), rate: readAmount(rate) };
  const wrong = (v: number | null | undefined, example: string) => (v === undefined ? { error: `Enter an amount like ${example}.` } : {});
  // Mit Kurs 0 kostete alles nichts, und keine Grenze griffe je.
  const wrongRate = amounts.rate === 0 ? { error: "Enter a rate above 0." } : wrong(amounts.rate, "0.92");
  const unreadable = amounts.budget === undefined || amounts.perTask === undefined || !!wrongRate.error;
  const models = config.models().filter((m) => m.usable);
  const level = budgetLevel(snap.spentEUR, main.monthlyBudgetEUR);
  const examples = (main as { examples?: unknown[] }).examples?.length ?? 0;

  return (
    <VStack gap={0} data-testid="agent-settings">
      {/* Elijá, 24.12.2026 („unübersichtlich“): was sofort gilt, steht oben; Regeln und Budget stehen mit ihrem „Save“ in einer Gruppe. */}
      <Group>
        <Row label="Planner model" hint="A small, cheap model is enough: it only turns your input into a plan.">
          <Selector label="Planner model" isLabelHidden width={240} value={main.model ? config.rowRef(main.model) : SAME}
            options={[{ value: SAME, label: "Same as chat" }, ...models.map((m) => ({ value: m.ref, label: m.ref, icon: <ModelLogo model={m.ref} fallback={<Icon name="model" size={16} />} /> }))]}
            onChange={(v) => void (v === SAME ? save({}, ["model"]) : save({ model: v }))} />
        </Row>
        <Row label="What the main agent may do alone" hint={main.permissions.mode === "free" && snap.company?.askBeforeChanges ? "A rule for everyone asks before every change, so this works like “Ask before edits” here." : PERMISSIONS.find((p) => p.mode === main.permissions.mode)?.desc}>
          <BasedPicker label="What the main agent may do alone" brief value={main.permissions.mode} onChange={(v) => void save({ mode: v as PermissionMode })}
            options={PERMISSIONS.map((p) => ({ id: p.mode, label: p.name, description: p.desc }))} />
        </Row>
        <Row label="Check in on its own" hint="It looks at your mail, calendar and tasks and writes in your conversation only when something needs you. It changes nothing.">
          <Switch label="Check in on its own" isLabelHidden value={checks.enabled} onChange={(enabled) => check({ enabled })} />
        </Row>
        {checks.enabled ? (
          <Row label="How often" hint="It asks the model only if something is new since the last time.">
            <HStack gap={2} vAlign="center">
              <BasedPicker label="How often" brief value={String(checks.everyHours)} onChange={(v) => check({ everyHours: Number(v) })}
                options={[...new Set([...CHECK_IN_HOURS, checks.everyHours])].sort((a, b) => a - b).map((h) => ({ id: String(h), label: h === 1 ? "Every hour" : `Every ${h} hours` }))} />
              <BasedPicker label="Between" brief value={`${checks.from}-${checks.to}`} onChange={(v) => { const [from, to] = v.split("-").map(Number); check({ from: from!, to: to! }); }}
                options={[...new Set([...HOURS, `${checks.from}-${checks.to}`])].map((id) => ({ id, label: hoursLabel(id) }))} />
            </HStack>
          </Row>
        ) : null}
        <AgentMailRow />
        {state.status.state !== "readonly" && <MainWriteTargets key={JSON.stringify(main.writeScope) ?? "default"} client={client} initial={main.writeScope} />}
        {problem ? <Text type="supporting" color="secondary" role="alert">{`Not saved. ${problem}`}</Text> : null}
      </Group>

      <AgentBrowserGroup agents={snap.agents} />

      <CompanyRulesGroup synced={snap.company} openSync={() => navigate({ name: "settings", page: "sync" })} />

      <Group>
        <TextArea label="Rules" width="100%" rows={4} value={rules} onChange={typed(setRules)}
          placeholder={"allow based.create_page\nask based.spawn_agent\ndeny based.*(path:Private/**)"}
          description={parsed.errors.length > 0 ? `Can't read: ${parsed.errors.join(" · ")}` : "One rule per line: allow, ask or deny, then a tool like based.spawn_agent (based.* for all), optionally with (pattern). (path:Projects/**) matches pages by their place: titles from the top, ** for any depth, Private/ or a teamspace name in front. Deny wins over ask, ask over allow. The rules apply to the chat too."} />
        <Row label="This month" hint={level === "exhausted" ? "Budget used up: new agents and scheduled runs need your OK." : level === "warning" ? "Over 80 % of the budget." : "API costs of the main agent and its sub-agents."}>
          <Text type="code" color="secondary" data-testid="agent-spent">{`${formatEUR(snap.spentEUR)}${main.monthlyBudgetEUR !== undefined ? ` of ${formatEUR(main.monthlyBudgetEUR)}` : ""}`}</Text>
        </Row>
        <HStack gap={3} wrap="wrap">
          <BasedField label="Monthly budget (€)" value={budget} onChange={typed(setBudget)} inputMode="decimal" placeholder="No limit" {...wrong(amounts.budget, "20 or 12.50")} />
          <BasedField label="Without asking, per task (€)" value={perTask} onChange={typed(setPerTask)} inputMode="decimal" placeholder="No limit" {...wrong(amounts.perTask, "0.50")} />
          <BasedField label="€ per US dollar" value={rate} onChange={typed(setRate)} inputMode="decimal" placeholder="0.92" {...wrongRate} />
        </HStack>
        <Text type="supporting" color="secondary">Providers bill in dollars; Based converts with this rate. Subscriptions used through a CLI are not counted in euros.</Text>
        <HStack gap={3} vAlign="center" className="settings-save">
          <Button variant="primary" label="Save" isDisabled={parsed.errors.length > 0 || unreadable} onClick={() => {
            const patch: Record<string, unknown> = { rules };
            const clear: string[] = [];
            if (amounts.budget === null) clear.push("monthlyBudgetEUR"); else patch.monthlyBudgetEUR = amounts.budget;
            if (amounts.perTask === null) clear.push("perTaskEUR"); else patch.perTaskEUR = amounts.perTask;
            if (amounts.rate === null) clear.push("eurPerUSD"); else patch.eurPerUSD = amounts.rate;
            void send(patch, clear).then(() => setStatus("Saved"), (e: unknown) => setStatus(message(e)));
          }} />
          {examples > 0 ? <Button variant="ghost" label={`Forget ${examples} learned correction${examples === 1 ? "" : "s"}`} onClick={() => void client.agents({ op: "clearExamples" })} /> : null}
          {status ? <Text type="supporting" color="secondary" role="status" data-testid="agent-settings-status">{status}</Text> : null}
        </HStack>
      </Group>

      <Group>
        <strong className="settings-subhead">Schedules</strong>
        <Text type="supporting" color="secondary" data-testid="schedules-where">{scheduleHint(serverRuns)}</Text>
        {snap.schedules.length === 0 ? <Text type="supporting" color="secondary">None yet — ask the main agent, e.g. “daily brief every morning at 6:30”.</Text> : null}
        {snap.schedules.map((s) => (
          <Row key={s.id} label={s.name} hint={`${s.data.when}${s.data.nextAt !== undefined ? ` · next ${formatFire(toMs(s.data.nextAt), Date.now())}` : " · no next time"}`}>
            <HStack gap={2} vAlign="center">
              <Switch label="On" isLabelHidden value={s.data.enabled} onChange={(on) => void client.agents({ op: "updateSchedule", id: s.id, patch: { enabled: on } })} />
              <Button variant="ghost" label="Delete" onClick={() => void runUndoable(client, { op: "agents", q: { op: "deleteSchedule", id: s.id } }, `Removed ${s.name}`)} />
            </HStack>
          </Row>
        ))}
      </Group>
    </VStack>
  );
}

let registered = false;
/** Abschnitt einmal anmelden (Import aus App.tsx). */
export function registerAgentSettings() {
  if (registered) return;
  registered = true;
  registerSettingsSection({ id: "main-agent", page: "agent-work", title: "Main agent", order: 20, ai: true, component: AgentSettingsSection, provides: ["Agents and the main agent"], keywords: ["Planner model", "Budget", "Schedules", "Check in", "Browser for agents", "Reach out", "Rules for everyone", "Company rules"] });
}
registerAgentSettings();
