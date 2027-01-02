// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { ContextBudget, modelDetails, parsePlanModel, runsLocally, type ComputeLevel } from "@based/brain";
import { ollamaHere, ownServer, providerInfo, type AiConfig, type ModelChoice, type ProviderKind } from "./aiConfig.js";

export const routes = { auto: "Auto", low: "Fast", high: "Deep" } as const;
const thinking: Record<string, string> = { low: "Low", auto: "Standard", high: "High" };

/** Runs without a price per token, by the same rule as the cost basis that the run records. */
const free = (config: AiConfig, choice: ModelChoice): boolean => runsLocally(choice.ref, ollamaHere(config, choice));
/**
 * Does a subscription pay for this model? Named accounts only start with a plan login. So does ChatGPT, unless the server
 * says that its sessions may use another service. Claude Code also runs with an account billed by usage, so there only the
 * server's account report proves a plan. Other programs report nothing.
 */
const onSubscription = (config: AiConfig, { kind, account }: ModelChoice): boolean => {
  if (kind !== "chatgpt" && kind !== "claude") return false;
  const reported = config.providers().find(p => p.id === kind)?.subscription;
  return !!account || (kind === "chatgpt" ? reported !== false : reported === true);
};

export function modelPreview(config: AiConfig, choice: ModelChoice): string {
  const session = providerInfo(choice.kind).viaServer;
  const access = session ? onSubscription(config, choice) ? "subscription" : "unknown" : free(config, choice) ? "local" : "api";
  const model = session ? config.planModel(choice)?.id ?? parsePlanModel(choice.model).model ?? "auto" : choice.model;
  const details = modelDetails(choice.kind, model, access);
  const supported = (value: boolean | null) => value === null ? "unknown" : value ? "yes" : "no";
  const price = details.estimate;
  // Based summarizes earlier. Without this the chat's own context display would contradict the model's limit.
  const used = access === "api" ? ContextBudget.knownWindow(model) : undefined;
  const cost = price ? `API estimate per million tokens: ${price.input} USD input, ${price.output} USD output`
    + (price.cachedInput !== undefined ? `, ${price.cachedInput} USD cached input` : "")
    : { api: "API price unknown", subscription: "Subscription", local: "Local", unknown: "Billing unknown" }[access];
  return [
    `Images: ${supported(details.images)}`, `Tools: ${supported(details.tools)}`,
    `Context: ${details.contextTokens?.toLocaleString("en-US") ?? "unknown"}`,
    `Max output: ${details.outputTokens?.toLocaleString("en-US") ?? "unknown"}`,
    used !== undefined && details.contextTokens !== null && used < details.contextTokens && `Based chats use up to ${used.toLocaleString("en-US")}`,
    cost, details.source && `${details.source} (${details.asOf})`,
  ].filter(Boolean).join(" · ");
}

export function modelText(config: AiConfig, choice: ModelChoice) {
  const { kind, model, ref } = choice;
  if (choice.program) {
    const { name, location } = choice.program;
    return { name, detail: location, title: name + " · " + location, api: false };
  }
  const session = providerInfo(kind).viaServer;
  // Ein Abo mit gelesener Liste zeigt das Modell der CLI beim Namen; die Denkstufe steht daneben in ihrer eigenen Wahl.
  const plan = session ? config.planModels(kind) : undefined;
  const picked = plan ? parsePlanModel(model) : undefined;
  const planName = picked ? picked.model ? plan!.models.find(m => m.id === picked.model)?.name ?? picked.model : "Default" : undefined;
  const brand = kind === "chatgpt" ? "ChatGPT" : "Claude";
  const name = planName ? brand + " · " + planName
    : kind === "chatgpt" ? "ChatGPT · " + (thinking[model] ?? model)
    : kind === "claude" ? "Claude" : model;
  const effort = picked?.effort ? config.planModel(choice)?.efforts?.find(e => e.id === picked.effort)?.name ?? picked.effort : undefined;
  const local = free(config, choice);
  // A compatible server on this computer can be a proxy to a paid service.
  const near = !local && kind === "compatible" && config.isLocal(choice);
  const api = !session && !local && !near;
  const provider = choice.source === "server" && kind === "compatible" ? ref.split("/")[0] : providerInfo(kind).name;
  const detail = session ? (onSubscription(config, choice) ? "Subscription" : "Billing unknown")
    : local ? (choice.source === "server" ? "Local · Server" : "Local")
    : near ? "Local · Billing unknown"
    : choice.source !== "server" && ownServer(kind) ? "Remote · May charge" : provider + " API";
  // „Default“ ist nur in der Liste der Modelle eine Antwort. Allein stehend sagt es niemandem etwas (Elijá 26.12.2026: „Claude · Default · Subscription · Default“).
  return { name, detail, api, title: (planName === "Default" ? brand : name) + " · " + detail, ...(effort ? { effort } : {}) };
}

