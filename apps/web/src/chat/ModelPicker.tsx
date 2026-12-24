// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState, useSyncExternalStore } from "react";
import { BasedButton, BasedConfirm, BasedKeys, visibleKeys, BasedQuickPicker } from "@based/ui/astryx";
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
  /** Am Knopf nur der Name („ChatGPT“); `thinking` nennt dazu die Denkstufe. Was extra kostet, steht immer dabei, alles Übrige im Menü. */
  short?: "name" | "thinking" | undefined;
  fallback?: string;
  disabled?: boolean;
  setup?: { label: string; open: () => void };
}

export function ModelPicker({ config, fixed, short, testID, label = "Model", fallback, setup, disabled }: Props) {
  useSyncExternalStore(config.subscribe, config.getState);
  const [pending, setPending] = useState<ModelRow>();
  const rows = modelChoices(config, fixed);
  const value = fixed ? fixed.value : currentChoice(config, rows);
  const selected = rows.find(row => row.id === value);
  const active = selected?.choice;
  const title = short && selected ? shortTitle(config, selected, short === "thinking") : active ? modelText(config, active).title + (value === "server" ? " · Default" : "")
    : selected ? [selected.label, selected.detail].filter(Boolean).join(" · ")
    : fixed ? fixed.value + " · Unavailable" : fallback ?? "No model";
  const scope = fixed?.scope ?? "From the next reply · All chats on this device";
  const apply = (row: ModelRow) => {
    if (fixed) fixed.onChange(row.id);
    else if (row.level) config.setCompute(row.level);
    else if (row.id === "server") config.followServer();
    else config.setModel(row.id);
  };
  const pick = (id: string) => {
    const row = rows.find(r => r.id === id);
    if (!row) return;
    if ((row.api || (fixed && row.id === fixed.id && fixed.api)) && (id !== value || (!fixed && config.needsApproval()))) setPending(row);
    else apply(row);
  };
  return <>
    <BasedQuickPicker {...{ label, scope, title, testID }} value={value ?? ""} disabled={!!disabled}
      placeholder="Search models or thinking levels…" {...(setup && !fixed ? { shortcut: visibleKeys("Mod+Shift+M") } : {})}
      options={rows.map(row => {
        const effort = row.choice?.kind === "chatgpt" ? efforts[row.choice.model] : undefined;
        return {
          ...row,
          detail: row.group === "Subscriptions" ? effort?.description ?? "Automatic" : row.detail,
          keywords: effort ? row.keywords + " · " + effort.search : row.keywords,
          group: row.group === "Subscriptions" && config.serverReachable()
            ? "Subscriptions · " + (config.executionLocation() === "This Mac" ? "Ready on this Mac" : "Ready on your server")
            : row.group === "Local models" || row.group === "API & other servers" ? "Models" : row.group,
          icon: <Icon size={16} name={row.id === "server" ? "sync" : row.level ? row.level === "low" ? "fast" : row.level === "high" ? "deep" : "auto"
            : row.choice?.kind === "chatgpt" ? "chat" : row.choice?.kind === "claude" ? "terminal" : !row.choice ? "agent" : row.api ? "link" : "model"} />,
        };
      })} onFavorite={ref => config.toggleFavorite(ref)} onChange={pick}
      footer={setup && <><BasedButton label={setup.label} variant="ghost" icon={<Icon name="settings" size={16} />} onClick={setup.open} />{!fixed && <BasedKeys keys="Mod+Shift+M" />}</>} />
    {pending && <BasedConfirm open danger={false} title="Allow separate charges?"
      description={pending.label + " · " + pending.detail + ". This may incur charges outside your subscription. " + scope + "."}
      actionLabel="Use this option" onClose={() => setPending(undefined)} onConfirm={() => {
        const current = modelChoices(config, fixed).find(row => row.id === pending.id);
        if (current && current.choice?.ref === pending.choice?.ref && current.detail === pending.detail) apply(current);
      }} />}
  </>;
}
