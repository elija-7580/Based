// BSD-243 Teil 2: Modell für Läufe auf dem Server (Zeitpläne bei geschlossener App). Eingerichtet über
// BASED_ANTHROPIC_API_KEY (+ optional BASED_AGENT_MODEL); Werkzeuge: die Workspace-Werkzeuge über den Server-Store.
// MCP-Verbindungen laufen mit, sobald ihre Anmeldung am Server liegt (shared-accounts.ts, shared-tools.ts).
import { agentSignIn, AnthropicProvider, claudePlanAgent, CodexChatEngine, ModelEngine, OpenAIProvider, planSessionChoice, WorkspaceTools, type AgentRunnerOptions, type AIProvider, type CodingSessions, type FetchLike } from "@based/brain";
import { AgentStore, attributeMemories, combineToolHosts, MAIN_AGENT_ID, type ToolHost } from "@based/brain";
import { mailToolHost, type MailApi } from "@based/brain/mail";
import type { WorkspaceStore } from "@based/core";
import { serverPrivateTools } from "./private-actions.js";
import { serverStationTools } from "./stations/transport.js";
import { backgroundFolderTools } from "./cloud-agent-tools.js";
import type { CloudSource } from "./cloud-folders.js";
import { LocalRunTools } from "./local-run-tools.js";
import { planMemory } from "./plan-memory.js";
import type { SharedAccounts } from "./shared-accounts.js";
import { runScope, type SharedConnectionTools } from "./shared-tools.js";
import { which } from "@based/brain/acp-node";
import { chatgptStatusOf, claudeStatusOf, localPlanBackend, type CodingHost } from "./plan-backend.js";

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

/** Engine-Fabrik für den AgentRunner des Servers. */
export function anthropicAgentEngine(store: WorkspaceStore, o: ServerModelOptions): AgentRunnerOptions["engine"] {
  const provider = new AnthropicProvider({ apiKey: o.apiKey, ...(o.baseURL ? { baseURL: o.baseURL } : {}), ...(o.fetch ? { fetch: o.fetch } : {}) });
  // Dieselben Werkzeuge wie über MCP; ohne „agents“ (ein Lauf vergibt keine Aufträge an den Hauptagenten und gibt
  // sich nichts selbst frei). „team“ gehört dazu, damit die Leitung eines Squads mit `delegate_task` verteilen kann;
  // `WorkspaceTools.callForRun` lässt das nur der Leitung zu.
  const workspaceTools = new WorkspaceTools(store, { groups: ["pages", "blocks", "boards", "files", "databases", "brain", "team"] }); // kurze Liste für das Modell, alles aufrufbar
  const tools = (runID?: string) => combineToolHosts(workspaceTools.host(runID), ...(o.mail ? [mailToolHost(o.mail)] : []), ...(o.calendar ? [o.calendar] : []), ...(o.web ? [o.web] : []), ...(o.github ? [o.github] : []));
  const fallback = o.model || DEFAULT_AGENT_MODEL;
  const low = o.lowModel || fallback;
  return (req) => new ModelEngine({ provider, model: serverModelFor(req.model, req.forceLow ? low : fallback), tools: tools(req.runID), policy: req.policy });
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
   * auf die Freigabe in Based. Die Abo-Anbieter (CLIs)
   * nehmen keine Werkzeuge aus diesem Prozess an und bleiben ohne.
   */
  mail?: MailApi | undefined;
  /** Kalender mit Schreibrecht (CalDAV-Werkzeuge des Servers). Einladen und Löschen brauchen eine Freigabe. */
  calendar?: ToolHost | undefined;
  /** Websuche und Seiten lesen (web-research.ts), nur lesend. */
  web?: ToolHost | undefined;
  /** Aus der App abgelegte API-Schlüssel; einer aus der Umgebung des Servers geht vor. */
  shared?: SharedAccounts | undefined;
  /** Verbindungen, deren Anmeldung am Server liegt. */
  connections?: SharedConnectionTools | undefined;
  /** GitHub (github.ts): Issue lesen; kommentieren, Labels setzen und schließen brauchen eine Freigabe. */
  github?: ToolHost | undefined;
  /**
   * Hat der Server Admins (members.ts)? Dann laufen Hintergrund-Agenten nicht über die CLI eines Abos: sie führt Befehle
   * am Server aus, und ein Admin schreibt Aufträge und erlaubt Rückfragen. API-Schlüssel haben keine Shell und laufen weiter.
   */
  hasAdmins?: (() => boolean) | undefined;
}

