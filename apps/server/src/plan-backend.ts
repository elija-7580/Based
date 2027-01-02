// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abo-Anmeldungen auf dem Server (Claude über Claude Code, ChatGPT über Codex): Zustand und ein Backend, mit dem
// der Scheduler Läufe direkt über die Coding-Sitzungen dieses Prozesses ausführt (ohne Umweg über HTTP).
// Based liest und speichert dabei keine Token: es fragt nur die offizielle CLI, ob sie angemeldet ist, und startet sie.
// Aufbau nach dem Vorbild von Orca (stablyai/orca, MIT): jeder Agent ist die unveränderte CLI des Anbieters mit
// der Anmeldung ihres Besitzers. Kein Code von dort übernommen.
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { RunRights } from "./run-access.js";
import { AgentStore, getRecord, PROJECT_TYPE, type AgentEngineRequest, type ProjectData } from "@based/brain";
import { chatgptStatus, childEnvironment, claudePlanStatus, CodingError, toolCatalog, type ChatGPTStatus, type ClaudePlanStatus, type CodexChatBackend, type CodexLogin, type CodingSessions } from "@based/brain";
import { desktopChannel, type WorkspaceStore } from "@based/core";
import { claudeLoggedIn, which } from "@based/brain/acp-node";
import { allowedFolder } from "./agent-hosts.js";
import { accountStatus, claudeSubscription } from "./runtime-account-routes.js";
import { CliChecks } from "./cli-checks.js";
import type { Provider } from "./runtime-accounts.js";

/** Rechner, auf dem die Agenten laufen: Home (CLI-Verlauf, Logins), Umgebung, freigegebene Variablen je Agent. */
export interface CodingHost {
  home: string;
  /** Optional starting folder for the local owner. */
  projectFolder?: string;
  guard?: { command: string; args: string[] };
  env: Readonly<Record<string, string | undefined>>;
  approvedEnv: Readonly<Record<string, readonly string[]>>;
  /**
   * „Based Notes“ für alle: Anthropic erlaubt fremden Apps nicht, eine Claude.ai-Anmeldung anzubieten, weiterzureichen
   * oder zu speichern (code.claude.com/docs/en/legal-and-compliance, gelesen 27.12.2026). Jeder meldet sein eigenes Claude
   * Code selbst an: im Terminal des Rechners (`terminal`) oder im Container des fertigen Images (`container`).
   */
  claudeSignIn?: "terminal" | "container";
}

/** Wie Claude angemeldet wird. Nur der Kanal „stable“ (App und fertiges Image) gibt die Anmeldung in Based ab. */
export function claudeSignInFor(channel: string | undefined, local: boolean): Pick<CodingHost, "claudeSignIn"> {
  return desktopChannel(channel) === "stable" ? { claudeSignIn: local ? "terminal" : "container" } : {};
}
export const CONTAINER_CLAUDE = "docker compose exec based claude";

/** Nur freigegebene Variablen eines Agenten (für die Login-Prüfung). */
export function approvedValues(host: CodingHost, agentId: string): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of host.approvedEnv[agentId] ?? []) out[k] = host.env[k];
  return out;
}

/** Variables that decide which account or service a program uses. */
const BILLING: Readonly<Record<Provider, RegExp>> = {
  claude: /^(HOME$|CLAUDE_CONFIG_DIR$|ANTHROPIC_|CLAUDE_CODE_)/,
  codex: /^(HOME$|OPENAI_|AZURE_OPENAI_|CODEX_)/,
};

/**
 * Does the program's account report speak for the sessions Based starts on this account? The report (`inspectAccount`)
 * runs without the approved variables and without those of the program's definition. A session gets both, so they can
 * send it to another account or service. `host` is the one of this account; a named account (`original` false) gets neither.
 */
