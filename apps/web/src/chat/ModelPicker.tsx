// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedConfirm, BasedPicker, visibleKeys, BasedQuickPicker } from "@based/ui/astryx";
import { appShellPort } from "../desktop.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { Icon } from "../icons.js";
import type { AiConfig, ModelChoice, ProviderKind } from "./aiConfig.js";
import { applyRow, currentChoice, modelChoices, modelText, shortTitle, type ModelRow } from "./modelChoices.js";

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
    onChange: (ref: string) => void;
  };
  testID: string;
  label?: string;
  /** Am Knopf nur der Name („ChatGPT“); `thinking` nennt dazu die Denkstufe oder zeigt ihre eigene Pille. Was extra kostet, steht immer dabei, alles Übrige im Menü. */
  short?: "name" | "thinking" | undefined;
  fallback?: string;
  disabled?: boolean;
  /** `kind`: der Anbieter, dessen Zeile gewählt wurde. */
  setup?: { label: string; open: (kind?: ProviderKind) => void };
}

export function ModelPicker({ config, fixed, short, testID, label = "Model", fallback, setup, disabled }: Props) {
  useSyncExternalStore(config.subscribe, config.getState);
  const [pending, setPending] = useState<ModelRow>();
  // Modelle und Denkstufen der Abos meldet die CLI am Server; die Liste kommt nach und bleibt eine halbe Stunde.
  useEffect(() => { void config.loadPlanModels(); }, [config]);
  const rows = modelChoices(config, fixed, !!setup);
  const value = fixed ? fixed.value && config.rowRef(fixed.value) : currentChoice(config, rows);
  const selected = rows.find(row => row.id === value);
  // Die ganze Wahl (mit Denkstufe): beim Agenten sein gespeichertes Modell, im Chat das aktive.
  const chosen = fixed ? fixed.value ? config.taskModel(fixed.value) : undefined : value === "server" || selected?.level ? undefined : config.activeModel();
  const active = chosen && selected?.choice ? chosen : selected?.choice;
  const think = (effort: string) => {
    if (!chosen) return;
    const ref = config.withThinking(chosen.ref, effort);
    if (fixed) fixed.onChange(ref);
    else config.setModel(ref);
  };
  const title = short && selected ? shortTitle(config, selected, short === "thinking") : active ? modelText(config, active).title + (value === "server" ? " · Server default" : "")
    : selected ? [selected.label, selected.detail].filter(Boolean).join(" · ")
    : fixed ? fixed.value + " · Unavailable" : fallback ?? "No model";
  const scope = fixed?.scope ?? "From the next reply · All chats on this device";
  const apply = (row: ModelRow) => {
    if (!fixed) applyRow(config, row, chosen?.ref);
    else if (!row.catalog || config.addModel(row.id)) fixed.onChange(row.id === fixed.id ? row.id : config.keepThinking(row.id, chosen?.ref));
  };
  const pick = (id: string) => {
    const row = rows.find(r => r.id === id);
    if (!row) return;
    if (row.connect) return setup?.open(row.connect);
    if ((row.api || (fixed && row.id === fixed.id && fixed.api)) && (id !== value || (!fixed && config.needsApproval()))) setPending(row);
    else apply(row);
  };
  return <>
    <BasedQuickPicker {...{ label, scope, title, testID }} value={value ?? ""} icon={(active || fixed?.value) && <ModelLogo model={active?.ref ?? fixed?.value} />} disabled={!!disabled}
      placeholder="Search models or thinking levels…" {...(setup && !fixed ? { shortcut: visibleKeys("Mod+Shift+M") } : {})}
      options={rows.map(row => {
        const effort = row.choice?.kind === "chatgpt" ? efforts[row.choice.model] : undefined;
        const plan = row.choice && config.planModels(row.choice.kind);
        const planDetail = plan && row.choice ? row.choice.model === "auto" || !config.planModel(row.choice)
          ? "Picked by " + (row.choice.kind === "chatgpt" ? "Codex" : "Claude Code") + (config.planModel(row.choice) ? " · now " + config.planModel(row.choice)!.name : "")
          : config.planModel(row.choice)!.description ?? "Subscription" : undefined;
        return {
          ...row,
          detail: row.subscription && row.group !== "Favorites" ? planDetail ?? effort?.description ?? "Automatic" : row.detail,
          keywords: effort ? row.keywords + " · " + effort.search : row.keywords,
          group: row.subscription && row.group !== "Favorites" && config.serverReachable()
            ? row.group + " · " + (config.executionLocation() === "This Mac" ? appShellPort() ? "Ready on your Mac" : "Ready on this Mac" : "Ready on your server")
            : row.choice && !row.subscription && row.group !== "Favorites" && config.isLocal(row.choice) ? row.group + " · Local" : row.group,
          icon: <ModelLogo model={row.connect ?? row.choice?.ref} fallback={<Icon size={16} name={row.id === "server" ? "sync" : row.level ? row.level === "low" ? "fast" : row.level === "high" ? "deep" : "auto"
            : row.connect ? "plus" : !row.choice ? "agent" : row.api ? "link" : "model"} />} />,
        };
      })} onFavorite={ref => config.toggleFavorite(ref)} onChange={pick} onOpen={() => { void config.loadPlanModels(); void config.loadCatalogs(); }}
      footer={setup && <BasedButton label={setup.label} variant="ghost" icon={<Icon name="settings" size={16} />} onClick={() => setup.open()} />} />
    {short !== "name" && <ThinkingPicker config={config} chosen={chosen} testID={testID + "-thinking"} onChange={think} />}
    {pending && <BasedConfirm open danger={false} title="Allow separate charges?"
      description={pending.label + " · " + pending.detail + ". This may incur charges outside your subscription. " + scope + "."}
      actionLabel="Use this option" onClose={() => setPending(undefined)} onConfirm={() => {
        const current = modelChoices(config, fixed, !!setup).find(row => row.id === pending.id);
        if (current && current.choice?.ref === pending.choice?.ref && current.detail === pending.detail) apply(current);
      }} />}
  </>;
}

/** Denkstufe des Modells. Ohne `chosen` die des Modells, mit dem der Chat antwortet; hat es keine, steht hier nichts. */
export function ThinkingPicker({ config, chosen, testID, onChange, plain = false }: { config: AiConfig; chosen: ModelChoice | undefined; testID: string; onChange: (effort: string) => void; /** Der Name steht schon daneben. */ plain?: boolean }) {
  const thinking = config.thinking(chosen);
  if (!thinking) return null;
  const standard = thinking.standard?.name ?? "Default";
  return <BasedPicker label="Thinking" testID={testID} value={thinking.value} defaultValue=""
    emptyLabel={plain ? standard : "Thinking: " + standard} onChange={onChange}
    options={[{ id: "", label: "Default", description: thinking.standard ? "This model's own level, now " + thinking.standard.name : "This model's own level" },
      ...thinking.efforts.map(e => ({ id: e.id, label: e.name, ...(e.description ? { description: e.description } : {}) }))]} />;
}