const keyOf = (env: ServerAgentConfig["env"], id: string) => (env[`BASED_${id.toUpperCase()}_API_KEY`] ?? "").trim();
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
    return { ready: false, fix: selected.fix ? "Check " + selected.fix + " on the server." : "Check the server model." } as const;
  }
  const missing = providers.find(p => p.fix?.startsWith("BASED_AGENT_MODEL="));
  const blocked = providers.find(p => p.summary.includes("BASED_CODING_ENV"));
  const login = selected?.kind === "plan" ? selected : providers.find(p => p.fix === "claude" || p.fix === "codex login");
  const fix = login?.fix === "codex login" ? "On the server, run docker compose exec based codex login --device-auth to sign in." :
    login?.fix === "claude" ? "On the server, run docker compose exec based claude and enter /login." :
    blocked ? "Remove the API credential from BASED_CODING_ENV and restart the server." :
    missing ? "Set " + missing.fix + " on the server." :
    "Check the model on the server and start the server with --coding-root.";
  return { ready: false, fix } as const;
}

export const PLAN_OFF_WITH_ADMINS = "Background agents can't use a subscription while this server has admins, because its command line tool could open the server to them. Choose a model with an API key, or remove the admins.";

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
    if (asked && this.fromApp(asked.kind)?.models.includes(asked.model)) {
      const provider = this.provider(asked.kind);
      return provider && { provider, model: asked.model };
    }
    const model = resolveServerModel(await this.status());
    if (!model.ready || model.source !== "server" || model.ref !== ref) return undefined;
    const choice = splitRef(ref)!;
    const provider = this.provider(choice.kind);
    return provider && { provider, model: choice.model };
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
    if (kind === "ollama") return OpenAIProvider.ollama({ baseURL: (env.BASED_OLLAMA_URL ?? "").trim(), ...f });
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
    return async (req) => {
      const workspace = workspaceTools.host(req.runID);
      const asked = splitRef(req.model) ?? (req.model?.startsWith("claude-") ? { kind: "anthropic", model: req.model } : undefined);
      // A run pinned to a subscription must never silently spend API credit on retry.
      if (req.runID && asked && !this.usable(asked.kind)) throw new Error(`Selected provider ${asked.kind} unavailable. Reconnect it on the server, then retry.`);
      const choice = asked && this.usable(asked.kind) ? asked : await this.defaultChoice();
      if (!choice || !this.usable(choice.kind)) return undefined;
      const plan = this.plan;
      if (this.c.hasAdmins?.() && !this.keyed().includes(choice.kind)) throw new Error(PLAN_OFF_WITH_ADMINS);
      // Nur ein Lauf mit Kennung bekommt Verbindungen. Sortieren von Mails und Ähnliches arbeitet auf fremdem Text
      // und läuft ohne sie.
      const via = req.runID ? { connections: { run: req.runID } } : {};
      if ((choice.kind === "claude" || choice.kind === "chatgpt") && plan) {
        const backend = localPlanBackend(plan.coding, plan.host);
        // Ohne Schlüssel: jede Engine eine eigene Sitzung, die nach dem Lauf endet.
        // „<modell>@<stufe>“: Modell und Denkstufe des Abos, wie die CLI sie nennt (packages/brain plan-models.ts).
        // Am Budget (forceLow) gilt wie bisher das Modell der CLI mit niedriger Stufe.
        const claude = choice.kind === "claude";
        const wish = planSessionChoice(req.forceLow ? "low" : choice.model, !claude);
        return planMemory(Object.assign(new CodexChatEngine({ backend, ...wish, sessions: new Map(), ...via, policy: req.policy, ...(claude ? { plan: claudePlanAgent(backend) } : {}) }), { modelRef: choice.kind + "/" + choice.model }), req, this.store, workspace);
      }
      const cli = plan ? this.cliAgents().find((a) => a.id === choice.kind) : undefined;
      if (cli && plan && !this.keyed().includes(choice.kind)) {
        const backend = localPlanBackend(plan.coding, plan.host);
        return planMemory(Object.assign(new CodexChatEngine({ backend, level: "auto", sessions: new Map(), ...via, policy: req.policy, plan: { name: cli.name, label: `${cli.name} (your plan)`, status: () => this.cliStatus(cli.id) } }), { modelRef: choice.kind + "/" + choice.model }), req, this.store, workspace);
      }
      const provider = this.provider(choice.kind);
      if (!provider) return undefined;
      const low = (this.c.env.BASED_AGENT_LOW_MODEL ?? "").trim();
      const lowRef = splitRef(low);
      const model = req.forceLow && low && (!lowRef || lowRef.kind === choice.kind) ? (lowRef?.model ?? low) : choice.model;
      if (!model) return undefined;
      // Etappe 7: was der Agent sich merkt, trägt seinen Namen (Reiter „Memory“ am Agenten)
      const id = req.agentID ?? MAIN_AGENT_ID;
      const agents = new AgentStore(this.store);
      const name = id === MAIN_AGENT_ID ? "Main agent" : (agents.agents().find((a) => a.id === id)?.name ?? "Agent");
      const { runID, agentID } = req;
      const folders = this.c.cloudRoots && runID && agentID ? await backgroundFolderTools(this.c.cloudRoots, agentID, root => {
        const run = agents.run(runID)?.data;
        if (!run || run.status !== "running" || run.agentID !== agentID) return false;
        if (agentID !== MAIN_AGENT_ID && !agents.agents().some(a => a.id === agentID)) return false;
        if (!run.projectID) return !req.project;
        const project = agents.projects().find(p => p.id === run.projectID)?.data;
        return project?.status === "active" && (!project.connections || project.connections.includes(root)) &&
          (!req.project?.connections || req.project.connections.includes(root));
      }) : undefined;
      const permitted = (device: string) => {
        if (!runID || !agentID) return false;
        const run = agents.run(runID)?.data;
        if (!run || run.status !== "running" || run.agentID !== agentID) return false;
        if (agentID !== MAIN_AGENT_ID && !agents.agents().some(a => a.id === agentID)) return false;
        if (!run.projectID) return !req.project;
        const project = agents.projects().find(p => p.id === run.projectID)?.data;
        return project?.status === "active" && (!project.connections || project.connections.includes(device)) &&
          (!req.project?.connections || req.project.connections.includes(device));
      };
      const stations = runID && agentID ? await serverStationTools(this.c.env.BASED_STATIONS_FILE, agentID, permitted) : undefined;
      const actions = runID && agentID ? await serverPrivateTools(this.c.env.BASED_PRIVATE_ACTIONS_FILE, agentID, action => permitted("private:" + action), runID) : undefined;
      const linked = runID ? await this.c.connections?.host(() => runScope(this.store, runID)) : undefined;
      const tools = combineToolHosts(workspace, ...(actions ? [actions] : []), ...(stations ? [stations] : []), ...(this.c.mail ? [mailToolHost(this.c.mail)] : []),
        ...(this.c.calendar ? [this.c.calendar] : []), ...(this.c.web ? [this.c.web] : []), ...(this.c.github ? [this.c.github] : []), ...(folders ? [folders] : []), ...(linked ? [linked] : []));
      const local = this.localTools.forRun(agents, req, this.c.env);
      const host = local.length ? combineToolHosts(tools, ...local) : tools;
      return Object.assign(new ModelEngine({ provider, model, tools: attributeMemories(host, { id, name, runID: req.runID }), policy: req.policy }), { modelRef: choice.kind + "/" + model });
    };
  }

  /** Zustand aller Anbieter für die Oberfläche (Verbindungen). Nennt nie einen Schlüssel. */
  async status(): Promise<ServerProviderStatus[]> {
    const plan = this.plan;
    const out: ServerProviderStatus[] = [];
    const noRoot = "Start based-server with --coding-root <folder> (the Docker setup does this).";
    if (plan) {
      const [c, g] = await Promise.all([claudeStatusOf(plan.coding, plan.host), chatgptStatusOf(plan.coding, plan.host)]);
      out.push({ id: "claude", name: "Claude plan (Claude Code)", kind: "plan", ready: c.ready, summary: c.summary, fix: c.fix, isDefault: false });
      out.push({ id: "chatgpt", name: "ChatGPT plan (Codex)", kind: "plan", ready: g.ready, summary: g.summary, fix: g.fix, isDefault: false });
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
    return out;
  }
}
