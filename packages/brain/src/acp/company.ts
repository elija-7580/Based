// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Regeln für alle (agents/companyPolicy.ts) bei Agenten, die als fremdes Programm laufen. Eine CLI fragt nur, wenn ihre
// eigenen Einstellungen das verlangen: „auto-accept“, ihre Erlaubt-Liste oder ein Prüfer-Modell gehen an der Rückfrage
// vorbei. Deshalb bekommt sie beim Start eine strenge Einstellung mit. Welche, ist je CLI anders; für eine CLI, bei
// der Based das nicht kann, startet keine Sitzung, solange die Regeln ihre Arbeit betreffen.
import type { JSONValue } from "@based/core";
import { checkRunModel, companyAsksBeforeChanges, companyAsksCommands, companyGroup, companyLimitsCli, companyPolicies, ModelPolicyError, parseCompanyRules } from "../agents/companyPolicy.js";
import { PATH_PREFIX, type PermissionRule } from "../agents/permissions.js";
import type { AgentDefinition } from "./agents.js";
import { planModelValue } from "./plan-models.js";

/** Modi, in denen die CLI vor Änderungen fragt; der erste wird gesetzt. */
const ASKING_MODES: Readonly<Record<string, readonly string[]>> = { claude: ["default", "plan"], codex: ["read-only"] };

/** `undefined`: keine Regel betrifft diese CLI, alles wie ohne Regeln. */
export function askingModes(agentID: string): readonly string[] | undefined {
  return companyLimitsCli() ? ASKING_MODES[agentID] ?? [] : undefined;
}

export function cliRefusal(agent: AgentDefinition): string | undefined {
  return askingModes(agent.id)?.length === 0
    ? `${agent.name} can't be used here: the rules for all agents on this server limit what it may do, and Based can only enforce them for Claude Code and Codex.`
    : undefined;
}

/** Anbieter und Modell einer Sitzung, geschrieben wie in Läufen und in der Liste des Besitzers (`claude/auto`, `chatgpt/gpt-5@high`). */
export function sessionModelRef(agentID: string, choice: { model?: string | undefined; thinking?: string | undefined; effort?: string | undefined }): string {
  const level = choice.thinking ?? (choice.effort === "auto" ? undefined : choice.effort);
  return `${agentID === "codex" ? "chatgpt" : agentID}/${planModelValue(choice.model, level)}`;
}

/** Erlauben die Regeln für alle dieses Modell? Gilt für Chat und Coding-Sitzungen genauso wie für Läufe. */
export function modelRefusal(ref: string): string | undefined {
  try {
    checkRunModel(undefined, ref);
    return undefined;
  } catch (e) {
    if (e instanceof ModelPolicyError) return e.message;
    throw e;
  }
}

/** Gibt der Besitzer einzelne Modelle vor? Dann darf keine CLI still auf ihr Standardmodell ausweichen. */
export const modelsListed = (): boolean => companyPolicies().some((p) => p.execution?.models !== undefined);

// Der ACP-Adapter von Claude Code ersetzt einige Werkzeuge durch eigene (`mcp__acp__…`): beide Namen.
const CLAUDE = {
  code: ["Bash", "BashOutput", "KillShell", "Monitor", "mcp__acp__Bash"],
  files: ["Edit", "Write", "MultiEdit", "NotebookEdit", "mcp__acp__Edit", "mcp__acp__Write"],
  web: ["WebFetch", "WebSearch"],
  reads: ["Read", "Glob", "Grep", "LS", "NotebookRead", "mcp__acp__Read"],
  // Unteragenten, Fertigkeiten und Ressourcen: nur in Sitzungen mit Based-Werkzeugen gesperrt.
  helpers: ["Task", "Agent", "Skill", "ListMcpResourcesTool", "ReadMcpResourceTool", "ReadMcpResourceDirTool"],
} as const;

const claudeRule = (r: PermissionRule) => (r.pattern === undefined ? r.tool : `${r.tool}(${r.pattern})`);