/** Beschriftung am Knopf, wo wenig Platz ist (Home): „ChatGPT“ oder das beim Namen gewählte Modell („GPT-6“), mit Denkstufe „ChatGPT · Standard“, bei Kosten je Aufruf „gpt-5 · OpenAI API“. */
export function shortTitle(config: AiConfig, row: ModelRow, thinking = false): string {
  if (!row.choice) return row.label;
  const { name, api, title } = modelText(config, row.choice);
  if (api || row.choice.program) return title;
  // Liste des Abos gelesen: ein beim Namen gewähltes Modell steht mit diesem da, sonst reicht der Anbieter
  if (providerInfo(row.choice.kind).viaServer && config.planModels(row.choice.kind)) return name.slice(name.indexOf(" · ") + 3) === "Default" ? name.split(" · ")[0]! : name.slice(name.indexOf(" · ") + 3);
  return thinking || row.choice.kind !== "chatgpt" ? name : name.split(" · ")[0]!;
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
  /** Läuft als Sitzung von Codex oder Claude Code. Ob ein Abo sie bezahlt, sagt `detail`. */
  subscription?: boolean;
  /** Steht in der Liste des Anbieters, ist hier aber noch nicht eingetragen: Wählen trägt es ein. */
  catalog?: boolean;
  /** Anbieter ohne Zugang: Wählen führt zum Verbinden. */
  connect?: ProviderKind;
}

/** Abschnitt einer Zeile: ihr Anbieter. So steht jedes Modell bei dem, über den es läuft. Ein Abo nennt er nur mit Beleg (`proven`). */
export function providerGroup(kind: ProviderKind, proven: boolean): string {
  const brand = kind === "chatgpt" ? "ChatGPT" : kind === "claude" ? "Claude" : undefined;
  return brand ? brand + (proven ? " subscription" : "") : providerInfo(kind).name;
}
const KIND_ORDER: ProviderKind[] = ["chatgpt", "claude", "acp", "anthropic", "openai", "google", "mistral", "deepseek", "openrouter", "ollama", "compatible"];

export function modelChoices(config: AiConfig, fixed?: { id: string; label: string; detail: string }, connect = false) {
  const { settings } = config.getState();
  const favorites = settings.favorites ?? [];
  const models = [...new Map(config.models().filter(m => m.usable && (!fixed || !m.program)).map(m => [config.rowRef(m.ref), m])).values()];
  const row = (choice: ModelChoice, catalog: boolean): ModelRow => {
    const { name, detail, api } = modelText(config, choice);
    const id = config.rowRef(choice.ref);
    const favorite = favorites.includes(id);
    const subscription = !choice.program && providerInfo(choice.kind).viaServer === true;
    return { id, choice, label: name, detail, group: favorite ? "Favorites" : providerGroup(choice.kind, onSubscription(config, choice)), favorite, api, subscription, ...(catalog ? { catalog } : {}),
      keywords: [choice.ref, choice.source === "server" || subscription ? config.executionLocation() : providerInfo(choice.kind).name,
        choice.kind === "chatgpt" ? "Thinking" : "", detail].filter(Boolean).join(" · ") };
  };
  // Eingetragene Modelle zuerst, danach, was der Anbieter sonst noch anbietet.
  const rows: ModelRow[] = [...models.map(m => row(m, false)), ...config.catalogModels().filter(m => !models.some(x => x.ref === m.ref)).map(m => row(m, true))];
  const place = (r: ModelRow) => r.group === "Favorites" ? -1 : KIND_ORDER.indexOf(r.choice!.kind);
  rows.sort((a, b) => place(a) - place(b) || favorites.indexOf(a.id) - favorites.indexOf(b.id));
  const more = (): ModelRow[] => connect ? config.unconnected().map(p => ({ id: "connect-" + p.kind, label: p.name, detail: p.step, group: "Not connected", api: false, connect: p.kind, keywords: providerInfo(p.kind).hint })) : [];
  if (fixed) {
    rows.push({ ...fixed, group: "", api: false, keywords: fixed.label });
    return [...rows, ...more()];
  }
  const server = config.serverDefault();
  if (server) {
    const { title, api } = modelText(config, server);
    const afterPlans = rows.findIndex(row => row.group !== "Favorites" && !row.subscription);
    rows.splice(afterPlans < 0 ? rows.length : afterPlans, 0, { id: "server", label: "Server default", detail: title, group: "", choice: server, keywords: server.ref, api });
  }
  // The server's synthesized compute=auto never runs the task router.
  const routable = models.filter(m => !providerInfo(m.kind).viaServer);
  if (!config.serverModel() && routable.length && (routable.length > 1 || settings.compute)) {
    const api = routable.some(m => modelText(config, m).api);
    const detail = api ? "May use API" : routable.every(m => free(config, m)) ? "Local" : "Local · Billing unknown";
    for (const level of Object.keys(routes) as ComputeLevel[]) {
      rows.push({ id: "route-" + level, label: routes[level], group: "Choose per task", detail,
        keywords: "Automatic routing · " + level, api, level });
    }
  }
  return [...rows, ...more()];
}

export function currentChoice(config: AiConfig, rows: ModelRow[]) {
  if (config.followsServer()) return "server";
  const level = config.getState().settings.compute;
  if (level && rows.some(row => row.level === level)) return "route-" + level;
  const active = config.activeModel()?.ref;
  return active ? config.rowRef(active) : undefined;
}

/** Übernimmt eine Zeile als Modell des Chats; `from` ist das bisherige, dessen Denkstufe bleibt. Eines aus der Liste des Anbieters wird mit der Wahl eingetragen. */
export function applyRow(config: AiConfig, row: ModelRow, from: string | undefined) {
  if (row.catalog && !config.addModel(row.id)) return;
  if (row.level) config.setCompute(row.level);
  else if (row.id === "server") config.followServer();
  else {
    const active = config.activeModel();
    config.setModel(config.keepThinking(row.id, from, active?.account), active && row.id.startsWith(active.kind + "/") ? active.account : undefined);
  }
}
