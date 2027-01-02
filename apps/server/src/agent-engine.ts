// BSD-243 Teil 2: Modell für Läufe auf dem Server (Zeitpläne bei geschlossener App). Eingerichtet über
// BASED_ANTHROPIC_API_KEY (+ optional BASED_AGENT_MODEL); Werkzeuge: die Workspace-Werkzeuge über den Server-Store.
// MCP-Verbindungen laufen mit, sobald ihre Anmeldung am Server liegt (shared-accounts.ts, shared-tools.ts).
import { agentSignIn, AnthropicProvider, claudePlanAgent, CodexChatEngine, ModelEngine, OpenAIProvider, planSessionChoice, provenSubscription, RedactingEngine, RedactingProvider, WorkspaceTools, type ChatEngine, type AgentRunnerOptions, type AIProvider, type CodingSessions, type FetchLike } from "@based/brain";
import { isLoopback, modelDetails, runsLocally, ModelPolicyError, checkRunModel, AgentStore, isConversationTurn, attributeMemories, combineToolHosts, MAIN_AGENT_ID, type ToolHost } from "@based/brain";
import { mailToolHost, type MailApi } from "@based/brain/mail";
import { pdfTextNode } from "./drive-tools.js";
import { kDrivePermits, kDriveTools } from "./kdrive-tools.js";
import { scopedSecretTools } from "./secrets.js";
import type { WorkspaceStore } from "@based/core";
import { serverPrivateTools } from "./private-actions.js";
import type { AgentBrowser } from "./agent-browser/index.js";
import type { RunRights } from "./run-access.js";
import { serverStationTools } from "./stations/transport.js";
import { backgroundFolderTools, runAllows } from "./cloud-agent-tools.js";
import type { CloudSource } from "./cloud-folders.js";
import { LocalRunTools } from "./local-run-tools.js";
import { planMemory } from "./plan-memory.js";
import type { SharedAccounts } from "./shared-accounts.js";
import { isLocalModel, type RunRedaction } from "./run-redaction.js";
import { runScope, type SharedConnectionTools } from "./shared-tools.js";
import { which } from "@based/brain/acp-node";
import { chatgptStatusOf, claudePlanOf, claudeStatusOf, CONTAINER_CLAUDE, localPlanBackend, type CodingHost } from "./plan-backend.js";

export const DEFAULT_AGENT_MODEL = "claude-sonnet-5-5";

export interface ServerModelOptions {
  apiKey: string;
  /** Standardmodell, wenn der Lauf keines (oder eines anderen Anbieters) nennt. */
  model?: string | undefined;
  /** BSD-392: Modell für Läufe, deren Agent über 80 % seines Budgets ist (BASED_AGENT_LOW_MODEL); ohne: das Standardmodell. */
  lowModel?: string | undefined;
  baseURL?: string | undefined;
  fetch?: FetchLike;
  /** Mail des Servers (docs/mail.md): Läufe lesen und sortieren Mails. Versand wartet auf eine Freigabe in Based. */
  mail?: MailApi | undefined;
  /** Kalender mit Schreibrecht (CalDAV-Werkzeuge des Servers). Einladen und Löschen brauchen eine Freigabe. */
  calendar?: ToolHost | undefined;
  /** Websuche und Seiten lesen (web-research.ts), nur lesend. */
  web?: ToolHost | undefined;
  /** Browser der Agenten (agent-browser), wenn der Besitzer ihn eingeschaltet hat. */
  browser?: AgentBrowser | undefined;
  /** GitHub (github.ts): Issue lesen; kommentieren, Labels setzen und schließen brauchen eine Freigabe. */
  github?: ToolHost | undefined;
}

/** Modell des Laufs („anthropic/<modell>“ oder nur „<modell>“), sonst das Standardmodell. */
export function serverModelFor(ref: string | undefined, fallback: string): string {
  if (!ref) return fallback;
  const slash = ref.indexOf("/");
  if (slash < 0) return ref.startsWith("claude") ? ref : fallback;
  return ref.slice(0, slash) === "anthropic" && ref.length > slash + 1 ? ref.slice(slash + 1) : fallback;
}

