// BSD-159: KI-Anbieter des Nutzers (BYOK). Was nicht geheim ist (Server-Adresse, Modell-Liste, gewähltes Modell,
// Permission) liegt im localStorage; API-Schlüssel ausschließlich in der verschlüsselten Ablage (shell/secrets.ts) –
// nie im Klartext im localStorage, nie in Logs, nie im Worker. Hier wird nichts ins Netz geschickt: die Engines
// rufen den eingestellten Anbieter erst auf, wenn der Nutzer eine Nachricht sendet.
// Modellnamen sind nicht fest verdrahtet: der Nutzer trägt die Modelle seines Anbieters ein.
// BSD-257: „ChatGPT“ ist kein API-Anbieter: Based nutzt den Login der offiziellen Codex-CLI auf dem based-server
// (ACP-Sitzung, BSD-223). Kein Schlüssel, kein OAuth-Client, nichts Geheimes im Browser. Modelle und Denkstufen
// eines Abos meldet die CLI selbst (`planModels`); bis die Liste da ist, gelten die Stufen Low/Auto/High (BSD-242).
import { workspaceKey } from "../shell/localWorkspace.js";
import {
  AnthropicProvider, CHATGPT_MODELS, checkRunModel, CLAUDE_PLAN_MODELS, claudePlanAgent, CodexChatEngine, CodingClient, isComputeLevel, isLoopback, ModelEngine, OLLAMA_BASE_URL, OpenAIProvider, RedactingEngine, RedactingProvider, parsePlanModel, planModelBase, planModelValue, planSessionChoice, routeModel,
  type AIProvider, type ChatEngine, type ComputeLevel, type PermissionMode, type PlanEffort, type PlanModel, type PlanModels, type Redactor, type RouteDecision, type RouteTask, type ToolHost, type ToolPolicy,
  type SessionRun,
} from "@based/brain";
import { ProgramSessions, programChoices, type ProgramHost } from "./cliPrograms.js";
import { serverProvider } from "../ai/serverProvider.js";
import { ServerRuntime, serverRuntime } from "./serverRuntime.js";
import { privacyMask } from "../brain/mask.js";
import type { SecretStore } from "../shell/secrets.js";
import { KEY_NEEDS_HTTPS, keyNeedsHttps, loadModels, modelServer, needsFreshKey } from "./modelCatalog.js";
import { sessionRunAt } from "../tasks/runClaims.js";
import { localServer } from "../desktop/localServer.js";
import { shareableModel, sharedAccounts, type SharedAccountsClient, type SharedModel } from "../connections/shared.js";
import { secretVault, syncConfig } from "../shell/storage.js";

export type ProviderKind = "acp" | "anthropic" | "openai" | "google" | "mistral" | "deepseek" | "ollama" | "compatible" | "chatgpt" | "claude" | "openrouter";

export interface ProviderInfo {
  kind: ProviderKind;
  name: string;
  hint: string;
  defaultBaseURL: string;
  /** Ohne Schlüssel nicht nutzbar. */
  needsKey: boolean;
  /** Der Schlüssel ist freiwillig (lokale/eigene Server). */
  optionalKey?: boolean;
  /** Läuft über den verbundenen based-server (ChatGPT über Codex), nicht über eine Anbieter-Adresse. */
  viaServer?: boolean;
  modelsPlaceholder: string;
}

export const PROVIDERS: readonly ProviderInfo[] = [
  { kind: "anthropic", name: "Anthropic", hint: "Claude models with your own API key", defaultBaseURL: "https://api.anthropic.com", needsKey: true, modelsPlaceholder: "Model ids from your Anthropic console, comma-separated" },
  { kind: "openai", name: "OpenAI", hint: "GPT models with your own API key", defaultBaseURL: "https://api.openai.com/v1", needsKey: true, modelsPlaceholder: "Model ids from your OpenAI account, comma-separated" },
  // Dieselben Kennungen und Adressen wie am Server (apps/server/src/agent-engine.ts, KEY_PROVIDERS): ein Agent mit „mistral/…“ läuft an beiden Orten.
  { kind: "google", name: "Google Gemini", hint: "Gemini models with your own API key", defaultBaseURL: "https://generativelanguage.googleapis.com/v1beta/openai", needsKey: true, modelsPlaceholder: "Model ids from Google AI Studio, comma-separated" },
  { kind: "mistral", name: "Mistral", hint: "Mistral models with your own API key", defaultBaseURL: "https://api.mistral.ai/v1", needsKey: true, modelsPlaceholder: "Model ids from your Mistral account, comma-separated" },
  { kind: "deepseek", name: "DeepSeek", hint: "DeepSeek models with your own API key. Stores data in China.", defaultBaseURL: "https://api.deepseek.com/v1", needsKey: true, modelsPlaceholder: "Model ids from your DeepSeek account, comma-separated" },
  { kind: "ollama", name: "Ollama", hint: "Models on an Ollama server. In a browser, allow this address in OLLAMA_ORIGINS.", defaultBaseURL: OLLAMA_BASE_URL, needsKey: false, modelsPlaceholder: "Names from “ollama list”, comma-separated" },
  { kind: "chatgpt", name: "ChatGPT", hint: "Your ChatGPT plan through Codex, on your Mac or Based server", defaultBaseURL: "", needsKey: false, viaServer: true, modelsPlaceholder: "" },
  { kind: "claude", name: "Claude plan", hint: "Your Claude plan through Claude Code, on your Mac or Based server", defaultBaseURL: "", needsKey: false, viaServer: true, modelsPlaceholder: "" },
  { kind: "openrouter", name: "OpenRouter", hint: "Claude, GPT, Gemini and more through one OpenRouter account", defaultBaseURL: "https://openrouter.ai/api/v1", needsKey: true, modelsPlaceholder: "Model ids from openrouter.ai/models, comma-separated" },
  { kind: "compatible", name: "OpenAI-compatible server", hint: "LM Studio, OpenRouter, vLLM or any server with a /chat/completions endpoint", defaultBaseURL: "", needsKey: false, optionalKey: true, modelsPlaceholder: "Model ids your server offers, comma-separated" },
];

const syncServer = (): { url: string; token: string } | undefined => { const c = syncConfig.get(); return c?.url ? { url: c.url, token: c.token } : undefined; };

const accessOf = (server: { url: string; token: string } | undefined) => JSON.stringify([server?.url ?? "", server?.token ?? ""]);

const programInfo: ProviderInfo = { kind: "acp", name: "Agent programs", hint: "Installed CLI agents", defaultBaseURL: "", needsKey: false, viaServer: true, modelsPlaceholder: "" };
export const providerInfo = (kind: ProviderKind): ProviderInfo => kind === "acp" ? programInfo : PROVIDERS.find((p) => p.kind === kind)!;
/** Kinds that run the user's own model server. Any other kind at a local address is a proxy to a paid service. */
export const ownServer = (kind: ProviderKind): boolean => kind === "ollama" || kind === "compatible";
/** Ollama on the computer that answers: this device, or the server by its own statement. No other address proves free use. */
export const ollamaHere = (config: Pick<AiConfig, "isLocal" | "providers">, choice: ModelChoice): boolean => choice.kind === "ollama"
  && (choice.source === "server" ? config.providers().some((p) => p.id === "ollama" && p.local === true) : config.isLocal(choice));

export interface ProviderSettings {
  baseURL: string;
  models: string[];
}

export interface AiSettings {
  v: 1;
  providers: Record<ProviderKind, ProviderSettings>;
  /** Gewähltes Modell als „<anbieter>/<modell>“. */
  model?: string;
  account?: string;
  /** Old installations also saved automatic adoptions as model. Only new explicit choices pin a plan. */
  pinnedPlan?: true;
  pinnedDevice?: true;
  pinnedServer?: true;
  favorites?: string[];
  /** Keep the previous local task default independent of subsequent chat choices. */
  taskDefault?: string;
  disabledPlans?: string[];
  permission: PermissionMode;
  /** BSD-245: Modus vor dem Plan-Modus. */
  planReturn?: PermissionMode;
  /** BSD-242: Low/Auto/High wählt das Modell je Aufgabe (packages/brain routeModel); ohne: das gewählte Modell. */
  compute?: ComputeLevel;
}

export interface ModelChoice {
  program?: { name: string; location: string; source: ProgramHost["source"] };
  account?: string;
  source?: "plan" | "server";
  ref: string;
  kind: ProviderKind;
  model: string;
  /** Schlüssel vorhanden (oder keiner nötig) und Adresse gesetzt. */
  usable: boolean;
}

