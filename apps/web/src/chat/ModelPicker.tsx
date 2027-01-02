// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedConfirm, BasedPicker, visibleKeys, BasedQuickPicker } from "@based/ui/astryx";
import { parsePlanModel, type PlanModels } from "@based/brain";
import { useAccounts, runtimeRequest } from "../coding/Accounts.js";
import { appShellPort } from "../desktop.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { Icon } from "../icons.js";
import type { AiConfig, ModelChoice, ProviderKind } from "./aiConfig.js";
import { refreshProgramHosts } from "./cliPrograms.js";
import { applyRow, modelPreview, currentChoice, modelChoices, modelText, shortTitle, providerGroup, type ModelRow } from "./modelChoices.js";

const efforts: Record<string, { description: string; search: string }> = {
  low: { description: "Faster replies", search: "fast" },
  auto: { description: "Balanced", search: "balanced" },
  high: { description: "More thinking", search: "deep" },
};

interface Props {
  config: AiConfig;
  fixed?: {
    value: string;
    id: string;
    label: string;
    detail: string;
    scope: string;
    api?: boolean;
    account?: string | undefined;
    onChange: (ref: string, account?: string) => void;
  };
  testID: string;
  label?: string;
  /** Am Knopf nur der Name („ChatGPT“); `thinking` nennt dazu die Denkstufe oder zeigt ihre eigene Pille. Was extra kostet, steht immer dabei, alles Übrige im Menü. */
  short?: "name" | "thinking" | undefined;
  /** Where the column is narrow: the name without the subscription or the usual thinking level (chat.css). */
  brief?: boolean;
  fallback?: string;
  disabled?: boolean;
  /** `kind`: der Anbieter, dessen Zeile gewählt wurde. */
  setup?: { label: string; open: (kind?: ProviderKind) => void };
}

// Replace the original subscription's rows in this picker only. The server default remains an explicit option.
export function accountRows(config: AiConfig, rows: ModelRow[], chosen: ModelChoice | undefined) {
  const account = chosen?.account;
  if (!chosen || !account || (chosen.kind !== "claude" && chosen.kind !== "chatgpt")) return rows;
  const { kind } = chosen;
  const list = config.planModels(kind, account);
  const favorites = config.getState().settings.favorites ?? [];
  const brand = kind === "chatgpt" ? "ChatGPT" : "Claude";
  const models = [{ id: "auto", name: "Default" }, ...(list?.models ?? []).filter(m => !["auto", "default"].includes(m.id))];
  const replacements = models.map((m): ModelRow => {
    const id = kind + "/" + m.id;
    const favorite = favorites.includes(id);
    return {
      id, favorite, group: favorite ? "Favorites" : providerGroup(kind), subscription: true, api: false,
      label: brand + " · " + m.name, detail: "Subscription", keywords: [brand, m.name, m.id].join(" "),
      choice: { ...chosen, ref: id, model: m.id, account },
    };
  });
  const result = rows.filter(r => !(r.subscription && r.choice?.kind === kind));
  const first = result.findIndex(r => !r.favorite && !(kind === "claude" && r.subscription && r.choice?.kind === "chatgpt"));
  result.splice(first < 0 ? result.length : first, 0, ...replacements.filter(r => !r.favorite));
  const stars = [...result, ...replacements].filter(r => r.favorite).sort((a, b) => favorites.indexOf(a.id) - favorites.indexOf(b.id));
  return [...stars, ...result.filter(r => !r.favorite)];
}