/**
 * Läufe, die ein anderes Konto mitbestimmt, arbeiten nur mit den Werkzeugen von Based: ohne Befehle, Dateien und
 * eigene Verbindungen der CLI. Das lässt sich nur für Claude Code sicher einstellen; jede andere CLI startet dafür nicht.
 */
export function containedRefusal(agent: AgentDefinition): string | undefined {
  return agent.id === "claude" ? undefined
    : `Not started: someone else started this or wrote part of it, and ${agent.name} can't be kept away from the files on this computer. Use your Claude plan or an API key, or ask in chat in your own words.`;
}

const CONTAINED_ADAPTER = "@agentclientprotocol/claude-agent-acp";
/** Erste Version, die alle Einstellungen aus `containedSessionMeta` kennt; mit contained-cli.test.ts geprüft. */
const CONTAINED_ADAPTER_SINCE = [0, 82, 0] as const;

function versionAtLeast(version: JSONValue | undefined, least: readonly number[]): boolean {
  const parts = typeof version === "string" ? /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number) : undefined;
  const differs = parts?.findIndex((part, i) => part !== least[i]) ?? -1;
  return parts !== undefined && (differs < 0 || parts[differs]! > least[differs]!);
}

/**
 * Nur der neue Adapter von Claude Code setzt diese Einstellungen um. Es zählt, womit sich das laufende Programm bei
 * `initialize` meldet, nicht sein Befehl; ohne klare Angabe beginnt keine Sitzung.
 */
export function adapterRefusal(agentName: string, info: JSONValue): string | undefined {
  const { name, version } = table(info);
  return name === CONTAINED_ADAPTER && versionAtLeast(version, CONTAINED_ADAPTER_SINCE) ? undefined
    : `Someone else started this or wrote part of it, so ${agentName} may only use Based's tools. That needs a newer adapter. On the computer that runs Based, run “npm install -g ${CONTAINED_ADAPTER}@latest”, restart Based and try again.`;
}

/** Falls die CLI eines dieser Werkzeuge trotzdem anfragt: ablehnen, auch wenn jemand zustimmen würde. */
export const CONTAINED_RULES = ["Bash", "Edit", "Delete", "Move", "Read", "Search"].map((tool) => `deny ${tool}`).join("\n");

/** Lesen jeder Datei, für jeden Weg der CLI. */
const ANY_FILE = "Read(//**)";

/**
 * Nur der Auftrag selbst: ohne Anhänge, CLAUDE.md und eigenes Gedächtnis der CLI. Der neue Adapter ergänzt damit die
 * Umgebung der CLI. Ältere ersetzen sie dadurch ganz, samt Anmeldung; `adapterRefusal` lässt sie nicht zu.
 */
const CONTAINED_ENV = { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };

const table = (v: JSONValue | undefined) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v: JSONValue | undefined) => (Array.isArray(v) ? v : []);

/**
 * `_meta` einer solchen Sitzung: keine eingebauten Werkzeuge, MCP-Server oder Einstellungen (Hooks, Plugins) des
 * Rechners, und der Auftrag geht als reiner Text an das Modell. Mehrere Sperren zugleich, weil keine davon für jede
 * Version zugesagt ist; contained-cli.test.ts prüft die Wirkung an der echten CLI.
 */
export function containedSessionMeta(agentID: string): Record<string, JSONValue> {
  const company = companySessionMeta(agentID) as { claudeCode: { options: Record<string, JSONValue> } } | undefined;
  const options = company?.claudeCode.options ?? {};
  const settings = table(options.settings), permissions = table(settings.permissions);
  return { claudeCode: { options: {
    ...options, tools: [], skills: [], strictMcpConfig: true, settingSources: [], verbatimPrompts: true,
    env: { ...table(options.env), ...CONTAINED_ENV },
    settings: { ...settings, autoMemoryEnabled: false, permissions: { ...permissions, deny: [...list(permissions.deny), ANY_FILE] } },
    // Zusätzlich zu `tools: []` auch namentlich.
    disallowedTools: [...new Set([...list(options.disallowedTools), ...CLAUDE.code, ...CLAUDE.files, ...CLAUDE.reads, ...CLAUDE.web, ...CLAUDE.helpers, ANY_FILE])],
  } } };
}