export interface AiState {
  settings: AiSettings;
  /** Für welche Anbieter ein Schlüssel abgelegt ist (nur das – nie der Schlüssel selbst). */
  hasKey: Record<ProviderKind, boolean>;
  loaded: boolean;
  /** Die Ablage der Schlüssel ließ sich nicht lesen: „kein Schlüssel“ wäre dann geraten. */
  keysUnreadable?: boolean;
}

const STORAGE_KEY = workspaceKey("based.ai.models");
/** Zuletzt gelesene Modelllisten der Abos (je Server), damit die Auswahl ohne Warten steht. Nichts Geheimes. */
const PLAN_MODELS_KEY = workspaceKey("based.ai.planModels");
const PLAN_MODELS_TTL = 30 * 60_000;
export type PlanKind = "chatgpt" | "claude";
const PLAN_AGENT: Record<PlanKind, string> = { chatgpt: "codex", claude: "claude" };
const isPlanKind = (kind: string): kind is PlanKind => kind === "chatgpt" || kind === "claude";

function readPlanModels(raw: unknown, server: string | undefined): Partial<Record<PlanKind, PlanModels>> {
  const r = raw as { server?: unknown; lists?: Partial<Record<PlanKind, PlanModels>> } | null;
  if (!r || typeof r !== "object" || r.server !== (server ?? "") || !r.lists || typeof r.lists !== "object") return {};
  const out: Partial<Record<PlanKind, PlanModels>> = {};
  for (const kind of ["chatgpt", "claude"] as const) {
    const list = r.lists[kind];
    if (list && Array.isArray(list.models) && list.models.every((m) => m && typeof m.id === "string" && typeof m.name === "string")) out[kind] = list;
  }
  return out;
}
/** Zuletzt gelesene Modelllisten der Anbieter mit Schlüssel oder eigener Adresse (nur Modellnamen, je Adresse). */
const CATALOG_KEY = workspaceKey("based.ai.catalog");
const CATALOG_TTL = 30 * 60_000;
const CATALOG_TIMEOUT = 8_000;
interface ModelCatalog { server: string; at: number; models: string[] }
/** Was an einer OpenAI-Adresse kein Chat-Modell ist (Bilder, Sprache, Einbettungen …), gehört nicht in die Auswahl. */
const NOT_CHAT = /embed|whisper|tts|dall-e|moderation|audio|realtime|image|transcribe|davinci|babbage|sora|computer-use/i;

function readCatalogs(raw: unknown): Partial<Record<ProviderKind, ModelCatalog>> {
  const out: Partial<Record<ProviderKind, ModelCatalog>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [kind, value] of Object.entries(raw as Record<string, Partial<ModelCatalog> | null>)) {
    if (!PROVIDERS.some((p) => p.kind === kind && !p.viaServer) || !value || typeof value.server !== "string" || typeof value.at !== "number") continue;
    if (Array.isArray(value.models) && value.models.every((m) => typeof m === "string")) out[kind as ProviderKind] = { server: value.server, at: value.at, models: value.models };
  }
  return out;
}

const KINDS: ProviderKind[] = ["anthropic", "openai", "google", "mistral", "deepseek", "ollama", "chatgpt", "claude", "openrouter", "compatible"];
const secretName = (kind: ProviderKind) => "ai:" + kind;

export const emptySettings = (): AiSettings => ({
  v: 1,
  providers: Object.fromEntries([...KINDS, "acp" as const].map((k) => [k, { baseURL: providerInfo(k).defaultBaseURL, models: [] }])) as unknown as Record<ProviderKind, ProviderSettings>,
  permission: "askEdits",
});

/** „a, b\nc“ → ["a", "b", "c"] (ohne Doppelte). */
export function parseModelList(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter((s) => s !== ""))];
}

export function splitModelRef(ref: string): { kind: ProviderKind; model: string } | undefined {
  const i = ref.indexOf("/");
  if (i <= 0) return undefined;
  const kind = ref.slice(0, i) as ProviderKind;
  return KINDS.includes(kind) && ref.length > i + 1 ? { kind, model: ref.slice(i + 1) } : undefined;
}