// A direct stream has no run on which to hold and book API charges. With a workspace cap,
// require a metered run even if a key is available. Re-read the rules on each provider call.
// `local`: the provider's own statement. Ollama can also run elsewhere, so its name does not lift the cap.
function checkServerRequest(store: WorkspaceStore, ref: string, local: boolean | undefined, runID?: string) {
  const cap = checkRunModel(store, ref);
  if (!runID && cap !== undefined && !runsLocally(ref, local))
    throw new ModelPolicyError("The workspace budget requires a metered agent run for this model.");
}

function guardedModel(store: WorkspaceStore, engine: ModelEngine, local: boolean | undefined, runID?: string) {
  checkServerRequest(store, engine.label, local, runID);
  const guarded = engine.withStream(provider => (messages, options) => {
    checkServerRequest(store, provider.id + "/" + options.model, provider.local, runID);
    return provider.stream(messages, options);
  });
  return Object.assign(guarded, { modelRef: engine.label });
}

/** Engine-Fabrik für den AgentRunner des Servers. */
export function anthropicAgentEngine(store: WorkspaceStore, o: ServerModelOptions): AgentRunnerOptions["engine"] {
  const provider = new AnthropicProvider({ apiKey: o.apiKey, ...(o.baseURL ? { baseURL: o.baseURL } : {}), ...(o.fetch ? { fetch: o.fetch } : {}) });
  // Dieselben Werkzeuge wie über MCP; ohne „agents“ (ein Lauf vergibt keine Aufträge an den Hauptagenten und gibt
  // sich nichts selbst frei). „team“ gehört dazu, damit die Leitung eines Squads mit `delegate_task` verteilen kann;
  // `WorkspaceTools.callForRun` lässt das nur der Leitung zu.
  const workspaceTools = new WorkspaceTools(store, { commitmentApprovals: true, groups: ["pages", "blocks", "boards", "files", "databases", "brain", "team"] }); // kurze Liste für das Modell, alles aufrufbar
  const tools = (runID?: string) => combineToolHosts(workspaceTools.host(runID), ...(o.mail ? [mailToolHost(o.mail, { pdf: pdfTextNode })] : []), ...(o.calendar ? [o.calendar] : []), ...(o.web ? [o.web] : []), ...(o.github ? [o.github] : []));
  const fallback = o.model || DEFAULT_AGENT_MODEL;
  const low = o.lowModel || fallback;
  return (req) => {
    if (req.model?.includes("/") && !/^anthropic\/\S+$/.test(req.model)) throw new Error("Selected provider unavailable.");
    return guardedModel(store, new ModelEngine({ provider, model: serverModelFor(req.model, req.forceLow ? low : fallback), tools: tools(req.runID), policy: req.policy }), provider.local, req.runID);
  };
}

// MARK: Alle Anbieter (11.12.2026): Abo-Anmeldungen und API-Keys
// Läufe auf dem Server gehen über das Abo (Claude über Claude Code, ChatGPT über Codex: die offizielle CLI mit der
// Anmeldung ihres Besitzers, als Sitzung dieses Servers) oder über einen API-Key. Welcher Anbieter einen Lauf
// ausführt, sagt sein Modell („claude/auto“, „chatgpt/high“, „openai/<modell>“ …); sonst gilt der Standard.