export function reportCovers(coding: CodingSessions, host: CodingHost, provider: Provider, original = true): boolean {
  const extra = original ? coding.agents().find((a) => a.id === provider)?.env ?? {} : {};
  const session: Readonly<Record<string, string>> = { HOME: host.home,
    ...childEnvironment(host.env, { agentId: provider, approved: host.approvedEnv[provider] ?? [], extra }) };
  const report: Readonly<Record<string, string>> = childEnvironment(host.env, { agentId: provider, extra: { HOME: host.home } });
  return [...new Set([...Object.keys(session), ...Object.keys(report)])]
    .every((name) => !BILLING[provider].test(name) || (session[name] || "") === (report[name] || ""));
}

/** Zustand „ChatGPT über Codex“ (`GET /coding/chatgpt`). `overview`: nicht auf eine CLI warten, die gerade hängt. */
export async function chatgptStatusOf(coding: CodingSessions, host: CodingHost, overview = false): Promise<ChatGPTStatus> {
  const path = await which("codex", host.env), checks = CliChecks.of(host);
  const [version, login] = path ? await checks.codexStatus(path, overview) : [undefined, "none" as CodexLogin];
  const install = toolCatalog(process.platform).find((t) => t.id === "codex")?.install ?? "npm install -g @openai/codex";
  const status = chatgptStatus({ agentEnabled: coding.agents().some((a) => a.id === "codex"), path, version, login, cwd: coding.roots[0], install });
  const approved = approvedValues(host, "codex");
  if (approved.OPENAI_API_KEY || approved.CODEX_API_KEY) {
    return { ...status, ready: false, login: "apiKey" as const, summary: "The codex session has an API credential. Remove it from BASED_CODING_ENV and restart the server before using your subscription.", fix: undefined };
  }
  // The login stays usable. Only the claim that a session is covered by the subscription needs the same target.
  return login === "chatgpt" && !reportCovers(coding, host, "codex") ? { ...status, subscription: false } : status;
}

/** Zustand „Claude-Abo über Claude Code“ (`GET /coding/claude`). */
export async function claudeStatusOf(coding: CodingSessions, host: CodingHost): Promise<ClaudePlanStatus> {
  const [path, npx] = await Promise.all([which("claude", host.env), which("npx", host.env)]);
  const [version, loggedIn] = path ? await Promise.all([CliChecks.of(host).version(path), claudeLoggedIn(host.home, approvedValues(host, "claude"))]) : [undefined, false];
  const install = toolCatalog(process.platform).find((t) => t.id === "claude")?.install ?? "npm install -g @anthropic-ai/claude-code";
  // Der Adapter kann fest installiert sein (Docker-Image): dann braucht es kein npx.
  const agent = coding.agents().find((a) => a.id === "claude");
  const needsNpx = agent === undefined || agent.command === "npx";
  const plan = claudePlanStatus({ agentEnabled: agent !== undefined, path, version, loggedIn, npx: !needsNpx || npx !== undefined, cwd: coding.roots[0], install });
  const status: ClaudePlanStatus = !host.claudeSignIn ? plan : { ...plan, signIn: "terminal",
    ...(host.claudeSignIn === "container" && plan.fix && { fix: plan.installed ? CONTAINER_CLAUDE : "docker compose exec based based-clis claude" }) };
  const approved = approvedValues(host, "claude");
  if (approved.ANTHROPIC_API_KEY || approved.ANTHROPIC_AUTH_TOKEN) {
    return { ...status, ready: false, loggedIn: false, summary: "The claude session has an API credential. Remove it from BASED_CODING_ENV and restart the server before using your subscription.", fix: undefined };
  }
  return status;
}

/**
 * `claudeStatusOf` plus the proof of a subscription. It changes nothing about who may start a session. Without a clear
 * report within `waitMs` the proof is missing; the report goes on and counts for the next question.
 */
export async function claudePlanOf(coding: CodingSessions, host: CodingHost, waitMs?: number): Promise<ClaudePlanStatus> {
  const status = await claudeStatusOf(coding, host);
  if (!status.ready || !reportCovers(coding, host, "claude")) return status;
  const proof = claudeSubscription(coding).catch(() => false);
  let timer: NodeJS.Timeout | undefined;
  const late = waitMs === undefined ? [] : [new Promise<false>((done) => { timer = setTimeout(() => done(false), waitMs); })];
  const proven = await Promise.race([proof, ...late]).finally(() => clearTimeout(timer));
  return proven ? { ...status, subscription: true } : status;
}