function sanitize(raw: unknown): AiSettings {
  const out = emptySettings();
  if (raw === null || typeof raw !== "object") return out;
  const r = raw as Partial<AiSettings>;
  for (const k of KINDS) {
    const p = r.providers?.[k];
    if (!p || typeof p !== "object") continue;
    if (typeof p.baseURL === "string") out.providers[k].baseURL = p.baseURL;
    if (Array.isArray(p.models)) out.providers[k].models = p.models.filter((m): m is string => typeof m === "string" && m !== "" && (k !== "chatgpt" || isComputeLevel(m)) && (k !== "claude" || CLAUDE_PLAN_MODELS.includes(m)));
  }
  if (typeof r.model === "string") out.model = r.model;
  if (typeof r.account === "string" && /^[a-f0-9-]{36}$/.test(r.account) && /^(chatgpt|claude)\//.test(out.model ?? "")) out.account = r.account;
  if (typeof r.taskDefault === "string" && (r.taskDefault === "server" || r.taskDefault.includes("/"))) out.taskDefault = r.taskDefault;
  if (Array.isArray(r.favorites)) out.favorites = [...new Set(r.favorites.filter(id => typeof id === "string" && id.includes("/")))];
  if (Array.isArray(r.disabledPlans)) out.disabledPlans = r.disabledPlans.filter(id => id === "chatgpt" || id === "claude");
  if (r.permission === "ask" || r.permission === "askEdits" || r.permission === "free" || r.permission === "plan") out.permission = r.permission;
  if (r.planReturn === "ask" || r.planReturn === "askEdits" || r.planReturn === "free") out.planReturn = r.planReturn;
  if (isComputeLevel(r.compute)) out.compute = r.compute;
  else if (out.model && (/^chatgpt\/(low|high)$/.test(out.model) ||
    (r.pinnedPlan && /^(claude|chatgpt)\/./.test(out.model)))) out.pinnedPlan = true;
  else if (r.pinnedServer && out.model) out.pinnedServer = true;
  else if (r.pinnedDevice && out.model && splitModelRef(out.model)) out.pinnedDevice = true;
  return out;
}

function parsed(text: string | null): AiSettings | undefined {
  if (!text) return undefined;
  try { return sanitize(JSON.parse(text)); } catch { return undefined; }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Was nur zusammen gilt: welches Modell antwortet, und der Modus samt dem, zu dem „Plan first“ zurückkehrt. */
const TOGETHER: readonly (readonly (keyof AiSettings)[])[] = [["model", "account", "compute", "pinnedPlan", "pinnedServer", "pinnedDevice"], ["permission", "planReturn"], ["taskDefault"], ["favorites"], ["disabledPlans"]];

/** Trägt in `stored`, was ein anderes Fenster inzwischen gespeichert hat, nur das ein, was hier von `before` zu `next` geändert wurde. */
function mergeChanges(stored: AiSettings, before: AiSettings, next: AiSettings): AiSettings {
  const out: Record<string, unknown> = { ...stored };
  for (const keys of TOGETHER) {
    if (keys.every((k) => same(before[k], next[k]))) continue;
    for (const k of keys) {
      if (next[k] === undefined) delete out[k];
      else out[k] = next[k];
    }
  }
  const providers = { ...stored.providers };
  for (const k of KINDS) {
    const was = before.providers[k], is = next.providers[k];
    providers[k] = { ...providers[k], ...(is.baseURL === was.baseURL ? {} : { baseURL: is.baseURL }), ...(same(is.models, was.models) ? {} : { models: is.models }) };
  }
  return { ...out, providers } as AiSettings;
}

export interface AiConfigOptions {
  programHosts?: () => ProgramHost[];
  /** A workspace server selects the default at run time. The Mac sidecar is a direct device provider. */
  automaticServer?: () => boolean;
  runtime?: () => ServerRuntime;
  /** Schlüssel, die am Based-Server für alle Geräte liegen. */
  shared?: () => SharedAccountsClient;
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined;
  secrets?: () => SecretStore;
  /** Verbundener based-server (für ChatGPT über Codex); Standard: Einstellungen → Sync & server. */
  server?: () => { url: string; token: string } | undefined;
  /** Schwärzt, was an ein Modell außer Haus geht; `undefined` = ausgeschaltet. */
  mask?: () => Promise<Redactor | undefined>;
}

/** Was eine Engine außer dem Modell braucht. */
export interface EngineOptions {
  tools?: ToolHost | undefined;
  policy?: ToolPolicy | undefined;
  system?: string | undefined;
  maxSteps?: number | undefined;
  maxTokensPerReply?: number | undefined;
  /** Chat bzw. Auftrag: Folge-Turns nutzen dieselbe Codex-Sitzung. */
  key?: string | undefined;
  /** Chat des Menschen: eine Sitzung über das Abo bekommt die Verbindungen, die am Server liegen. */
  connections?: boolean | undefined;
  /** Lauf, für den diese App arbeitet: eine Sitzung über das Abo bekommt danach ihre Werkzeuge vom Server. */
  run?: SessionRun | undefined;
  fetch?: typeof globalThis.fetch | undefined;
  /** Der Server ist mitten in der Antwort weg (`true`) oder wieder da (`false`). */
  onReconnect?: ((waiting: boolean) => void) | undefined;
  wrapProvider?: ((p: AIProvider) => AIProvider) | undefined;
  /** Der Aufrufer hat selbst entschieden, was geschwärzt wird (Chat-Turn: je Nachricht wählbar). Sonst gilt die Einstellung. */
  ownMask?: boolean | undefined;
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export class AiConfig {
  private state: AiState;
  private listeners = new Set<() => void>();
  private readonly storage: Pick<Storage, "getItem" | "setItem"> | undefined;
  private readonly secretStore: () => SecretStore;
  private readonly server: () => { url: string; token: string } | undefined;
  /** Chat → Codex-Sitzung auf dem Server (nur für diese Seite; nach Neuladen beginnt eine neue mit Transkript). */
  private readonly codexSessions = new Map<string, string>();
  private planLists: Partial<Record<PlanKind, PlanModels>> = {};
  // Named subscriptions live in memory only. A task draft and a chat can have different accounts.
  private accountLists = new Map<string, PlanModels>();
  private planLoads = new Map<PlanKind, { access: string; load: Promise<void> }>();
  /** Zu welchem Server und welcher Anmeldung `planLists` gehört. */
  private planAccess: string;
  private catalogs: Partial<Record<ProviderKind, ModelCatalog>> = {};
  private catalogLoads = new Map<ProviderKind, Promise<void>>();
  /** Wächst mit jedem neuen Schlüssel: eine Liste, die noch mit dem alten geholt wird, zählt nicht mehr. */
  private readonly keyEpoch = new Map<ProviderKind, number>();

  private readonly automaticServer: AiConfigOptions["automaticServer"];
  private snapshot: AiState | undefined;
  private get explicitPlan() {
    return this.state.settings.pinnedPlan ? this.state.settings.model : undefined;
  }
  readonly programHosts: () => ProgramHost[];
  private readonly programSessions = new ProgramSessions();
  private readonly runtime: AiConfigOptions["runtime"];
  private readonly shared: AiConfigOptions["shared"];
  private readonly privacy: AiConfigOptions["mask"];

  constructor(opts: AiConfigOptions = {}) {
    this.runtime = opts.runtime;
    this.programHosts = opts.programHosts ?? (() => {
      const server = this.server(), runtime = this.runtime?.();
      return server && runtime ? [{ ...server, runtime, source: this.automaticServer?.() === false ? "local" : "server" }] : [];
    });
    this.shared = opts.shared;
    this.privacy = opts.mask;
    this.automaticServer = opts.automaticServer;
    this.storage = "storage" in opts ? opts.storage : browserStorage();
    this.secretStore = opts.secrets ?? secretVault;
    this.server = opts.server ?? syncServer;
    this.planAccess = accessOf(this.server());
    let raw: unknown;
    try {
      raw = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? this.storage?.getItem(workspaceKey("based.ai")) ?? "null");
    } catch {
      raw = undefined;
    }
    try {
      this.planLists = readPlanModels(JSON.parse(this.storage?.getItem(PLAN_MODELS_KEY) ?? "null"), this.server()?.url);
    } catch {
      this.planLists = {};
    }
    try {
      this.catalogs = readCatalogs(JSON.parse(this.storage?.getItem(CATALOG_KEY) ?? "null"));
    } catch {
      this.catalogs = {};
    }
    this.state = { settings: sanitize(raw), hasKey: { acp: false, anthropic: false, openai: false, google: false, mistral: false, deepseek: false, ollama: false, chatgpt: false, claude: false, openrouter: false, compatible: false }, loaded: false };
    // Ein anderes Fenster hat die Einstellungen geändert: übernehmen. Sonst schriebe die nächste Änderung hier den alten
    // Stand darüber (C03-9).
    globalThis.addEventListener?.("storage", (e: Event) => {
      const { key, newValue, storageArea } = e as StorageEvent;
      if (key !== STORAGE_KEY || !newValue || (storageArea && storageArea !== this.storage)) return;
      // Die Meldung kann älter sein als das, was dieses Fenster inzwischen selbst gespeichert hat: Es gilt, was in der Ablage steht.
      const next = this.storedSettings() ?? parsed(newValue);
      if (!next) return;
      this.unsaved = false;
      this.set({ settings: next });
      void this.load();
    });
  }

  /** Expose automatic routing until a model is pinned. Do not persist a server decision as a device setting. */
  getState = (): AiState => {
    if (this.snapshot) return this.snapshot;
    const followsServer = this.automaticServer?.() && !this.explicitPlan && !this.state.settings.pinnedServer && this.activeModel()?.source;
    this.snapshot = followsServer
      ? { ...this.state, settings: { ...this.state.settings, compute: "auto" } }
      : this.state;
    return this.snapshot;
  };

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<AiState>) {
    this.state = { ...this.state, ...patch };
    this.snapshot = undefined;
    for (const fn of this.listeners) fn();
  }

  /** Die letzte Änderung ließ sich nicht ablegen: Dann ist der Stand hier neuer als der in der Ablage. */
  private unsaved = false;

  private storedSettings(): AiSettings | undefined {
    try { return parsed(this.storage?.getItem(STORAGE_KEY) ?? null); } catch { return undefined; }
  }

  /** `strict`: scheitert das Speichern, wirft es, statt nur für diese Sitzung zu gelten. `false`: Es gilt nur für diese Sitzung. */
  private save(changed: AiSettings, hasKey = this.state.hasKey, strict = false, whole?: ProviderKind): boolean {
    const stored = this.unsaved ? undefined : this.storedSettings();
    const settings = stored ? mergeChanges(stored, this.state.settings, changed) : changed;
    // Ein neuer Schlüssel gehört zu genau dieser Adresse, nicht zu einer, die ein anderes Fenster eben gespeichert hat.
    if (whole) settings.providers[whole] = changed.providers[whole];
    let kept = !!this.storage;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
      this.unsaved = false;
    } catch (e) {
      // nur für diese Sitzung
      if (strict) throw e;
      kept = false;
      this.unsaved = true;
    }
    this.set({ settings, hasKey });
    return kept;
  }

  /** Aus der verschlüsselten Ablage lesen, für welche Anbieter ein Schlüssel da ist. */
  async load(): Promise<void> {
    const previous = this.state.hasKey;
    const hasKey = { ...previous };
    let unreadable = false;
    for (const k of KINDS) {
      if (providerInfo(k).viaServer) continue;
      try { hasKey[k] = await this.secretStore().hasSecret(secretName(k)); }
      catch { hasKey[k] = false; unreadable = true; }
    }
    // An edit that finished during this read takes precedence.
    for (const k of KINDS) if (previous[k] !== this.state.hasKey[k]) hasKey[k] = this.state.hasKey[k];
    this.set({ hasKey, loaded: true, ...(unreadable || this.state.keysUnreadable ? { keysUnreadable: unreadable } : {}) });
  }

  /** Der am Server abgelegte Zugang dieses Anbieters (nie der Schlüssel). */
  sharedKey(kind: ProviderKind): SharedModel | undefined { return this.shared?.().model(kind); }
  /** Lässt sich der Schlüssel dieses Anbieters von hier aus am Server ablegen? */
  canShareKey(kind: ProviderKind, baseURL: string): boolean { return Boolean(this.shared?.().canShare()) && shareableModel(kind, baseURL); }

  /**
   * Schlüssel und Modelle auch am Server ablegen: für die anderen Geräte und die Agenten dort. Ohne `enteredKey` gilt
   * der auf diesem Gerät, sonst behält der Server seinen.
   */
  async shareKey(kind: ProviderKind, provider: ProviderSettings = this.state.settings.providers[kind], enteredKey = ""): Promise<void> {
    if (!this.canShareKey(kind, provider.baseURL)) throw new Error("This key can only be used on this device.");
    const key = enteredKey.trim() || (this.state.hasKey[kind] ? await this.key(kind) : undefined);
    if ((key || this.sharedKey(kind)) && keyNeedsHttps(provider.baseURL)) throw new Error(KEY_NEEDS_HTTPS);
    // Ein Server ohne Schlüssel (OpenAI-kompatibel) braucht trotzdem einen Eintrag.
    const none = !key && !providerInfo(kind).needsKey && !this.sharedKey(kind) ? "none" : undefined;
    await this.shared!().putModel(kind, { key: key ?? none, baseURL: provider.baseURL, models: provider.models });
    await this.refreshProviders();
  }

  async unshareKey(kind: ProviderKind): Promise<void> {
    await this.shared?.().removeModel(kind);
    await this.refreshProviders();
  }

  /** Modelle mit einem Schlüssel aus der App, die der Server für dieses Gerät aufruft. */
  private sharedModels(): ModelChoice[] {
    return this.providers().filter((p) => p.shared && p.ready && KINDS.includes(p.id as ProviderKind)).flatMap((p) =>
      (p.models ?? []).map((model): ModelChoice => ({ ref: `${p.id}/${model}`, kind: p.id as ProviderKind, model, source: "server", usable: true })));
  }
  private isShared(ref: string | undefined) { return ref !== undefined && this.sharedModels().some((m) => m.ref === ref); }

  /** Save the key first. A vault failure must not leave a newly configured endpoint using the old key. */
  async saveProvider(kind: ProviderKind, provider: ProviderSettings, enteredKey: string): Promise<boolean> {
    const info = providerInfo(kind);
    const baseURL = modelServer(provider.baseURL);
    const models = parseModelList(provider.models.join(","));
    const key = enteredKey.trim();
    const saved = this.state.hasKey[kind];
    if (!baseURL || !models.length || info.viaServer) throw new Error("Choose an API server and model.");
    if (!key && ((info.needsKey && !saved) || needsFreshKey(this.state.settings.providers[kind].baseURL, baseURL, saved))) {
      throw new Error("Enter an API key for this endpoint.");
    }
    if ((key || saved) && kind !== "ollama" && keyNeedsHttps(baseURL)) throw new Error(KEY_NEEDS_HTTPS);
    // Zieht der Zugang um, gehören Adresse und Schlüssel zusammen: Bleibt nach einem Neustart die alte Adresse stehen,
    // bekäme sie den neuen Schlüssel. Scheitert das Speichern der Adresse, kommt deshalb der alte Schlüssel zurück.
    const moves = !!key && modelServer(this.state.settings.providers[kind].baseURL) !== baseURL;
    const before = moves && saved ? await this.secretStore().getSecret(secretName(kind)) : undefined;
    if (key) { await this.secretStore().setSecret(secretName(kind), key); this.dropCatalog(kind); }
    const keep = async (next: AiSettings) => {
      try { return this.save(next, hasKey, moves, key ? kind : undefined); }
      catch (e) { await this.secretStore().setSecret(secretName(kind), before); throw e; }
    };
    const current = this.state.settings;
    const hasKey = key ? { ...this.state.hasKey, [kind]: true } : this.state.hasKey;
    const settings = { ...current, providers: { ...current.providers, [kind]: { baseURL, models } } };
    const chosen = current.model ? splitModelRef(current.model) : undefined;
    // Fest gewählt und mit diesem Schlüssel wieder zu benutzen: Die Wahl bleibt.
    if (this.explicitPlan || current.pinnedServer || current.model?.startsWith("acp/") || (chosen?.kind === kind && models.includes(chosen.model))) return keep(settings);
    const selected = this.localChoice();
    if (!selected || selected.kind === kind && !models.includes(selected.model)) {
      settings.model = kind + "/" + models[0];
      delete settings.compute;
    } else if (current.model !== selected.ref) settings.model = selected.ref;
    return keep(settings);
  }

  setProvider(kind: ProviderKind, patch: Partial<ProviderSettings>) {
    const s = this.state.settings;
    const next: AiSettings = { ...s, providers: { ...s.providers, [kind]: { ...s.providers[kind], ...patch } } };
    // Ein gewähltes Modell, das es nicht mehr gibt, abwählen.
    if ((kind === "chatgpt" || kind === "claude") && patch.models) {
      const others = (s.disabledPlans ?? []).filter(id => id !== kind);
      next.disabledPlans = patch.models.length ? others : [...others, kind];
    }
    const chosen = next.model ? splitModelRef(next.model) : undefined;
    // Bei einem Abo ist die Liste nur „an“ oder „aus“: seine Modelle meldet die CLI.
    const gone = isPlanKind(kind) ? next.providers[kind].models.length === 0 : chosen !== undefined && !next.providers[kind].models.includes(chosen.model);
    if (!next.pinnedServer && chosen && chosen.kind === kind && gone) {
      delete next.model;
      delete next.account;
      delete next.pinnedPlan;
      delete next.pinnedDevice;
    }
    this.save(next);
  }

  /** Schlüssel verschlüsselt ablegen (`undefined`/leer: entfernen). */
  async setKey(kind: ProviderKind, key: string | undefined): Promise<void> {
    const value = key?.trim() || undefined;
    await this.secretStore().setSecret(secretName(kind), value);
    this.dropCatalog(kind);
    this.set({ hasKey: { ...this.state.hasKey, [kind]: value !== undefined } });
  }

  /** Ein anderer Schlüssel hat andere Modelle: die gemerkte Liste des alten nicht weiter zeigen, auch keine, die gerade noch kommt. */
  private dropCatalog(kind: ProviderKind) {
    this.keyEpoch.set(kind, (this.keyEpoch.get(kind) ?? 0) + 1);
    this.catalogLoads.delete(kind);
    if (!this.catalogs[kind]) return;
    const { [kind]: _old, ...rest } = this.catalogs;
    this.catalogs = rest;
    try { this.storage?.setItem(CATALOG_KEY, JSON.stringify(this.catalogs)); } catch { /* nur für diese Sitzung */ }
  }

  /** Der Schlüssel selbst – nur für den Aufruf des Anbieters, nie anzeigen oder protokollieren. */
  async key(kind: ProviderKind): Promise<string | undefined> {
    try {
      return await this.secretStore().getSecret(secretName(kind));
    } catch {
      return undefined;
    }
  }

  private readonly lastSubscription = new Map<string,string>();
  private rememberPlan(key:string|undefined,ref:string) {
    if(!key)return;
    const before=this.lastSubscription.get(key);
    if(before && before!==ref)this.resetSessions(key);
    this.lastSubscription.set(key,ref);
  }
  resetSessions(chatID: string) {
    this.programSessions.reset(chatID);
    // The chosen turn was saved outside any ongoing CLI session. Rebuild from history next time.
    for (const key of this.codexSessions.keys()) {
      if (!key.startsWith(chatID + "\n") && !key.startsWith("claude\n" + chatID + "\n")) continue;
      const id = this.codexSessions.get(key)!;
      this.codexSessions.delete(key);
      // Sonst bliebe sie am Server offen und zählte gegen dessen Obergrenze.
      void this.codingClient()?.close(id).catch(() => undefined);
    }
  }

  toggleFavorite(ref: string) {
    const current = this.state.settings;
    const ids = current.favorites ?? [];
    this.save({ ...current, favorites: ids.includes(ref) ? ids.filter(id => id !== ref) : [...ids, ref] });
  }

  private approvedDefault?: string;

  executionLocation() {
    return this.automaticServer?.() === false ? "This Mac" : "Your server";
  }

  needsApproval() {
    const active = this.activeModel();
    // Einen Schlüssel aus der eigenen App hat der Mensch selbst dort abgelegt.
    if (this.isShared(active?.ref)) return false;
    return active?.source === "server" && !this.state.settings.pinnedServer && active.ref !== this.approvedDefault;
  }

  followServer() {
    this.approvedDefault = this.serverDefault()?.ref;
    // Wer den Standard des Servers wählt, schaltet dessen Abo damit wieder ein.
    const plan = this.offDefault(), s = this.state.settings;
    if (plan) this.save({ ...s, disabledPlans: (s.disabledPlans ?? []).filter((id) => id !== plan) });
    this.setModel(undefined);
  }

  /** Der Standard des Servers ist ein Abo, das hier ausgeschaltet wurde. */
  private offDefault(): string | undefined {
    const ref = this.runtime?.().serverModel()?.ref;
    return ref ? this.state.settings.disabledPlans?.find((id) => ref.startsWith(id + "/")) : undefined;
  }

  serverDefault() { return this.serverChoice(this.runtime?.().serverModel()); }

  followsServer() {
    const { pinnedPlan, pinnedDevice, pinnedServer } = this.state.settings;
    return !pinnedPlan && !pinnedDevice && !pinnedServer && !!this.activeModel()?.source;
  }

  /** Preserve the pre-existing fallback for unassigned local runs. Never write chat changes to agent records. */
  private chatSettings(): AiSettings {
    const next = { ...this.state.settings };
    if (!next.taskDefault) {
      const previous = this.followsServer() ? "server" : this.activeModel()?.ref ?? next.model;
      if (previous) next.taskDefault = previous;
    }
    return next;
  }

  taskModel(ref?: string, account?: string): ModelChoice | undefined {
    const choice = this.taskChoice(ref);
    return account && choice && isPlanKind(choice.kind) ? { ...choice, account } : choice;
  }

  private taskChoice(ref?: string) {
    if (ref) return this.withChoice(this.models().find(m => m.usable && (this.rowRef(m.ref) === this.rowRef(ref) || (!splitModelRef(ref) && m.model === ref))), ref) ?? this.planFallback(this.models(), ref);
    const saved = this.state.settings.taskDefault;
    if (!saved) return this.activeModel();
    if (saved === "server") return this.serverDefault();
    return this.withChoice(this.models().find(m => m.usable && this.rowRef(m.ref) === this.rowRef(saved)), saved) ?? this.planFallback(this.models(), saved);
  }

  /**
   * Eine ausdrückliche Abo-Wahl gilt, solange das Abo bereit ist, auch wenn die Modellliste der CLI hier (noch) fehlt:
   * gewählt auf einem anderen Gerät oder vor dem Laden. Ein Modell, das die CLI nicht kennt, fängt die Sitzung ab.
   */
  private planFallback(rows: readonly ModelChoice[], ref: string): ModelChoice | undefined {
    const c = splitModelRef(ref);
    return c && isPlanKind(c.kind) ? this.withChoice(rows.find((m) => m.usable && m.kind === c.kind), ref) : undefined;
  }

  /** Ein bestimmtes Modell wählen – schaltet Low/Auto/High aus (genaue Wahl gewinnt immer). */
  setModel(ref: string | undefined, account?: string) {
    const next = this.chatSettings();
    if (account && ref && /^(chatgpt|claude)\//.test(ref)) next.account = account;
    else delete next.account;
    if (ref !== undefined) this.approvedDefault = undefined;
    if (ref && /^(chatgpt|claude)\//.test(ref)) next.pinnedPlan = true;
    else delete next.pinnedPlan;
    const device = ref && !next.pinnedPlan && this.deviceModels().find(m => m.ref === ref && (m.usable || !this.isShared(ref)));
    if (device && (this.isLocal(device) || this.runtime?.().serverModel()?.ref !== ref)) next.pinnedDevice = true;
    else delete next.pinnedDevice;
    if (ref && !next.pinnedDevice && !next.pinnedPlan && (this.runtime?.().serverModel()?.ref === ref || this.isShared(ref))) next.pinnedServer = true;
    else delete next.pinnedServer;
    if (ref) next.model = ref;
    else delete next.model;
    delete next.compute;
    this.save(next);
  }

  /** BSD-242: Low/Auto/High einschalten (`undefined` = wieder das gewählte Modell). */
  setCompute(level: ComputeLevel | undefined) {
    const next = this.chatSettings();
    if (level) { delete next.account; delete next.pinnedServer; delete next.pinnedPlan; delete next.pinnedDevice; }
    if (level && next.model?.startsWith("acp/")) delete next.model;
    if (level) next.compute = level;
    else delete next.compute;
    this.save(next);
  }

  /**
   * BSD-242: Modell für eine Aufgabe. Mit Low/Auto/High nach `routeModel` (Anbieter des gewählten Modells zuerst),
   * sonst das gewählte Modell. ChatGPT (Codex) hat eigene Stufen und bleibt außen vor.
   */
  modelFor(task: RouteTask, opts: { forceLow?: boolean } = {}): { choice: ModelChoice | undefined; route?: RouteDecision } {
    // BSD-392: Budget des Agenten ab 80 % → Low, auch ohne eingestellte Stufe.
    const level = opts.forceLow ? "auto" : this.state.settings.compute;
    const active = opts.forceLow ? this.taskModel() : this.activeModel();
    if (!level || !active || this.serverModel()) return { choice: active };
    const usable = this.models().filter((m) => m.usable && !providerInfo(m.kind).viaServer);
    if (usable.length === 0) return { choice: active };
    const route = routeModel(task, level, usable.map((m) => ({ ref: m.ref, ...(this.isLocal(m) ? { onDevice: true } : {}) })), { defaultModel: active && providerInfo(active.kind).viaServer ? undefined : active?.ref, ...(opts.forceLow ? { forceLow: true } : {}) });
    return { choice: usable.find((m) => m.ref === route.model) ?? active, route };
  }

  setPermission(permission: PermissionMode) {
    const cur = this.state.settings;
    // BSD-245: in den Plan-Modus merkt sich den Modus davor; „Plan ausführen“ kehrt dorthin zurück.
    const planReturn = permission === "plan" && cur.permission !== "plan" ? cur.permission : cur.planReturn;
    this.save({ ...cur, permission, ...(planReturn && planReturn !== "plan" ? { planReturn } : {}) });
  }

  /** Plan-Modus verlassen (nach „Plan ausführen“): zurück zum Modus davor (Standard: Ask before edits). */
  leavePlan() {
    if (this.state.settings.permission !== "plan") return;
    this.setPermission(this.state.settings.planReturn ?? "askEdits");
  }

  chatPrograms() {
    return programChoices(this.programHosts(), this.state.settings.disabledPlans);
  }

  /** Alle eingetragenen Modelle. */
  models(): ModelChoice[] {
    const selected = this.offDefault() ? undefined : this.serverChoice(this.runtime?.().serverModel());
    const own = this.deviceModels();
    const viaServer = this.sharedModels().filter((m) => !own.some((o) => o.ref === m.ref && o.usable));
    const local = [...own.filter((o) => !viaServer.some((m) => m.ref === o.ref)), ...viaServer, ...this.chatPrograms()];
    // A ready server subscription may never have been enabled in this device's settings.
    for (const kind of ["chatgpt", "claude"] as const) {
      if (this.state.settings.disabledPlans?.includes(kind)) continue;
      if (selected?.kind !== kind && !this.providers().some(p => p.id === kind && p.ready)) continue;
      for (const model of this.planRows(kind)) {
        const ref = kind + "/" + model;
        if (!local.some(m => m.ref === ref)) local.push({ ref, kind, model, source: "plan", usable: true });
      }
    }
    if (!selected || (this.state.settings.model === selected.ref && !this.state.settings.pinnedServer &&
      local.some(m => m.ref === selected.ref && (this.state.settings.pinnedDevice || this.isLocal(m))))) return local;
    return [selected, ...local.filter(m => this.rowRef(m.ref) !== this.rowRef(selected.ref))];
  }

  // MARK: Modelle der Abos (aus der CLI gelesen)

  /** Zuletzt gelesene Modelle und Denkstufen eines Abos; `undefined`, solange die CLI dort nichts gemeldet hat. */
  planModels(kind: ProviderKind, account?: string): PlanModels | undefined {
    if (!isPlanKind(kind)) return;
    if (account) {
      if (this.planAccess !== accessOf(this.server())) return;
      const list = this.accountLists.get(account);
      return list && list.agent === PLAN_AGENT[kind] && Date.now() - list.at < PLAN_MODELS_TTL ? list : undefined;
    }
    const list = this.planLists[kind];
    return list && list.models.length > 0 ? list : undefined;
  }

  /** Only request the named account selected in this picker. A late reply cannot change the active choice. */
  async loadAccountModels(ref: string, account: string, request: (target: CodingClient["opts"], path: string) => Promise<PlanModels>): Promise<void> {
    const choice = splitModelRef(ref);
    const target = this.codingClient()?.opts;
    if (!account || !choice || !isPlanKind(choice.kind) || !target || this.planModels(choice.kind, account)) return;
    const access = accessOf(target);
    const list = await request(target, "accounts/" + account + "/models").catch(() => undefined);
    if (!list || access !== accessOf(this.server()) || access !== this.planAccess || list.agent !== PLAN_AGENT[choice.kind]) return;
    if (!Array.isArray(list.models)) return;
    const models = list.models.filter(m => m && typeof m.id === "string" && m.id && !/[#@]/.test(m.id) && typeof m.name === "string");
    if (!models.length) return;
    this.accountLists.set(account, { ...list, models, at: Date.now() });
    this.set({});
  }

  /** Zeilen eines Abos: mit Liste „auto“ und jedes Modell der CLI, sonst wie bisher die festen Stufen. */
  private planRows(kind: PlanKind): readonly string[] {
    const list = this.planModels(kind);
    if (!list) return kind === "chatgpt" ? CHATGPT_MODELS : CLAUDE_PLAN_MODELS;
    // „auto“ ist die Wahl der CLI; ihr eigener Eintrag dafür („default“ bei Claude Code) wäre dieselbe Zeile noch einmal.
    return ["auto", ...list.models.map((m) => m.id).filter((id) => id !== "auto" && id !== "default")];
  }

  /**
   * Die Zeile der Auswahl, zu der eine Wahl gehört: bei einem Abo mit gelesener Liste nur das Modell, ohne Denkstufe
   * („chatgpt/high“ → „chatgpt/auto“). Alles andere bleibt, wie es ist.
   */
  rowRef(ref: string): string {
    const c = splitModelRef(ref);
    if (!c || !isPlanKind(c.kind)) return ref;
    return this.planModels(c.kind) ? c.kind + "/" + planModelBase(c.model) : ref;
  }

  /** Die Zeile mit der ganzen Wahl (Modell und Denkstufe), wie sie gespeichert ist. */
  private withChoice(row: ModelChoice | undefined, ref: string): ModelChoice | undefined {
    const c = splitModelRef(ref);
    return row && c && isPlanKind(c.kind) && row.kind === c.kind ? { ...row, ref, model: c.model } : row;
  }

  /** Modell des Abos hinter einer Wahl: das gewählte, sonst das, das die CLI von sich aus nimmt. */
  planModel(choice: Pick<ModelChoice, "kind" | "model" | "account">): PlanModel | undefined {
    const list = this.planModels(choice.kind, choice.account);
    const id = parsePlanModel(choice.model).model ?? list?.current;
    return list?.models.find((m) => m.id === id);
  }

  /** Denkstufen, die das Modell dieser Wahl annimmt, und die gewählte („“ = die des Modells). */
  thinking(choice: Pick<ModelChoice, "kind" | "model" | "account"> | undefined): { efforts: PlanEffort[]; value: string; standard: PlanEffort | undefined } | undefined {
    if (!choice || !isPlanKind(choice.kind)) return undefined;
    const model = this.planModel(choice);
    if (!model?.efforts || model.efforts.length < 2) return undefined;
    const value = parsePlanModel(choice.model).effort ?? "";
    return { efforts: model.efforts, value: model.efforts.some((e) => e.id === value) ? value : "", standard: model.efforts.find((e) => e.id === model.effort) };
  }

  /** Dieselbe Wahl mit anderer Denkstufe („“ = die des Modells). */
  withThinking(ref: string, effort: string): string {
    const c = splitModelRef(ref);
    return c && isPlanKind(c.kind) ? c.kind + "/" + planModelValue(parsePlanModel(c.model).model, effort || undefined) : ref;
  }

  /** Anderes Modell desselben Abos wählen: die Denkstufe der bisherigen Wahl bleibt, wenn das neue Modell sie kennt. */
  keepThinking(ref: string, from: string | undefined, account?: string): string {
    const to = splitModelRef(ref), was = from ? splitModelRef(from) : undefined;
    if (!to || !was || to.kind !== was.kind || !isPlanKind(to.kind)) return ref;
    const effort = parsePlanModel(was.model).effort;
    return effort && !parsePlanModel(to.model).effort && this.planModel({ ...to, ...(account && { account }) })?.efforts?.some((e) => e.id === effort) ? this.withThinking(ref, effort) : ref;
  }

  /**
   * Modelllisten der bereiten Abos vom Server holen (dort fragt eine kurze Sitzung die CLI). Still: ein älterer
   * Server ohne diese Abfrage oder eine CLI ohne Auswahl lässt die bisherigen Stufen stehen.
   */
  async loadPlanModels(force = false, fetch?: typeof globalThis.fetch): Promise<void> {
    const client = this.codingClient(fetch);
    if (!client) return;
    const now = Date.now();
    // Anderer Server oder andere Anmeldung: die Listen von vorher sagen darüber nichts.
    const access = accessOf(client.opts);
    if (access !== this.planAccess) { this.planAccess = access; this.planLists = {}; this.accountLists.clear(); }
    await Promise.all((["chatgpt", "claude"] as const).map((kind) => {
      if (this.state.settings.disabledPlans?.includes(kind)) return undefined;
      // Nur fragen, wo das Abo bereit ist (laut Server) bzw. ohne Serverstand: wo es auf diesem Gerät eingeschaltet ist.
      const ready = this.runtime ? this.providers().some((p) => p.id === kind && p.ready) || this.runtime().serverModel()?.ref?.startsWith(kind + "/")
        : this.state.settings.providers[kind].models.length > 0;
      if (!ready) return undefined;
      const have = this.planLists[kind];
      if (!force && have && now - have.at < PLAN_MODELS_TTL) return undefined;
      const running = this.planLoads.get(kind);
      if (running?.access === access) return running.load;
      const load = client.models(PLAN_AGENT[kind], force).then((list) => {
        if (!list || !Array.isArray(list.models) || !list.models.every((m) => m && typeof m.id === "string" && typeof m.name === "string") || accessOf(this.server()) !== access) return;
        this.planLists = { ...this.planLists, [kind]: { ...list, at: now } };
        try { this.storage?.setItem(PLAN_MODELS_KEY, JSON.stringify({ server: client.opts.url, lists: this.planLists })); } catch { /* nur für diese Sitzung */ }
        this.set({});
      }, () => undefined).finally(() => { if (this.planLoads.get(kind)?.load === load) this.planLoads.delete(kind); });
      this.planLoads.set(kind, { access, load });
      return load;
    }));
  }

  // MARK: Modelllisten der Anbieter mit Schlüssel oder eigener Adresse

  /** Anbieter, deren Modellliste dieses Gerät selbst holen kann: mit Schlüssel bzw. (ohne Schlüssel) schon in Gebrauch. */
  private catalogKinds(): ProviderKind[] {
    const { settings, hasKey } = this.state;
    return KINDS.filter((kind) => {
      const info = providerInfo(kind), p = settings.providers[kind];
      return !info.viaServer && modelServer(p.baseURL) !== undefined && (info.needsKey ? hasKey[kind] : p.models.length > 0);
    });
  }

  private catalog(kind: ProviderKind): ModelCatalog | undefined {
    const c = this.catalogs[kind];
    return c && c.server === modelServer(this.state.settings.providers[kind].baseURL) && this.catalogKinds().includes(kind) ? c : undefined;
  }

  /** Modelle, die ein verbundener Anbieter anbietet, die hier aber noch nicht eingetragen sind. Wählen trägt sie ein. */
  catalogModels(): ModelChoice[] {
    return KINDS.flatMap((kind) => {
      const have = this.state.settings.providers[kind].models;
      return (this.catalog(kind)?.models ?? []).filter((model) => !have.includes(model)).map((model): ModelChoice => ({ ref: `${kind}/${model}`, kind, model, usable: true }));
    });
  }

  /**
   * Modelllisten der verbundenen Anbieter holen, wenn jemand die Auswahl öffnet (nie von selbst im Hintergrund). Die
   * Anfrage geht nur an die eingetragene Adresse des Anbieters, mit dessen eigenem Schlüssel. Still: scheitert sie,
   * bleiben die eingetragenen Modelle.
   */
  async loadCatalogs(force = false, fetch?: typeof globalThis.fetch): Promise<void> {
    const now = Date.now();
    await Promise.all(this.catalogKinds().map((kind) => {
      const server = modelServer(this.state.settings.providers[kind].baseURL)!;
      const have = this.catalogs[kind];
      if (!force && have && have.server === server && now - have.at < CATALOG_TTL) return undefined;
      const running = this.catalogLoads.get(kind);
      if (running) return running;
      const epoch = this.keyEpoch.get(kind);
      const load = (async () => {
        const key = this.state.hasKey[kind] ? await this.key(kind) : undefined;
        const ids = await loadModels({ kind, server, key, signal: AbortSignal.timeout(CATALOG_TIMEOUT) }, fetch);
        if (modelServer(this.state.settings.providers[kind].baseURL) !== server || this.keyEpoch.get(kind) !== epoch) return;
        this.catalogs = { ...this.catalogs, [kind]: { server, at: now, models: kind === "openai" ? ids.filter((id) => !NOT_CHAT.test(id)) : ids } };
        try { this.storage?.setItem(CATALOG_KEY, JSON.stringify(this.catalogs)); } catch { /* nur für diese Sitzung */ }
        this.set({});
      })().catch(() => undefined).finally(() => { if (this.catalogLoads.get(kind) === load) this.catalogLoads.delete(kind); });
      this.catalogLoads.set(kind, load);
      return load;
    }));
  }

  /** Ein Modell aus der Liste des Anbieters eintragen (wie von Hand in den Einstellungen). */
  addModel(ref: string): boolean {
    const c = splitModelRef(ref);
    if (!c || !this.catalog(c.kind)?.models.includes(c.model)) return false;
    const p = this.state.settings.providers[c.kind];
    if (!p.models.includes(c.model)) this.setProvider(c.kind, { models: [...p.models, c.model] });
    return true;
  }

  /** Anbieter, zu denen dieses Gerät noch keinen Zugang hat, mit dem Schritt, der fehlt. */
  unconnected(): { kind: ProviderKind; name: string; step: string }[] {
    const usable = new Set(this.models().filter((m) => m.usable).map((m) => m.kind));
    return KINDS.filter((kind) => !usable.has(kind) && !this.catalogKinds().includes(kind)).map((kind) => {
      const info = providerInfo(kind);
      return { kind, name: kind === "claude" ? "Claude" : info.name, step: info.viaServer ? "Sign in with your subscription…" : info.needsKey ? "Add an API key…" : kind === "ollama" ? "Add a local server…" : "Add your own server…" };
    });
  }

  private planReady(kind: ProviderKind) {
    if (!this.runtime) return this.server() !== undefined;
    return this.runtime().serverModel()?.ref?.startsWith(kind + "/") === true ||
      this.providers().some(p => p.id === kind && p.ready);
  }

  private deviceModels(): ModelChoice[] {
    const { settings, hasKey } = this.state;
    return KINDS.flatMap((kind) => {
      const p = settings.providers[kind];
      const usable = providerInfo(kind).viaServer
        ? this.planReady(kind)
        : p.baseURL.trim() !== "" && (!providerInfo(kind).needsKey || hasKey[kind]);
      const models = isPlanKind(kind) && p.models.length > 0 ? this.planRows(kind) : p.models;
      return models.map((model) => ({ ref: `${kind}/${model}`, kind, model, usable }));
    });
  }

  /** Wohin Anfragen an dieses Modell gehen. Bei einem Modell des Based-Servers ist das der Server. */
  addressOf(choice: ModelChoice): string {
    if (choice.source || providerInfo(choice.kind).viaServer) return this.server()?.url ?? "";
    const { baseURL } = this.state.settings.providers[choice.kind];
    return modelServer(baseURL) ?? baseURL.trim();
  }

  isLocal(choice: ModelChoice): boolean {
    if (choice.source || providerInfo(choice.kind).viaServer) return false;
    return isLoopback(this.state.settings.providers[choice.kind].baseURL);
  }

  serverReachable() { return this.runtime?.().getState().reachable === true; }

  serverModel() {
    const runtime = this.runtime?.();
    const status = runtime?.serverModel();
    if (this.state.settings.pinnedServer && status && !status.checking && runtime?.getState().reachable &&
      (status.source !== "server" || status.ref !== this.state.settings.model)) {
      if (this.isShared(this.state.settings.model)) return { ...status, ref: this.state.settings.model, source: "server" as const, fix: undefined };
      return { ...status, ref: undefined, source: undefined, fix: "The selected server model is no longer available. Choose another model." };
    }
    const pin = this.explicitPlan;
    const off = !pin && !this.state.settings.pinnedServer ? this.offDefault() : undefined;
    if (off && status) return { ...status, ref: undefined, source: undefined, fix: `${providerInfo(off as ProviderKind).name} is turned off in the chat settings. Choose another model.` };
    if (!pin || !runtime || !status || status.checking || !runtime.getState().reachable) return status;
    const id = pin.split("/")[0]!;
    if (status.ref?.startsWith(id + "/") || runtime.providerList().some(p => p.id === id && p.ready)) {
      return { ...status, ref: pin, source: "plan" as const };
    }
    const fix = id === "chatgpt"
      ? "On the server, run docker compose exec based codex login --device-auth to sign in."
      : "On the server, run docker compose exec based claude and enter /login.";
    return { ...status, ref: undefined, source: undefined, fix };
  }

  private serverChoice(status = this.serverModel()): ModelChoice | undefined {
    const { source, ref } = status ?? {};
    if (!source || !ref) return undefined;
    const choice = splitModelRef(ref);
    return { ref, source, kind: choice?.kind ?? "compatible", model: ref.slice(ref.indexOf("/") + 1), usable: true };
  }

  needsDeviceModel() {
    const { pinnedDevice, model, pinnedServer } = this.state.settings;
    return !!pinnedDevice || !!(model && !pinnedServer && this.deviceModels().some(m => m.ref === model && this.isLocal(m)));
  }

  activeModel(): ModelChoice | undefined {
    const choice = this.activeChoice();
    const { account, model } = this.state.settings;
    return account && choice && choice.ref === model && isPlanKind(choice.kind) ? { ...choice, account } : choice;
  }

  private activeChoice(): ModelChoice | undefined {
    const ref = this.state.settings.model;
    if (ref?.startsWith("acp/")) return this.chatPrograms().find(m => m.ref === ref);
    const server = this.serverModel();
    if (this.runtime && (this.explicitPlan || this.state.settings.pinnedServer)) return this.serverChoice();
    if (this.state.settings.model && this.runtime) {
      const selected = this.deviceModels().find(m => m.ref === this.state.settings.model);
      // Never route a local prompt elsewhere while its vault is locked or loading.
      if (this.state.settings.pinnedDevice || (selected && this.isLocal(selected))) {
        return selected?.usable ? selected : undefined;
      }
    }
    if (!server) return this.localChoice();
    if (server.checking) return undefined;
    return this.serverChoice() ?? this.localChoice(true);
  }

  private localChoice(loopbackOnly = false): ModelChoice | undefined {
    const all = this.deviceModels().filter((m) => m.usable && (!loopbackOnly || this.isLocal(m)));
    const saved = this.state.settings.model;
    return (saved ? this.withChoice(all.find((m) => this.rowRef(m.ref) === this.rowRef(saved)), saved) ?? this.planFallback(all, saved) : undefined) ?? all[0];
  }

  /** BSD-257: ChatGPT (über Codex) ein- oder ausschalten; eingeschaltet wird es das gewählte Modell. */
  setChatGPT(on: boolean) {
    this.setProvider("chatgpt", { models: on ? [...CHATGPT_MODELS] : [] });
    if (on) this.setModel("chatgpt/auto");
  }

  /** Claude-Abo (über Claude Code) ein- oder ausschalten; eingeschaltet wird es das gewählte Modell. */
  setClaudePlan(on: boolean) {
    this.setProvider("claude", { models: on ? [...CLAUDE_PLAN_MODELS] : [] });
    if (on) this.setModel("claude/auto");
  }

  /** @deprecated Nur für ältere Aufrufer. Die laufende App liest den Serverstatus ohne Übernahme. */
  adoptServerPlan(providers: readonly { id: string; ready: boolean }[], store: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage): "claude" | "chatgpt" | undefined {
    if (this.activeModel()) return undefined;
    const plan = providers.find((p) => p.ready && p.id === "claude") ?? providers.find((p) => p.ready && p.id === "chatgpt");
    if (!plan) return undefined;
    try { if (store?.getItem(PLAN_ADOPTED) === "1") return undefined; store?.setItem(PLAN_ADOPTED, "1"); } catch { /* ohne Ablage: trotzdem übernehmen */ }
    if (plan.id === "claude") this.setClaudePlan(true);
    else this.setChatGPT(true);
    return plan.id as "claude" | "chatgpt";
  }

  async refreshProviders() {
    const runtime = this.runtime?.();
    await runtime?.refresh();
    return this.runtime?.().providerList() ?? [];
  }

  providers() { return this.runtime?.().providerList() ?? []; }

  modelChanged() {
    if (this.approvedDefault !== this.serverDefault()?.ref) this.approvedDefault = undefined;
    this.set({});
  }

  serverChanged() {
    this.approvedDefault = undefined;
    this.programSessions.clear();
    this.codexSessions.clear();
    this.accountLists.clear();
    this.planAccess = accessOf(this.server());
    // Ein anderer Server hat eine andere Anmeldung und damit andere Modelle.
    try {
      this.planLists = readPlanModels(JSON.parse(this.storage?.getItem(PLAN_MODELS_KEY) ?? "null"), this.server()?.url);
    } catch {
      this.planLists = {};
    }
    this.set({});
    void this.loadPlanModels();
  }

  /** Client für den verbundenen based-server (ChatGPT-Status); `undefined` ohne Verbindung. */
  codingClient(fetch?: typeof globalThis.fetch): CodingClient | undefined {
    const s = this.server();
    return s ? new CodingClient({ ...s, ...(fetch ? { fetch } : {}) }) : undefined;
  }

  private async mask(choice: ModelChoice, own?: boolean): Promise<Redactor | undefined> {
    return own || this.isLocal(choice) ? undefined : this.privacy?.();
  }

  /**
   * Engine für ein Modell: API-Anbieter → ModelEngine, ChatGPT → Codex-Sitzung auf dem Server. Hier und in `provider`
   * greift die Schwärzung: jede Anfrage dieser App an ein Modell kommt an einer der beiden Stellen vorbei.
   */
  async engine(choice: ModelChoice, o: EngineOptions = {}): Promise<ChatEngine> {
    const engine = await this.bareEngine(choice, o);
    const mask = providerInfo(choice.kind).viaServer ? await this.mask(choice, o.ownMask) : undefined;
    return mask ? new RedactingEngine(engine, mask) : engine;
  }

  /** Anbieter und Modelle aus den Regeln für alle gelten auch im Chat und mit eigenem Schlüssel. Wirft `ModelPolicyError`. */
  private checkRules(choice: ModelChoice) {
    checkRunModel(undefined, choice.kind === "acp" ? `${choice.model}/auto` : `${choice.kind}/${choice.model}`);
  }

  private async bareEngine(choice: ModelChoice, o: EngineOptions): Promise<ChatEngine> {
    this.checkRules(choice);
    if (choice.kind === "acp") {
      this.rememberPlan(o.key, choice.ref);
      return this.programSessions.engine(this.programHosts(), choice.ref, o, this.state.settings.disabledPlans);
    }
    if (choice.kind === "chatgpt") {
      const backend = this.codingClient(o.fetch);
      if (!backend) throw new Error("ChatGPT runs through Codex on your based-server. Connect one in Settings → Sync & server.");
      this.rememberPlan(o.key, JSON.stringify([choice.ref, choice.account]));
      return new CodexChatEngine({ backend, ...(choice.account && { account: choice.account }), ...planSessionChoice(choice.model, true), sessions: this.codexSessions, key: o.key, policy: o.policy, system: o.system, onReconnect: o.onReconnect, ...(o.connections ? { connections: "chat" } : {}), ...(o.run ? { run: sessionRunAt(o.run, backend.opts.url, syncConfig.get()?.url) } : {}) });
    }
    if (choice.kind === "claude") {
      const backend = this.codingClient(o.fetch);
      if (!backend) throw new Error("Your Claude plan runs through Claude Code in the Based app on your Mac or on a based-server. Connect one in Settings → Sync & server.");
      this.rememberPlan(o.key, JSON.stringify([choice.ref, choice.account]));
      return new CodexChatEngine({ backend, ...(choice.account && { account: choice.account }), ...planSessionChoice(choice.model, false), sessions: this.codexSessions, key: o.key !== undefined ? `claude\n${o.key}` : undefined, policy: o.policy, system: o.system, onReconnect: o.onReconnect, plan: claudePlanAgent(backend), ...(o.connections ? { connections: "chat" } : {}), ...(o.run ? { run: sessionRunAt(o.run, backend.opts.url, syncConfig.get()?.url) } : {}) });
    }
    let provider = await this.provider(choice, { fetch: o.fetch, onReconnect: o.onReconnect, ownMask: o.ownMask });
    if (o.wrapProvider) provider = o.wrapProvider(provider);
    const tools = o.tools && provider instanceof RedactingProvider ? provider.guard(o.tools) : o.tools;
    return new ModelEngine({
      // Der Tag an diesem Gerät, nicht der in London.
      today: () => { const d = new Date(), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; },
      provider, model: choice.model,
      ...(tools ? { tools } : {}), ...(o.policy ? { policy: o.policy } : {}), ...(o.system ? { system: o.system } : {}),
      ...(o.maxSteps ? { maxSteps: o.maxSteps } : {}), ...(o.maxTokensPerReply ? { maxTokensPerReply: o.maxTokensPerReply } : {}),
    });
  }

  /** Anbieter für ein Modell bauen (liest dafür den Schlüssel aus der Ablage). */
  async provider(choice: ModelChoice, o: Pick<EngineOptions, "fetch" | "onReconnect" | "ownMask"> = {}): Promise<AIProvider> {
    const provider = await this.bareProvider(choice, o.fetch, o.onReconnect);
    const mask = await this.mask(choice, o.ownMask);
    return mask ? new RedactingProvider(provider, mask) : provider;
  }

  private async bareProvider(choice: ModelChoice, fetch?: typeof globalThis.fetch, onReconnect?: (waiting: boolean) => void): Promise<AIProvider> {
    this.checkRules(choice);
    if (choice.kind === "acp") throw new Error("Agent programs require a chat session.");
    if (choice.kind === "chatgpt") throw new Error("ChatGPT runs as a Codex session, not as an API provider.");
    if (choice.kind === "claude") throw new Error("Your Claude plan runs as a Claude Code session, not as an API provider.");
    if (choice.source === "server") {
      const server = this.server();
      if (!server || (this.serverDefault()?.ref !== choice.ref && !this.isShared(choice.ref))) throw new Error("Server connection changed. Try again.");
      return { ...serverProvider(server, choice.ref, fetch, onReconnect), ...(choice.kind === "ollama" && { local: ollamaHere(this, choice) }) };
    }
    const p = this.state.settings.providers[choice.kind];
    const key = (await this.key(choice.kind)) ?? "";
    const f = fetch ? { fetch: (url: string, init: RequestInit) => fetch(url, init) } : {};
    const baseURL = p.baseURL.trim();
    // Auch für Adressen, die schon gespeichert sind.
    if (key && choice.kind !== "ollama" && keyNeedsHttps(baseURL)) throw new Error(KEY_NEEDS_HTTPS);
    switch (choice.kind) {
      case "anthropic": return new AnthropicProvider({ apiKey: key, baseURL, models: p.models, browser: true, ...f });
      case "openai": return new OpenAIProvider({ apiKey: key, baseURL, models: p.models, ...f });
      case "ollama": return OpenAIProvider.ollama({ baseURL, models: p.models, local: ollamaHere(this, choice), ...f });
      case "google": case "mistral": case "deepseek":
        return new OpenAIProvider({ id: choice.kind, displayName: providerInfo(choice.kind).name, apiKey: key, baseURL, models: p.models, ...f });
      case "openrouter": return new OpenAIProvider({ id: "openrouter", displayName: "OpenRouter", apiKey: key, baseURL, models: p.models, ...f });
      // Says nothing about `local`: even at a loopback address it can be a proxy to a paid service.
      case "compatible": return new OpenAIProvider({ id: "compatible", displayName: "OpenAI-compatible server", apiKey: key || "none", baseURL, models: p.models, ...f });
    }
  }
}

let shared: AiConfig | undefined;
/** Die Einstellungen dieser App (ein Objekt für Chat und Einstellungen). */
export const aiConfig = (): AiConfig => (shared ??= appConfig());

const PLAN_ADOPTED = workspaceKey("based.ai.serverPlanAdopted");

/** Der Workspace-Server entscheidet. Ohne ihn kann die Desktop-App den lokalen CLI-Server verwenden. */
function appConfig(): AiConfig {
  const ls = localServer();
  let local: { url: string; token: string } | undefined;
  const sync = serverRuntime();
  const sidecar = new ServerRuntime({ server: () => local });
  const runtime = () => {
    const remote = sync.serverModel();
    return remote ? sync : sidecar;
  };
  const accounts = sharedAccounts();
  const config = new AiConfig({ programHosts: () => {
    const server = syncServer();
    const hosts: ProgramHost[] = [];
    if (server) hosts.push({ ...server, runtime: sync, source: "server" });
    if (local) hosts.push({ ...local, runtime: sidecar, source: "local" });
    return hosts;
  }, shared: () => accounts, server: () => runtime() === sync ? syncServer() : local, runtime, automaticServer: () => runtime() === sync, mask: privacyMask });
  let previous = runtime();
  for (const rt of [sync, sidecar]) rt.subscribe(() => {
    const selected = runtime();
    if (previous !== selected) {
      previous = selected;
      config.serverChanged();
    } else config.modelChanged();
  });
  // Auf einem anderen Gerät abgelegt oder entfernt: die Modelle des Servers stimmen nicht mehr.
  let known = accounts.getState().models;
  accounts.subscribe(() => {
    if (JSON.stringify(known) !== JSON.stringify(accounts.getState().models)) void sync.refresh();
    known = accounts.getState().models;
    config.modelChanged();
  });
  let generation = 0;
  const refresh = async () => {
    const requested = ++generation;
    const c = await ls.syncConfig().catch(() => undefined);
    if (requested !== generation) return;
    if (c?.url === local?.url && c?.token === local?.token) return;
    local = c;
    config.serverChanged();
    void sidecar.refresh();
  };
  ls.subscribe(refresh);
  // Die Anmeldung einer lokalen CLI kann außerhalb von Based erfolgen.
  globalThis.addEventListener?.("focus", () => { if (local) void sidecar.refresh(); });
  syncConfig.subscribe(() => {
    config.serverChanged();
    if (!syncServer()) void sidecar.refresh();
  });
  refresh();
  if (syncServer() && sync.serverModel()?.checking) void sync.refresh();
  return config;
}