export function ModelPicker({ config, fixed, short, brief, testID, label = "Model", fallback, setup, disabled }: Props) {
  useSyncExternalStore(config.subscribe, config.getState);
  const [asked, setPending] = useState<ModelRow>();
  // Gesperrt heißt ganz: auch eine schon offene Kostenfrage und die Denkstufe (Astra, E4-019).
  const pending = disabled ? undefined : asked;
  useEffect(() => { if (disabled) setPending(undefined); }, [disabled]);
  const allRows = modelChoices(config, fixed, !!setup);
  const value = fixed ? fixed.value && config.rowRef(fixed.value) : currentChoice(config, allRows);
  // Die ganze Wahl (mit Denkstufe): beim Agenten sein gespeichertes Modell, im Chat das aktive.
  const chosen = fixed ? fixed.value ? config.taskModel(fixed.value, fixed.account) : undefined
    : value === "server" || allRows.find(row => row.id === value)?.level ? undefined : config.activeModel();
  const rows = accountRows(config, allRows, chosen);
  const selected = rows.find(row => row.id === (chosen?.account ? chosen.kind + "/" + (parsePlanModel(chosen.model).model ?? "auto") : value));
  const active = chosen && selected?.choice ? chosen : selected?.choice;
  const provider = chosen?.kind === "chatgpt" ? "codex" : chosen?.kind === "claude" ? "claude" : undefined;
  const accounts = useAccounts(provider ? config.codingClient()?.opts : undefined).filter(a => a.provider === provider && !a.disconnected);
  const account = provider ? chosen?.account : undefined;
  const load = (ref: string, id: string) => config.loadAccountModels(ref, id, runtimeRequest<PlanModels>);
  useEffect(() => { if (!account) void config.loadPlanModels(); }, [config, account]);
  const think = (effort: string) => {
    if (!chosen || disabled) return;
    const ref = config.withThinking(chosen.ref, effort);
    if (fixed) fixed.onChange(ref, chosen.account);
    else config.setModel(ref, chosen.account);
  };
  // Wie modelText: „Default“ steht nur in der Liste, am Knopf reicht der Anbieter.
  const brand = chosen?.kind === "chatgpt" ? "ChatGPT" : "Claude", picked = chosen && parsePlanModel(chosen.model).model;
  const named = account && chosen ? picked ? selected?.label ?? brand + " · " + picked : brand : undefined;
  const unavailable = account && chosen && !selected && config.planModels(chosen.kind, account);
  const title = named ? named + (unavailable ? " · Unavailable" : short ? "" : " · Subscription")
    : short && selected ? shortTitle(config, selected, short === "thinking") : active ? modelText(config, active).title + (value === "server" ? " · Server default" : "")
    : selected ? [selected.label, selected.detail].filter(Boolean).join(" · ")
    : fixed ? fixed.value + " · Unavailable" : fallback ?? "No model";
  const priced = active && modelText(config, active);
  const scope = fixed?.scope ?? "From the next reply · All chats on this device";
  const apply = (row: ModelRow) => {
    if (!fixed) applyRow(config, row, chosen?.ref);
    else if (!row.catalog || config.addModel(row.id)) fixed.onChange(row.id === fixed.id ? row.id : config.keepThinking(row.id, chosen?.ref, chosen?.account), chosen && row.id.startsWith(chosen.kind + "/") ? chosen.account : undefined);
  };
  const pick = (id: string) => {
    const row = rows.find(r => r.id === id);
    if (!row) return;
    if (row.connect) return setup?.open(row.connect);
    if ((row.api || (fixed && row.id === fixed.id && fixed.api)) && (id !== value || (!fixed && config.needsApproval()))) setPending(row);
    else apply(row);
  };
  const confirm = () => {
    if (!pending) return;
    setPending(undefined);
    const current = modelChoices(config, fixed, !!setup).find(row => row.id === pending.id);
    if (current && current.choice?.ref === pending.choice?.ref && current.detail === pending.detail) apply(current);
  };
  return <>
    <BasedQuickPicker {...{ label, scope, title, testID }} note={priced?.api ? " · " + priced.detail : undefined} brief={!brief || unavailable ? undefined : named ?? (selected && shortTitle(config, selected, selected.choice?.model !== "auto"))} value={selected?.id ?? value ?? ""} icon={(active || fixed?.value) && <ModelLogo model={active?.ref ?? fixed?.value} />} disabled={!!disabled}
      placeholder="Search models or thinking levels…" {...(setup && !fixed ? { shortcut: visibleKeys("Mod+Shift+M") } : {})}
      options={rows.map(row => {
        const effort = row.choice?.kind === "chatgpt" ? efforts[row.choice.model] : undefined;
        const plan = row.choice && config.planModels(row.choice.kind, row.choice.account);
        const planDetail = plan && row.choice ? row.choice.model === "auto" || !config.planModel(row.choice)
          ? "Picked by " + (row.choice.kind === "chatgpt" ? "Codex" : "Claude Code") + (config.planModel(row.choice) ? " · now " + config.planModel(row.choice)!.name : "")
          : config.planModel(row.choice)!.description ?? "Subscription" : undefined;
        return {
          ...row,
          ...(row.choice && !row.choice.program && { preview: modelPreview(config, row.choice) }),
          detail: row.subscription && row.group !== "Favorites" ? planDetail ?? effort?.description ?? "Automatic" : row.detail,
          keywords: effort ? row.keywords + " · " + effort.search : row.keywords,
          group: row.subscription && row.group !== "Favorites" && config.serverReachable()
            ? row.group + " · " + (config.executionLocation() === "This Mac" ? appShellPort() ? "Ready on your Mac" : "Ready on this Mac" : "Ready on your server")
            : row.choice && !row.subscription && row.group !== "Favorites" && config.isLocal(row.choice) ? row.group + " · Local" : row.group,
          icon: <ModelLogo model={row.connect ?? row.choice?.ref} fallback={<Icon size={16} name={row.id === "server" ? "sync" : row.level ? row.level === "low" ? "fast" : row.level === "high" ? "deep" : "auto"
            : row.connect ? "plus" : !row.choice ? "agent" : row.api ? "link" : "model"} />} />,
        };
      })} onFavorite={ref => config.toggleFavorite(ref)} onChange={pick} onOpen={() => {
        if (account && chosen) void load(chosen.ref, account);
        else void config.loadPlanModels();
        void config.loadCatalogs();
        if (!fixed) void refreshProgramHosts(config.programHosts());
      }}
      footer={setup && <BasedButton label={setup.label} variant="ghost" icon={<Icon name="settings" size={16} />} onClick={() => setup.open()} />} />
    {!disabled && chosen && provider && (accounts.length > 1 || accounts.some(a => !a.original) || account) ? <BasedPicker label="Account"
      value={account ?? provider} options={accounts.map(a => ({ id: a.id, label: a.name }))}
      {...(!accounts.some(a => a.id === (account ?? provider)) ? { defaultValue: account ?? provider, emptyLabel: "Account unavailable" } : {})}
      onChange={id => {
        const next = id === provider ? undefined : id;
        if (fixed) fixed.onChange(chosen.ref, next);
        else config.setModel(chosen.ref, next);
        if (next) void load(chosen.ref, next);
      }} /> : null}
    {short !== "name" && <ThinkingPicker config={config} chosen={chosen} testID={testID + "-thinking"} onChange={think} disabled={!!disabled} brief={!!brief} />}
    {pending && (nativeScreens() ? <BasedConfirm open danger={false} title="Allow separate charges?"
      description={pending.label + " · " + pending.detail + ". This may incur charges outside your subscription. " + scope + "."}
      actionLabel="Use this option" onClose={() => setPending(undefined)} onConfirm={confirm} />
      : <span className="ai-actions" role="group" aria-label="Allow separate charges?">
      <span className="t-desc" role="status">{pending.label} · {pending.detail}. This may incur charges outside your subscription. {scope}.</span>
      <BasedButton label="Cancel" variant="ghost" onClick={()=>setPending(undefined)}/>
      <BasedButton label="Use this option" onClick={confirm} /></span>)}
  </>;
}

/** Denkstufe des Modells. Ohne `chosen` die des Modells, mit dem der Chat antwortet; hat es keine, steht hier nichts. */
export function ThinkingPicker({ config, chosen, testID, onChange, plain = false, brief = false, disabled = false }: { config: AiConfig; chosen: ModelChoice | undefined; testID: string; onChange: (effort: string) => void; /** Der Name steht schon daneben. */ plain?: boolean; /** Where the column is narrow: only the level, or the word while it is the usual one. */ brief?: boolean; disabled?: boolean }) {
  const thinking = config.thinking(chosen);
  if (!thinking) return null;
  const standard = thinking.standard?.name ?? "Default";
  return <BasedPicker label="Thinking" testID={testID} disabled={disabled} value={thinking.value} defaultValue="" short={brief ? thinking.efforts.find(e => e.id === thinking.value)?.name ?? "Thinking" : undefined}
    emptyLabel={plain ? standard : "Thinking: " + standard} onChange={onChange}
    options={[{ id: "", label: "Default", description: thinking.standard ? "This model's own level, now " + thinking.standard.name : "This model's own level" },
      ...thinking.efforts.map(e => ({ id: e.id, label: e.name, ...(e.description ? { description: e.description } : {}) }))]} />;
}
