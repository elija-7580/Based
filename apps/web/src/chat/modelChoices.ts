// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parsePlanModel, type ComputeLevel } from "@based/brain";
import { providerInfo, type AiConfig, type ModelChoice } from "./aiConfig.js";

export const routes = { auto: "Auto", low: "Fast", high: "Deep" } as const;
const thinking: Record<string, string> = { low: "Low", auto: "Standard", high: "High" };

export function modelText(config: AiConfig, choice: ModelChoice) {
  const { kind, model, ref } = choice;
  const subscription = providerInfo(kind).viaServer;
  // Ein Abo mit gelesener Liste zeigt das Modell der CLI beim Namen; die Denkstufe steht daneben in ihrer eigenen Wahl.
  const plan = subscription ? config.planModels(kind) : undefined;
  const picked = plan ? parsePlanModel(model) : undefined;
  const planName = picked ? picked.model ? plan!.models.find(m => m.id === picked.model)?.name ?? picked.model : "Default" : undefined;
  const brand = kind === "chatgpt" ? "ChatGPT" : "Claude";
  const name = planName ? brand + " · " + planName
    : kind === "chatgpt" ? "ChatGPT · " + (thinking[model] ?? model)
    : kind === "claude" ? "Claude" : model;
  const effort = picked?.effort ? config.planModel(choice)?.efforts?.find(e => e.id === picked.effort)?.name ?? picked.effort : undefined;
  const local = config.isLocal(choice);
  const api = !subscription && !local;
  const provider = choice.source === "server" && kind === "compatible" ? ref.split("/")[0] : providerInfo(kind).name;
  const detail = subscription ? "Subscription" : local ? "Local" :
    choice.source !== "server" && (kind === "compatible" || kind === "ollama") ? "Remote · May charge" : provider + " API";
  return { name, detail, api, title: name + " · " + detail, ...(effort ? { effort } : {}) };
}

export interface ModelRow {
  id: string;
  label: string;
  group: string;
  detail: string;
  keywords: string;
  api: boolean;
  choice?: ModelChoice;
  level?: ComputeLevel;
  favorite?: boolean;
}

export function modelChoices(config: AiConfig, fixed?: { id: string; label: string; detail: string }) {
  const { settings } = config.getState();
  const favorites = settings.favorites ?? [];
  const models = [...new Map(config.models().filter(m => m.usable).map(m => [config.rowRef(m.ref), m])).values()];
  const rows: ModelRow[] = models.map(choice => {
    const { name, detail, api } = modelText(config, choice);
    const id = config.rowRef(choice.ref);
    const favorite = favorites.includes(id);
    const subscription = providerInfo(choice.kind).viaServer;
    const group = favorite ? "Favorites" : subscription ? "Subscriptions" : api ? "API & other servers" : "Local models";
    return { id, choice, label: name, detail, group, favorite, api,
      keywords: [choice.ref, choice.source === "server" || subscription ? config.executionLocation() : providerInfo(choice.kind).name,
        choice.kind === "chatgpt" ? "Thinking" : "", detail].filter(Boolean).join(" · ") };
  });
  const order = ["Favorites", "Subscriptions", "Local models", "API & other servers"];
  rows.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || favorites.indexOf(a.id) - favorites.indexOf(b.id));
  if (fixed) {
    rows.push({ ...fixed, group: "", api: false, keywords: fixed.label });
    return rows;
  }
  const server = config.serverDefault();
  if (server) {
    const { title, api } = modelText(config, server);
    const afterPlans = rows.findIndex(row => row.group === "API & other servers" || row.group === "Local models");
    rows.splice(afterPlans < 0 ? rows.length : afterPlans, 0, { id: "server", label: "Server default", detail: title, group: "", choice: server, keywords: server.ref, api });
  }
  // The server's synthesized compute=auto never runs the task router.
  const routable = models.filter(m => !providerInfo(m.kind).viaServer);
  if (!config.serverModel() && routable.length && (routable.length > 1 || settings.compute)) {
    const api = routable.some(m => !config.isLocal(m));
    for (const level of Object.keys(routes) as ComputeLevel[]) {
      rows.push({ id: "route-" + level, label: routes[level], group: "Choose per task", detail: api ? "May use API" : "Local",
        keywords: "Automatic routing · " + level, api, level });
    }
  }
  return rows;
}

export function currentChoice(config: AiConfig, rows: ModelRow[]) {
  if (config.followsServer()) return "server";
  const level = config.getState().settings.compute;
  if (level && rows.some(row => row.level === level)) return "route-" + level;
  const active = config.activeModel()?.ref;
  return active ? config.rowRef(active) : undefined;
}