/** API-Anbieter mit OpenAI-kompatibler Schnittstelle: Kennung (= Präfix im Modell), Name, Adresse. */
export const KEY_PROVIDERS: readonly { id: string; name: string; baseURL: string | undefined }[] = [
  { id: "openai", name: "OpenAI", baseURL: undefined },
  { id: "google", name: "Google Gemini", baseURL: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { id: "mistral", name: "Mistral", baseURL: "https://api.mistral.ai/v1" },
  { id: "xai", name: "xAI", baseURL: "https://api.x.ai/v1" },
  { id: "deepseek", name: "DeepSeek", baseURL: "https://api.deepseek.com/v1" },
  { id: "groq", name: "Groq", baseURL: "https://api.groq.com/openai/v1" },
  { id: "openrouter", name: "OpenRouter", baseURL: "https://openrouter.ai/api/v1" },
];

export type ServerProviderKind = "plan" | "key";

/** Ein Anbieter, wie ihn `GET /agents/v1/providers` meldet (nie ein Schlüssel oder Token). */
export interface ServerProviderStatus {
  id: string;
  name: string;
  kind: ServerProviderKind;
  /** Kann jetzt Läufe ausführen. */
  ready: boolean;
  /** Ein Satz für die Oberfläche. */
  summary: string;
  /** Befehl oder Einstellung, die das Problem behebt. */
  fix: string | undefined;
  /** Führt Läufe aus, die keinen Anbieter nennen. */
  isDefault: boolean;
  model?: string;
  /** Der Schlüssel kam aus der App (shared-accounts.ts); `models` stehen damit auf allen Geräten im Chat. */
  shared?: true;
  models?: string[];
  /**
   * The program's own account report names a subscription. Absent: no proof, so nothing may be called one. False (ChatGPT
   * only): signed in with a plan, but the sessions on this server may use another service or account.
   */
  subscription?: boolean;
  /** Ollama on this server's own computer. Absent: a remote address, or nobody knows how it is billed. */
  local?: true;
  details?: ReturnType<typeof modelDetails>[];
}

export interface ServerAgentConfig {
  cloudRoots?: CloudSource | undefined;
  env: Readonly<Record<string, string | undefined>>;
  /** Coding-Sitzungen dieses Servers (für die Abo-Anbieter); ohne: nur API-Keys. */
  coding?: CodingSessions | undefined;
  codingHost?: CodingHost | undefined;
  fetch?: FetchLike;
  /**
   * Mail des Servers (docs/mail.md): Läufe über einen API-Anbieter lesen und sortieren Mails. `mail_send` wartet
   * auf die Freigabe in Based. Die Abo-Anbieter (CLIs) bekommen dieselben Werkzeuge über `/mcp?run=` (app.ts).
   */
  mail?: MailApi | undefined;
  /** Kalender mit Schreibrecht (CalDAV-Werkzeuge des Servers). Einladen und Löschen brauchen eine Freigabe. */
  calendar?: ToolHost | undefined;
  /** Websuche und Seiten lesen (web-research.ts), nur lesend. */
  web?: ToolHost | undefined;
  /** Browser der Agenten (agent-browser), wenn der Besitzer ihn eingeschaltet hat. */
  browser?: AgentBrowser | undefined;
  /** Aus der App abgelegte API-Schlüssel; einer aus der Umgebung des Servers geht vor. */
  shared?: SharedAccounts | undefined;
  /** Verbindungen, deren Anmeldung am Server liegt. */
  connections?: SharedConnectionTools | undefined;
  /** Persönliche Angaben schwärzen, bevor sie an ein Modell außer Haus gehen. */
  redaction?: RunRedaction | undefined;
  /** Whose run it is: personal connections stay with the account that set them up (run-access.ts). */
  access?: RunRights | undefined;
  /** GitHub (github.ts): Issue lesen; kommentieren, Labels setzen und schließen brauchen eine Freigabe. */
  github?: ToolHost | undefined;
}

const keyOf = (env: ServerAgentConfig["env"], id: string) => (env[`BASED_${id.toUpperCase()}_API_KEY`] ?? "").trim();
/** The provider list must stay quick. A late account report counts from the next question on. */
const OVERVIEW_REPORT_WAIT_MS = 2_000;
const splitRef = (ref: string | undefined): { kind: string; model: string } | undefined => {
  const slash = ref?.indexOf("/") ?? -1;
  return ref && slash > 0 && ref.length > slash + 1 ? { kind: ref.slice(0, slash), model: ref.slice(slash + 1) } : undefined;
};

/** Only the server knows the configured model and which CLI sessions are signed in. */
export function resolveServerModel(providers: readonly ServerProviderStatus[]) {
  const selected = providers.find(p => p.isDefault);
  if (selected?.ready && selected.model && (selected.kind === "key" || ["chatgpt", "claude"].includes(selected.id))) {
    return { ready: true, ref: selected.id + "/" + selected.model, source: selected.kind === "plan" ? "plan" : "server" } as const;
  }
  if (selected?.kind === "key") {
    // A shared key is usable for explicitly chosen chats even if the server default is incomplete.
    if (selected.shared && selected.ready && !selected.model)
      return { ready: false, fix: `Set BASED_AGENT_MODEL=${selected.id}/<model> on the server to choose a default for agent runs.` } as const;
    return { ready: false, fix: selected.fix ? "Check " + selected.fix + " on the server." : "Check the server model." } as const;
  }
  const missing = providers.find(p => p.fix?.startsWith("BASED_AGENT_MODEL="));
  const blocked = providers.find(p => p.summary.includes("BASED_CODING_ENV"));
  const login = selected?.kind === "plan" ? selected : providers.find(p => p.fix === "claude" || p.fix === CONTAINER_CLAUDE || p.fix === "codex login");
  const fix = login?.fix === "codex login" ? "On the server, run docker compose exec based codex login --device-auth to sign in." :
    login?.fix === "claude" || login?.fix === CONTAINER_CLAUDE ? "On the server, run docker compose exec based claude and enter /login." :
    blocked ? "Remove the API credential from BASED_CODING_ENV and restart the server." :
    missing ? "Set " + missing.fix + " on the server." :
    "Check the model on the server and start the server with --coding-root.";
  return { ready: false, fix } as const;
}

/** Anbieter und Engines des Servers: wer eingerichtet ist, wer Standard ist, welche Engine ein Lauf bekommt. */
export class ServerAgents {
  private readonly localTools = new LocalRunTools();
  constructor(private readonly store: WorkspaceStore, private readonly c: ServerAgentConfig) {}

  private get plan() {
    return this.c.coding && this.c.codingHost ? { coding: this.c.coding, host: this.c.codingHost } : undefined;
  }

  private key(kind: string): string { return keyOf(this.c.env, kind) || (this.fromApp(kind)?.key ?? ""); }
  /** Aus der App abgelegter Schlüssel, solange die Umgebung keinen eigenen Zugang für diesen Anbieter nennt. */
  private fromApp(kind: string) {
    const env = this.c.env;
    if (keyOf(env, kind) || (kind === "compatible" && (env.BASED_COMPATIBLE_URL ?? "").trim())) return undefined;
    return this.c.shared?.modelKey(kind);
  }

  /** Kennungen der API-Anbieter, für die ein Zugang eingetragen ist: am Server oder aus der App. */
  keyed(): string[] {
    return [...new Set([...this.envKeyed(), ...(this.c.shared?.models() ?? []).map((m) => m.kind)])];
  }
  private envKeyed(): string[] {
    const env = this.c.env;
    return [
      ...(keyOf(env, "anthropic") ? ["anthropic"] : []),
      ...KEY_PROVIDERS.filter((p) => keyOf(env, p.id)).map((p) => p.id),
      ...((env.BASED_OLLAMA_URL ?? "").trim() ? ["ollama"] : []),
      ...((env.BASED_COMPATIBLE_URL ?? "").trim() ? ["compatible"] : []),
    ];
  }

  /** Kann dieser Server überhaupt Läufe ausführen (jetzt oder nach einer Anmeldung)? */
  get configured(): boolean {
    return this.plan !== undefined || this.keyed().length > 0;
  }

  private defaultRef(): { kind: string; model: string } | undefined {
    const env = this.c.env;
    const named = splitRef((env.BASED_AGENT_MODEL ?? "").trim());
    if (named) return named;
    const provider = (env.BASED_AGENT_PROVIDER ?? "").trim();
    const bare = (env.BASED_AGENT_MODEL ?? "").trim();
    if (provider) return { kind: provider, model: bare || (provider === "anthropic" ? DEFAULT_AGENT_MODEL : provider === "claude" || provider === "chatgpt" ? "auto" : "") };
    if (keyOf(env, "anthropic")) return { kind: "anthropic", model: bare || DEFAULT_AGENT_MODEL };
    const first = this.envKeyed().find((k) => k !== "anthropic");
    if (first && bare) return { kind: first, model: bare };
    // Ein Schlüssel aus der App ist Standard nur ohne jeden Zugang am Server; mit CLIs entscheidet `defaultChoice`.
    const app = this.c.shared?.models().find((m) => m.models.length);
    return app ? { kind: app.kind, model: app.models[0]! } : undefined;
  }

  /** Explicit server choice, otherwise use a subscription when CLI sessions are enabled. */
  private async defaultChoice(status?: { claude: boolean; chatgpt: boolean }): Promise<{ kind: string; model: string } | undefined> {
    const d = this.defaultRef();
    const plan = this.plan;
    if (!plan || this.c.env.BASED_AGENT_PROVIDER?.trim() || this.c.env.BASED_AGENT_MODEL?.trim()) return d;
    if (status?.claude ?? (await claudeStatusOf(plan.coding, plan.host)).ready) return { kind: "claude", model: "auto" };
    if (status?.chatgpt ?? (await chatgptStatusOf(plan.coding, plan.host)).ready) return { kind: "chatgpt", model: "auto" };
    const hasClaude = plan.coding.agents().some((a) => a.id === "claude");
    if (!hasClaude && !plan.coding.agents().some(a => a.id === "codex")) return d;
    // Do not start spending API credits merely because the last signed-in CLI logged out.
    return { kind: hasClaude ? "claude" : "chatgpt", model: "auto" };
  }

  async chatProvider(ref: string) {
    const asked = splitRef(ref);
    if (!asked) return;
    if (!this.fromApp(asked.kind)?.models.includes(asked.model)) {
      const model = resolveServerModel(await this.status());
      if (!model.ready || model.source !== "server" || model.ref !== ref) return;
    }
    const inner = this.provider(asked.kind);
    checkServerRequest(this.store, ref, inner?.local);
    if (!inner) return;
    const provider: AIProvider = {
      id: inner.id, displayName: inner.displayName, models: inner.models, imageInput: inner.imageInput === true, local: inner.local,
      stream: async (messages, options) => {
        if (options.model !== asked.model) throw new ModelPolicyError();
        checkServerRequest(this.store, ref, inner.local);
        return inner.stream(messages, options);
      },
    };
    return { provider, model: asked.model };
  }

  /** Weitere Agenten-CLIs dieses Servers (Gemini, OpenCode, Copilot …): alles außer Claude Code und Codex. */
  private cliAgents() {
    return (this.plan?.coding.agents() ?? []).filter((a) => a.id !== "claude" && a.id !== "codex");
  }

  /** Zustand einer weiteren CLI: installiert? Ob sie angemeldet ist, sieht Based nicht. */
  private async cliStatus(id: string) {
    const plan = this.plan, agent = this.cliAgents().find((a) => a.id === id);
    const signIn = agent ? agentSignIn(agent) : id;
    const base = { agent: id, cwd: plan?.coding.roots[0] };
    if (!plan || !agent) return { ...base, ready: false, summary: `${id} is not available on this server.`, fix: undefined };
    if (!(await which(agent.command, plan.host.env))) return { ...base, ready: false, summary: `${agent.name} is not installed on the server (\`${agent.command}\` was not found).`, fix: undefined };
    return { ...base, ready: true, summary: `${agent.name} is installed. Based can't see its login: if runs fail, sign in on the server with \`${signIn}\`.`, fix: undefined };
  }

  private usable(kind: string): boolean {
    if (kind === "claude" || kind === "chatgpt") return this.plan !== undefined;
    return this.keyed().includes(kind) || this.cliAgents().some((a) => a.id === kind);
  }

  /** Ollama on this computer. Any other address, also in the own network, may belong to someone who bills for it. */
  private ollamaHere(): boolean {
    return !this.fromApp("ollama") && isLoopback(this.c.env.BASED_OLLAMA_URL ?? "");
  }

  private provider(kind: string): AIProvider | undefined {
    const env = this.c.env, f = this.c.fetch ? { fetch: this.c.fetch } : {};
    if (!this.keyed().includes(kind)) return undefined;
    const app = this.fromApp(kind);
    if (app) {
      const at = app.baseURL ? { baseURL: app.baseURL } : {};
      if (kind === "anthropic") return new AnthropicProvider({ apiKey: app.key, ...at, ...f });
      const known = KEY_PROVIDERS.find((x) => x.id === kind);
      return new OpenAIProvider({ id: kind, displayName: known?.name ?? "OpenAI-compatible server", apiKey: app.key, ...(known?.baseURL ? { baseURL: known.baseURL } : {}), ...at, ...f });
    }
    if (kind === "anthropic") return new AnthropicProvider({ apiKey: keyOf(env, "anthropic"), ...(env.BASED_ANTHROPIC_BASE_URL ? { baseURL: env.BASED_ANTHROPIC_BASE_URL } : {}), ...f });
    if (kind === "ollama") return OpenAIProvider.ollama({ baseURL: (env.BASED_OLLAMA_URL ?? "").trim(), local: this.ollamaHere(), ...f });
    // Says nothing about `local`: even at a loopback address it can be a proxy to a paid service.
    if (kind === "compatible") return new OpenAIProvider({ id: "compatible", displayName: "OpenAI-compatible server", apiKey: keyOf(env, "compatible") || "none", baseURL: (env.BASED_COMPATIBLE_URL ?? "").trim(), ...f });
    const p = KEY_PROVIDERS.find((x) => x.id === kind);
    return p ? new OpenAIProvider({ id: p.id, displayName: p.name, apiKey: keyOf(env, p.id), ...(p.baseURL ? { baseURL: p.baseURL } : {}), ...f }) : undefined;
  }

  /** Keine Anbieter-Ausweichwahl, keine CLI und keine Werkzeuge für die Hintergrundplanung. */
  projectModel(): ModelEngine | undefined {
    const choice = splitRef((this.c.env.BASED_PROJECT_MODEL ?? "").trim());
    if (!choice) return;
    const provider = this.provider(choice.kind);
    return provider ? new ModelEngine({ provider, model: choice.model, maxTokensPerReply: 1500, maxSteps: 1 }) : undefined;
  }

  /** Engine-Fabrik für den AgentRunner. */
  engine(): AgentRunnerOptions["engine"] {
    // Dieselben Werkzeuge wie über MCP; ohne „agents“ (ein Lauf vergibt keine Aufträge an den Hauptagenten). Mit „team“:
    // die Leitung eines Squads verteilt mit `delegate_task` (nur sie, siehe `WorkspaceTools.callForRun`).
    const workspaceTools = new WorkspaceTools(this.store, { groups: ["pages", "blocks", "boards", "files", "databases", "brain", "team"] });
    // Im Gespräch mit dem Nutzer (conversation.ts) hat der Hauptagent alles, was auch der Chat in der App hat.
    let talkTools: WorkspaceTools | undefined;
    return async (req) => {
      const talk = req.runID ? new AgentStore(this.store).run(req.runID)?.data : undefined;
      const workspace = (talk && isConversationTurn(talk) ? (talkTools ??= new WorkspaceTools(this.store, { commitmentApprovals: true })) : workspaceTools).host(req.runID);
      const asked = splitRef(req.model) ?? (req.model?.startsWith("claude-") ? { kind: "anthropic", model: req.model } : undefined);
      // A run pinned to a subscription must never silently spend API credit on retry.
      if (asked && !this.usable(asked.kind)) throw new Error(`Selected provider ${asked.kind} unavailable. Reconnect it on the server, then retry.`);
      if (req.model?.includes("/") && !asked) throw new Error("Invalid model selection.");
      const choice = asked ?? await this.defaultChoice();
      if (!choice || !this.usable(choice.kind)) return undefined;
      const low = (this.c.env.BASED_AGENT_LOW_MODEL ?? "").trim();
      const lowRef = splitRef(low);
      const downgrade = req.forceLow && !asked && low && this.keyed().includes(choice.kind) && (!lowRef || lowRef.kind === choice.kind);
      const lowerEffort = req.forceLow && !asked && choice.model === "auto" && (choice.kind === "claude" || choice.kind === "chatgpt");
      const model = lowerEffort ? "low" : downgrade ? (lowRef?.model ?? low) : choice.model;
      checkRunModel(this.store, choice.kind + "/" + model);
      const plan = this.plan;
      // Einmal je Lauf: dieselbe Angabe bekommt darin überall denselben Platzhalter.
      const mask = isLocalModel(choice.kind) ? undefined : this.c.redaction?.redactor();
      const backendOf = (p: NonNullable<typeof plan>) => { const b = localPlanBackend(p.coding, p.host, this.store, req, talk?.projectID, this.c.access); return mask ? this.c.redaction!.backend(b, mask) : b; };
      const masked = (engine: ChatEngine): ChatEngine => (mask ? new RedactingEngine(engine, mask) : engine);
      // Nur ein Lauf mit Kennung bekommt Verbindungen. Sortieren von Mails und Ähnliches arbeitet auf fremdem Text
      // und läuft ohne sie.
      const via = req.runID ? { connections: { run: req.runID } } : {};
      // Die CLI fragt gleich über `/mcp?run=` nach ihnen: schon verbinden, während sie startet.
      const connect = () => { if (req.runID) void this.c.connections?.host(() => runScope(this.store, req.runID!)).catch(() => undefined); };
      if ((choice.kind === "claude" || choice.kind === "chatgpt") && plan) {
        const backend = backendOf(plan);
        connect();
        // Ohne Schlüssel: jede Engine eine eigene Sitzung, die nach dem Lauf endet.
        // „<modell>@<stufe>“: Modell und Denkstufe des Abos, wie die CLI sie nennt (packages/brain plan-models.ts).
        // Am Budget (forceLow) gilt wie bisher das Modell der CLI mit niedriger Stufe.
        const claude = choice.kind === "claude";
        const wish = planSessionChoice(model, !claude);
        return planMemory(Object.assign(masked(new CodexChatEngine({ backend, ...wish, ...(req.account && { account: req.account }), sessions: new Map(), ...via, policy: req.policy, ...(claude ? { plan: claudePlanAgent(backend) } : {}) })), { modelRef: choice.kind + "/" + model }), req, this.store, workspace);
      }
      const cli = plan ? this.cliAgents().find((a) => a.id === choice.kind) : undefined;
      if (cli && plan && !this.keyed().includes(choice.kind)) {
        const backend = backendOf(plan);
        connect();
        return planMemory(Object.assign(masked(new CodexChatEngine({ backend, level: "auto", sessions: new Map(), ...via, policy: req.policy, plan: { name: cli.name, label: cli.name, status: () => this.cliStatus(cli.id) } })), { modelRef: choice.kind + "/" + choice.model }), req, this.store, workspace);
      }
      const bare = this.provider(choice.kind);
      if (!bare) return undefined;
      const hiding = mask && new RedactingProvider(bare, mask), provider = hiding ?? bare;
      if (!model) return undefined;
      // Etappe 7: was der Agent sich merkt, trägt seinen Namen (Reiter „Memory“ am Agenten)
      const id = req.agentID ?? MAIN_AGENT_ID;
      const agents = new AgentStore(this.store);
      const name = id === MAIN_AGENT_ID ? "Main agent" : (agents.agents().find((a) => a.id === id)?.name ?? "Agent");
      const { runID, agentID } = req;
      // Folders, devices, sign-ins and services of the owner. Mail and calendar are filtered by `access.limit` below.
      const personal = !runID || this.c.access?.personal(runID) !== false;
      const permitted = (id: string) => (!runID || this.c.access?.personal(runID) !== false) && !!runID && !!agentID && runAllows(this.store, runID, agentID, id, req.project);
      const folders = personal && this.c.cloudRoots && runID && agentID ? await backgroundFolderTools(this.c.cloudRoots, agentID, permitted) : undefined;
      const stations = personal && runID && agentID ? await serverStationTools(this.c.env.BASED_STATIONS_FILE, agentID, permitted) : undefined;
      const actions = personal && runID && agentID ? await serverPrivateTools(this.c.env.BASED_PRIVATE_ACTIONS_FILE, agentID, action => permitted("private:" + action), runID) : undefined;
      const linked = personal && runID ? await this.c.connections?.host(() => runScope(this.store, runID)) : undefined;
      const { shared } = this.c;
      const drive = personal && shared && runID ? kDriveTools(shared, kDrivePermits(shared, () => runScope(this.store, runID))) : undefined;
      const browser = personal && runID ? this.c.browser?.tools(id) : undefined;
      const secrets = personal && shared && runID ? scopedSecretTools(shared.secrets, () => runScope(this.store, runID)) : undefined;
      const tools = combineToolHosts(workspace, ...(drive ? [drive] : []), ...(secrets ? [secrets] : []), ...(actions ? [actions] : []), ...(stations ? [stations] : []), ...(this.c.mail ? [mailToolHost(this.c.mail, { pdf: pdfTextNode })] : []),
        ...(this.c.calendar ? [this.c.calendar] : []), ...(this.c.web ? [this.c.web] : []), ...(browser ? [browser] : []), ...(this.c.github ? [this.c.github] : []), ...(folders ? [folders] : []), ...(linked ? [linked] : []));
      // Files and commands in the project stay with a run that lost its connections. An app on the screen can be a mail app.
      const computes = !runID || this.c.access?.computes(runID) !== false;
      const local = computes ? this.localTools.forRun(agents, req, personal ? this.c.env : { ...this.c.env, BASED_DESKTOP_APPS: undefined }) : [];
      const open = local.length ? combineToolHosts(tools, ...local) : tools;
      const host = runID && this.c.access ? this.c.access.limit(runID, open) : open;
      const own = attributeMemories(host, { id, name, runID: req.runID });
      return guardedModel(this.store, new ModelEngine({ provider, model, tools: hiding ? hiding.guard(own) : own, policy: req.policy }), provider.local, req.runID);
    };
  }

  /** Zustand aller Anbieter für die Oberfläche (Verbindungen). Nennt nie einen Schlüssel. */
  async status(): Promise<ServerProviderStatus[]> {
    const plan = this.plan;
    const out: ServerProviderStatus[] = [];
    const noRoot = "Start based-server with --coding-root <folder> (the Docker setup does this).";
    if (plan) {
      const [c, g] = await Promise.all([claudePlanOf(plan.coding, plan.host, OVERVIEW_REPORT_WAIT_MS), chatgptStatusOf(plan.coding, plan.host, true)]);
      out.push({ id: "claude", name: "Claude plan (Claude Code)", kind: "plan", ready: c.ready, summary: c.summary, fix: c.fix, isDefault: false, ...(c.subscription && { subscription: true }) });
      out.push({ id: "chatgpt", name: "ChatGPT plan (Codex)", kind: "plan", ready: g.ready, summary: g.summary, fix: g.fix, isDefault: false, ...(g.login === "chatgpt" && { subscription: provenSubscription(g) }) });
    } else {
      out.push({ id: "claude", name: "Claude plan (Claude Code)", kind: "plan", ready: false, summary: "Agent sessions are off on this server.", fix: noRoot, isDefault: false });
      out.push({ id: "chatgpt", name: "ChatGPT plan (Codex)", kind: "plan", ready: false, summary: "Agent sessions are off on this server.", fix: noRoot, isDefault: false });
    }
    for (const a of this.cliAgents()) {
      const st = await this.cliStatus(a.id);
      out.push({ id: a.id, name: a.name, kind: "plan", ready: st.ready, summary: st.summary, fix: st.fix, isDefault: false });
    }
    const def = await this.defaultChoice({
      claude: out.some(p => p.id === "claude" && p.ready),
      chatgpt: out.some(p => p.id === "chatgpt" && p.ready),
    });
    const keyed = new Set(this.keyed());
    const key = (id: string, name: string, variable: string) => {
      const ready = keyed.has(id);
      const app = this.fromApp(id);
      if (app) {
        out.push({ id, name, kind: "key", ready: app.models.length > 0, summary: app.models.length ? "Key added in Based." : "Key added in Based, but no model is chosen.", fix: undefined, isDefault: false, shared: true, models: app.models });
        return;
      }
      const needsModel = ready && id !== "anthropic" && (!def || (def.kind === id && !def.model));
      out.push({ id, name, kind: "key", ready: ready && !needsModel, summary: ready ? (needsModel ? "Key is set, but no model is chosen." : "Set up on the server.") : "Not set up.", fix: ready ? (needsModel ? `BASED_AGENT_MODEL=${id}/<model>` : undefined) : variable, isDefault: false });
    };
    key("anthropic", "Anthropic API", "BASED_ANTHROPIC_API_KEY");
    for (const p of KEY_PROVIDERS) key(p.id, p.name, `BASED_${p.id.toUpperCase()}_API_KEY`);
    key("ollama", "Ollama", "BASED_OLLAMA_URL");
    key("compatible", "OpenAI-compatible server", "BASED_COMPATIBLE_URL");
    const selected = out.find(p => p.id === def?.kind);
    if (selected && def) {
      selected.isDefault = true;
      if (selected.ready && def.model) selected.model = def.model;
    }
    for (const row of out) {
      const models = new Set([...(row.models ?? []), ...(row.model ? [row.model] : [])]);
      if (row.id === "ollama" && this.ollamaHere()) row.local = true;
      const access = (model: string) => row.kind === "plan" ? (row.subscription ? "subscription" : "unknown") : runsLocally(row.id + "/" + model, row.local) ? "local" : "api";
      if (models.size) row.details = [...models].map(model => modelDetails(row.id, model, access(model)));
    }
    return out;
  }
}