/** `CodexChatBackend` direkt über die Sitzungen dieses Prozesses (was die App über /coding per HTTP tut). */
export function localPlanBackend(
  coding: CodingSessions, host: CodingHost, store: WorkspaceStore, req: AgentEngineRequest, projectID: string | undefined,
  /**
   * Was der Lauf darf (run-access.ts). Ohne persönliche Verbindungen startet die CLI auch ohne ihre eigenen. Bestimmt ein
   * anderes Konto mit, bekommt sie außerdem keine Befehle, Dateien und Projektordner dieses Rechners.
   */
  rights?: RunRights | undefined,
): CodexChatBackend & { claude(): Promise<ClaudePlanStatus> } {
  const contained = () => !!req.runID && rights?.computes(req.runID) === false;
  // The account check can finish long after the run was selected. Re-read its binding at session creation.
  const sessionFolder = (fallback: string) => {
    if (req.runID) {
      const run = new AgentStore(store).run(req.runID)?.data;
      if (!run || run.status !== "running" || run.projectID !== projectID || ((projectID !== undefined || req.agentID !== undefined) && run.agentID !== req.agentID)) {
        throw new CodingError("This agent run is no longer active with the same project. Start it again.", 409);
      }
      if (projectID && run.projectFolderAtDispatch !== undefined && run.projectFolderAtDispatch !== (req.project?.codeFolder ?? null)) {
        throw new CodingError("The project folder changed after assignment. Check the folder and send a new request.", 409);
      }
    }
    if (contained() || (projectID === undefined && !req.project)) return fallback;
    const project = projectID ? getRecord<ProjectData>(store, PROJECT_TYPE, projectID)?.data : undefined;
    if (!req.runID || !project || project.status !== "active" || project.codeFolder !== req.project?.codeFolder) {
      throw new CodingError("The project is unavailable or its folder has changed. Check the project and retry.", 409);
    }
    const folder = project.codeFolder;
    if (typeof folder !== "string" || !isAbsolute(folder)) {
      throw new CodingError("Set an absolute code folder for this project on the selected computer.", 400);
    }
    const cwd = allowedFolder(coding, folder);
    if (!cwd || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      throw new CodingError("The project folder is missing or not approved on this computer. Check its location and access.", 403);
    }
    return cwd;
  };
  const need = (id: string) => {
    const v = coding.get(id);
    if (!v) throw new CodingError("session not found", 404);
    return v;
  };
  // Ändert ein anderes Konto den Lauf, während die CLI startet, geht kein Auftrag mehr an die offene Sitzung.
  let closed = false;
  const stillOwn = (id: string) => {
    if (contained() && !closed) throw new CodingError("Someone else changed this task while it was starting. Start it again.", 409);
    return id;
  };
  return {
    chatgpt: () => chatgptStatusOf(coding, host),
    claude: () => claudePlanOf(coding, host),
    accountStatus: id=>accountStatus(coding,id),
    create: async (i) => coding.create({ ...(contained() ? { contained: closed = true } : {}), ...(req.runID && rights?.personal(req.runID) === false ? { run: { id: req.runID, personal: false } } : {}), account: i.account, agentId: i.agent, cwd: sessionFolder(i.cwd), mode: i.mode, effort: i.effort, model: i.model, thinking: i.thinking, purpose: i.purpose, connections: i.connections }),
    session: async (id) => need(id),
    prompt: async (id, prompt) => coding.prompt(stillOwn(id), prompt),
    promptImages: async (id, prompt, images) => coding.prompt(stillOwn(id), prompt, [], images),
    events: (id, since, waitMs, signal) => coding.events(id, since, waitMs, signal),
    inbox: (since, waitMs, signal) => coding.pendingPermissions(since, waitMs, signal),
    answer: async (itemId, optionId) => { coding.answer(itemId, optionId); },
    cancel: async (id) => coding.cancel(id),
    close: async (id) => coding.close(id),
  };
}