/** CLI und Adapter führen Text, der mit „/“ beginnt, als eigenen Befehl aus. In einer solchen Sitzung ist er nur Text. */
export const containedPrompt = (text: string): string => (/^\s*\//.test(text) ? `Request:\n${text}` : text);

/** `_meta` für `session/new`: Claude Code sperrt und fragt damit selbst, unabhängig von den Einstellungen des Nutzers. */
export function companySessionMeta(agentID: string): Record<string, JSONValue> | undefined {
  if (agentID !== "claude" || !companyLimitsCli()) return undefined;
  const deny: string[] = [], ask: string[] = [];
  for (const g of ["code", "files", "web"] as const) {
    const effect = companyGroup(g) ?? ((g !== "web" && companyAsksBeforeChanges()) || (g === "code" && companyAsksCommands()) ? "ask" : undefined);
    if (effect) (effect === "deny" ? deny : ask).push(...CLAUDE[g]);
  }
  for (const p of companyPolicies()) for (const r of parseCompanyRules(p.rules ?? "").rules) {
    if (r.tool.toLowerCase().startsWith("based.") || r.pattern?.toLowerCase().startsWith(PATH_PREFIX)) continue;
    (r.effect === "deny" ? deny : ask).push(claudeRule(r));
  }
  return { claudeCode: { options: {
    disallowedTools: deny,
    // Eigene MCP-Server der CLI kennt Based nicht; bei eingeschränkten Verbindungen bleiben nur die von Based.
    ...(companyGroup("connections") ? { strictMcpConfig: true } : {}),
    settings: { permissions: { deny, ask, defaultMode: "default", disableBypassPermissionsMode: "disable", disableAutoMode: "disable" } },
  } } };
}

/** Wie `companySessionMeta`, dazu ohne die Verbindungen, die der Besitzer in der CLI selbst eingerichtet hat. Nur Claude Code lässt sie sich so nehmen. */
export function impersonalSessionMeta(agentID: string): Record<string, JSONValue> | undefined {
  const company = companySessionMeta(agentID) as { claudeCode: { options: Record<string, JSONValue> } } | undefined;
  return agentID === "claude" ? { claudeCode: { options: { ...company?.claudeCode.options, strictMcpConfig: true } } } : company;
}

/** Codex: Sandbox nur lesend, Rückfragen an den Menschen statt an ein Prüfer-Modell. Andere Agenten unverändert. */
export function companyAgent(agent: AgentDefinition): AgentDefinition {
  if (agent.id !== "codex" || !companyLimitsCli()) return agent;
  const config: Record<string, JSONValue> = {
    sandbox_mode: "read-only", approval_policy: "untrusted", approvals_reviewer: "user",
    ...(companyGroup("web") ? { web_search: "disabled" } : {}),
    ...(companyGroup("code") === "deny" ? { features: { shell_tool: false, unified_exec: false } } : {}),
  };
  let own: Record<string, JSONValue> = {};
  try { own = JSON.parse(agent.env.CODEX_CONFIG ?? "{}") as Record<string, JSONValue>; } catch { /* unlesbar: nur unsere */ }
  const features = { ...table(own.features), ...table(config.features) };
  const flags = Object.entries(config).flatMap(([k, v]) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.entries(v).map(([sub, x]) => `${k}.${sub}=${JSON.stringify(x)}`) : [`${k}=${JSON.stringify(v)}`]);
  return {
    ...agent,
    args: [...agent.args, ...flags.flatMap((f) => ["-c", f])],
    env: { ...agent.env, INITIAL_AGENT_MODE: "read-only", CODEX_CONFIG: JSON.stringify({ ...own, ...config, ...(Object.keys(features).length ? { features } : {}) }) },
  };
}
