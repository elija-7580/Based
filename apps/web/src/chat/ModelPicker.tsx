// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedConfirm, BasedKeys, BasedPicker, visibleKeys, BasedQuickPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { AiConfig } from "./aiConfig.js";
import { currentChoice, modelChoices, modelText, shortTitle, type ModelRow } from "./modelChoices.js";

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
  setup?: { label: string; open: () => void };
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
  const thinking = config.thinking(chosen);
  const think = (effort: string) => {
    if (!chosen) return;
    const ref = config.withThinking(chosen.ref, effort);
    if (fixed) fixed.onChange(ref);
    else config.setModel(ref);
  };
  const title = short && selected ? shortTitle(config, selected, short === "thinking") : active ? modelText(config, active).title + (value === "server" ? " · Default" : "")
    : selected ? [selected.label, selected.detail].filter(Boolean).join(" · ")
    : fixed ? fixed.value + " · Unavailable" : fallback ?? "No model";
  const scope = fixed?.scope ?? "From the next reply · All chats on this device";
  const apply = (row: ModelRow) => {
    // Ein Modell aus der Liste des Anbieters wird mit der Wahl eingetragen.
    if (row.catalog && !config.addModel(row.id)) return;
    if (fixed) fixed.onChange(row.id === fixed.id ? row.id : config.keepThinking(row.id, chosen?.ref));
    else if (row.level) config.setCompute(row.level);
    else if (row.id === "server") config.followServer();
    else config.setModel(config.keepThinking(row.id, chosen?.ref));
  };
  const pick = (id: string) => {
    const row = rows.find(r => r.id === id);
    if (!row) return;
    if (row.connect) return setup?.open();
    if ((row.api || (fixed && row.id === fixed.id && fixed.api)) && (id !== value || (!fixed && config.needsApproval()))) setPending(row);
    else apply(row);
  };
  return <>
    <BasedQuickPicker {...{ label, scope, title, testID }} value={value ?? ""} disabled={!!disabled}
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
            ? row.group + " · " + (config.executionLocation() === "This Mac" ? "Ready on this Mac" : "Ready on your server")
            : row.choice && !row.subscription && row.group !== "Favorites" && config.isLocal(row.choice) ? row.group + " · Local" : row.group,
          icon: <Icon size={16} name={row.id === "server" ? "sync" : row.level ? row.level === "low" ? "fast" : row.level === "high" ? "deep" : "auto"
            : row.connect ? "plus" : row.choice?.kind === "chatgpt" ? "chat" : row.choice?.kind === "claude" ? "terminal" : !row.choice ? "agent" : row.api ? "link" : "model"} />,
        };
      })} onFavorite={ref => config.toggleFavorite(ref)} onChange={pick} onOpen={() => { void config.loadPlanModels(); void config.loadCatalogs(); }}
      footer={setup && <><BasedButton label={setup.label} variant="ghost" icon={<Icon name="settings" size={16} />} onClick={setup.open} />{!fixed && <BasedKeys keys="Mod+Shift+M" />}</>} />
    {thinking && short !== "name" && <BasedPicker label="Thinking" testID={testID + "-thinking"} value={thinking.value} defaultValue=""
      emptyLabel={"Thinking: " + (thinking.standard?.name ?? "Default")} onChange={think}
      options={[{ id: "", label: "Default", description: thinking.standard ? "This model's own level, now " + thinking.standard.name : "This model's own level" },
        ...thinking.efforts.map(e => ({ id: e.id, label: e.name, ...(e.description ? { description: e.description } : {}) }))]} />}
    {pending && <BasedConfirm open danger={false} title="Allow separate charges?"
      description={pending.label + " · " + pending.detail + ". This may incur charges outside your subscription. " + scope + "."}
      actionLabel="Use this option" onClose={() => setPending(undefined)} onConfirm={() => {
        const current = modelChoices(config, fixed, !!setup).find(row => row.id === pending.id);
        if (current && current.choice?.ref === pending.choice?.ref && current.detail === pending.detail) apply(current);
      }} />}
  </>;
}
