// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Regeln des Besitzers für alle Agenten eines Servers (24.12.2026). Die persönlichen Berechtigungen (permissions.ts)
// kann jeder für sich lockern; diese hier gelten darüber und können nur verschärfen: das Ergebnis ist immer das
// strengere von beiden. Ohne gesetzte Regeln ändert sich nichts.
// Die Wahrheit liegt am Server (Tabelle, apps/server/src/agent-policy.ts). Ein Record mit fester ID trägt sie per Sync
// in jede App, weil Chat und Läufe dort auch ohne Server arbeiten.
import { z } from "zod";
import type { Block, WorkspaceStore } from "@based/core";
import { mainArgument, pagePathCandidates, parseLayer, ruleArguments, ruleMatches, ruleText, targetPage, touchedPages, type PermissionCall, type PermissionEffect, type PermissionRule, type Permissions } from "./permissions.js";

export const COMPANY_POLICY_TYPE = "agentPolicy";
/** Feste ID je Workspace, wie die des Hauptagenten. */
export const COMPANY_POLICY_ID = "00000000-0000-4000-8000-0000000c0a17";
/** Feld im Record (wie `FIELD` in records.ts). */
const COMPANY_POLICY_FIELD = "policy";
export const COMPANY_RULES_MAX = 20_000;

export type CompanyEffect = "ask" | "deny";

// Exact provider/model references, including the access route. Empty lists deliberately block all.
const executionSchema = z.strictObject({
  providers: z.array(z.string().regex(/^[a-zA-Z0-9._-]+$/)).optional(),
  models: z.array(z.string().regex(/^[a-zA-Z0-9._-]+\/\S+$/)).optional(),
  // Only for unbound schedules on a default subscription. No keys or named account profiles.
  subscriptionFallback: z.enum(["claude/auto", "chatgpt/auto"]).optional(),
  monthlyBudgetEUR: z.number().finite().nonnegative().optional(),
});

export interface CompanyPolicy {
  execution?: z.infer<typeof executionSchema>;
  v: 1;
  /** Vor jeder Änderung fragen, auch wo jemand „Work freely“ oder eine Erlaubt-Regel gesetzt hat. */
  askBeforeChanges?: boolean;
  /** Bereiche (siehe `COMPANY_GROUPS`); fehlt einer, gilt dort nur die persönliche Einstellung. */
  groups?: Partial<Record<CompanyGroup, CompanyEffect>>;
  /** Weitere Regeln, eine je Zeile; nur `ask` und `deny`. */
  rules?: string;
}

/** So liegt die Regel im Record: `updatedAt` (ms) entscheidet unter mehreren Servern, welche Fassung gilt. */
export interface CompanyPolicyData extends CompanyPolicy {
  updatedAt: number;
}

// Ganze Namen, keine Endungen: `github_close_issue` endet wie das lesende `github_issue`.
const CALENDAR_READS = /^(?:workspace_)?calendar_(?:events|find|free|list|read|search|status)$/;
const GITHUB_READS = /^github_(?:issues?|(?:list|read|search|find)(?:_\w+)?|status)$/;
const external = (n: string) => n.startsWith("mcp__");
// Ein Buchungslink ist beides: eine Seite, die andere öffnen, und ein Weg, Termine in den Kalender zu schreiben.
// Der Name steht hier und nicht als Import, damit diese Datei ohne das Kalender-Modul auskommt (Test hält beide gleich).
const BOOKING_CREATE_TOOL = "booking_link_create";

/**
 * Bereiche, die der Besitzer mit einem Klick einschränkt. Die Zuordnung steht im Code, nicht in den Daten: ein neues
 * Werkzeug fällt damit auch bei schon gesetzten Regeln in seinen Bereich. `n` ist der bloße Name in Kleinschrift.
 */
export const COMPANY_GROUPS = {
  mail: { label: "Send messages", hint: "Emails, replies and calendar invitations", match: (n: string) => n === "mail_send" || n === "calendar_invite" || (external(n) && /(?:^|_)(?:send|reply|forward|invite)/.test(n.replace(/^mcp__.+?__/, ""))) },
  calendar: { label: "Change calendars", hint: "Create, move and delete events", match: (n: string) => (/^(?:workspace_)?calendar_/.test(n) && !CALENDAR_READS.test(n)) || n === BOOKING_CREATE_TOOL },
  github: { label: "Change GitHub", hint: "Comments, labels and closing issues", match: (n: string) => n.startsWith("github_") && !GITHUB_READS.test(n) },
  connections: { label: "Use connected apps", hint: "Every tool of a connection, reading included", match: (n: string) => external(n) || n.startsWith("cloud_drive_") || n.startsWith("secret_") },
  web: { label: "Use the web", hint: "Search, open pages and work in a browser", match: (n: string) => ["web", "webfetch", "websearch", "fetch"].includes(n) || n.startsWith("web_") || n.startsWith("browser_") },
  code: { label: "Run commands and code", hint: "Terminal, Python and control of apps on a computer", match: (n: string) => ["bash", "shell", "execute", "python", "device_run", "desktop_control", "local_app_control", "secret_ssh"].includes(n) },
  files: { label: "Change files on computers", hint: "Files in the folders of Claude Code, Codex and connected computers", match: (n: string) => ["edit", "write", "multiedit", "notebookedit", "delete", "move", "device_files"].includes(n) || (n.startsWith("cloud_drive_") && !/_(?:list|read_text)$/.test(n)) },
  share: { label: "Share pages", hint: "Links that others can open", match: (n: string) => (/^share_|_share$/.test(n) && n !== "revoke_share") || n === BOOKING_CREATE_TOOL },
  delete: { label: "Delete", hint: "Move pages and files to the trash, or remove them for good", match: (n: string) => /^(?:delete$|delete_|trash_)|_delete(?:_|$)|^(?:drive_trash|empty_trash|crm_merge)$/.test(n) },
  automation: { label: "Start other agents", hint: "New routines, plans and tasks for agents", match: (n: string) => ["create_schedule", "update_schedule", "schedule", "create_plan", "start_plan", "plan_graph", "spawn_agent", "create_run", "delegate_task", "start_background_task", "assign_task", "retry_run", "task_assign", "ask_main_agent"].includes(n) },
} as const satisfies Record<string, { label: string; hint: string; match: (name: string) => boolean }>;

export type CompanyGroup = keyof typeof COMPANY_GROUPS;
export const COMPANY_GROUP_IDS = Object.keys(COMPANY_GROUPS) as CompanyGroup[];

/** Regeltext des Besitzers: nur `ask` und `deny`; alles andere steht in `errors`. */
export function parseCompanyRules(text: string): { rules: PermissionRule[]; errors: string[] } {
  const layer = parseLayer(text);
  const errors = [...layer.errors];
  if (layer.mode) errors.push(`mode ${layer.mode}`);
  for (const r of layer.rules) if (r.effect === "allow") errors.push(ruleText(r));
  return { rules: layer.rules.filter((r) => r.effect !== "allow"), errors };
}

/** Eingabe streng prüfen (Server). Unbekanntes wird abgelehnt, statt still nicht zu gelten. */
export function checkCompanyPolicy(input: unknown): { ok: true; policy: CompanyPolicy } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!input || typeof input !== "object" || Array.isArray(input)) return bad("expected rules as an object");
  const { v, askBeforeChanges, groups, execution, rules, ...rest } = input as Record<string, unknown>;
  const limits = executionSchema.optional().safeParse(execution);
  if (!limits.success) return bad("invalid execution limits");
  const unknown = Object.keys(rest)[0];
  if (unknown !== undefined) return bad(`unknown field: ${unknown}`);
  if (v !== undefined && v !== 1) return bad("this server does not know these rules yet; update it first");
  if (askBeforeChanges !== undefined && typeof askBeforeChanges !== "boolean") return bad("askBeforeChanges must be true or false");
  if (groups !== undefined && (!groups || typeof groups !== "object" || Array.isArray(groups))) return bad("groups must be an object");
  const out: Partial<Record<CompanyGroup, CompanyEffect>> = {};
  for (const [k, e] of Object.entries(groups ?? {})) {
    if (!Object.hasOwn(COMPANY_GROUPS, k)) return bad(`unknown area: ${k}`);
    if (e !== "ask" && e !== "deny") return bad(`${k} must be ask or deny`);
    out[k as CompanyGroup] = e;
  }
  if (rules !== undefined && typeof rules !== "string") return bad("rules must be text");
  const text = (rules ?? "").trim();
  if (text.length > COMPANY_RULES_MAX) return bad("too many rules");
  const errors = parseCompanyRules(text).errors;
  if (errors.length) return bad(`only ask and deny rules are possible here: ${errors[0]!.slice(0, 200)}`);
  const key = unknownRuleKey(text);
  if (key !== undefined) return bad(`unknown field in the rules: ${key.slice(0, 200)}`);
  return { ok: true, policy: { v: 1, ...(limits.data && { execution: limits.data }), ...(askBeforeChanges ? { askBeforeChanges: true } : {}), ...(Object.keys(out).length ? { groups: out } : {}), ...(text ? { rules: text } : {}) } };
}

/** Schlüssel einer Regel in JSON-Form, die Based nicht kennt: ein Tippfehler darin hieße, dass sie nicht gilt. */
function unknownRuleKey(text: string): string | undefined {
  if (!text.startsWith("{")) return undefined;
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    const nested = v.permissions !== undefined;
    return (nested ? Object.keys(v).find((k) => k !== "permissions") : undefined)
      ?? Object.keys((nested ? v.permissions : v) as object).find((k) => !["deny", "ask", "allow", "defaultMode"].includes(k));
  } catch { return undefined; }
}

/**
 * Gespeicherte oder empfangene Fassung lesen. Anders als eine Eingabe wird sie nie verworfen: was lesbar ist, gilt
 * weiter, und was sich nicht lesen lässt (beschädigt, oder von einer neueren Version), macht sie strenger statt
 * weiter – es wird dann vor jeder Änderung gefragt.
 */
export function readCompanyPolicy(raw: unknown): CompanyPolicy | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) return { v: 1, askBeforeChanges: true };
  const { v, askBeforeChanges, groups, execution, rules, updatedAt: _, ...rest } = raw as Record<string, unknown>;
  const limits = executionSchema.optional().safeParse(execution);
  const safe = limits.success ? limits.data : { models: [] };
  let unread = !limits.success || (v !== undefined && v !== 1) || Object.keys(rest).length > 0 || (askBeforeChanges !== undefined && typeof askBeforeChanges !== "boolean");
  const known: Partial<Record<CompanyGroup, CompanyEffect>> = {};
  if (groups !== undefined && (!groups || typeof groups !== "object" || Array.isArray(groups))) unread = true;
  else for (const [k, e] of Object.entries(groups ?? {})) {
    if (!Object.hasOwn(COMPANY_GROUPS, k)) unread = true;
    // Ein bekannter Bereich mit unbekannter Wirkung war als Einschränkung gemeint: gesperrt.
    else known[k as CompanyGroup] = e === "ask" ? "ask" : "deny";
  }
  if (rules !== undefined && typeof rules !== "string") unread = true;
  const text = typeof rules === "string" ? rules.trim() : "";
  if (text && parsedRules(text).unread) unread = true;
  return { v: 1, ...(safe && { execution: safe }), ...(askBeforeChanges === true || unread ? { askBeforeChanges: true } : {}), ...(Object.keys(known).length ? { groups: known } : {}), ...(text ? { rules: text } : {}) };
}

/** Schränkt diese Fassung überhaupt etwas ein? */
export const limitsAnything = (p: CompanyPolicy | undefined): p is CompanyPolicy =>
  !!p && (Object.keys(p.execution ?? {}).length > 0 || p.askBeforeChanges === true || Object.keys(p.groups ?? {}).length > 0 || !!p.rules?.trim());

/**
 * Regeln aus dem Record, auch in einer Fassung, die diese Version nicht kennt (`readCompanyPolicy` liest sie). `undefined`
 * heißt nur: es gibt keinen Record. Fehlt ihm der Inhalt, wird vor Änderungen gefragt.
 */
export function companyPolicyOf(b: Block | undefined): CompanyPolicyData | undefined {
  if (!b || b.type !== COMPANY_POLICY_TYPE || b.trashedAt !== undefined) return undefined;
  const v = (b.props as Record<string, unknown> | undefined)?.[COMPANY_POLICY_FIELD];
  return v !== null && typeof v === "object" && !Array.isArray(v) ? v as CompanyPolicyData : { v: 1, askBeforeChanges: true, updatedAt: 0 };
}

export const companyPolicyRecord = (store: WorkspaceStore): CompanyPolicyData | undefined => companyPolicyOf(store.blocks.get(COMPANY_POLICY_ID));

// MARK: die gerade geltenden Regeln

type Source = () => CompanyPolicy | undefined;
const sources = new Map<Source, WorkspaceStore | undefined>();

/**
 * Quelle der Regeln anmelden (Server: seine Tabelle, App: der Record). Sie wird bei jeder Prüfung neu gelesen, also
 * gilt eine Änderung auch für schon laufende Agenten. Mehrere Quellen: das Strengste aus allen. Gibt das Abmelden zurück.
 */
export function addCompanyPolicySource(source: Source, store?: WorkspaceStore): () => void {
  const own: Source = () => source();
  sources.set(own, store);
  return () => { sources.delete(own); };
}

export function companyPolicies(store?: WorkspaceStore): CompanyPolicy[] {
  const policies = [...sources].filter(([, owner]) => !store || !owner || owner === store);
  const values = policies.map(([source]) => readCompanyPolicy(source()));
  if (store && !policies.some(([, owner]) => owner === store)) values.push(readCompanyPolicy(companyPolicyRecord(store)));
  return values.filter(limitsAnything);
}

export class ModelPolicyError extends Error {
  constructor(message = "Stopped: this model is not allowed by the workspace rules.") { super(message); }
}

/** Re-read the authoritative source at each reservation, including summary and consultation calls. Without a store: every rule known to this process. */
export function checkRunModel(store: WorkspaceStore | undefined, ref: string | undefined): number | undefined {
  let cap: number | undefined;
  for (const { execution } of companyPolicies(store)) {
    if (!execution) continue;
    const { providers, models, monthlyBudgetEUR } = execution;
    if ((providers || models) && (!ref || !ref.includes("/") || (providers && !providers.includes(ref.split("/")[0]!))
      || (models && !models.includes(ref)))) throw new ModelPolicyError();
    if (monthlyBudgetEUR !== undefined) cap = Math.min(cap ?? Infinity, monthlyBudgetEUR);
  }
  return cap;
}

/** An alternative needs explicit consent and both routes must pass every workspace restriction. */
export function subscriptionFallback(store: WorkspaceStore, source: string): string | undefined {
  if (source !== "claude/auto" && source !== "chatgpt/auto") return;
  const target = source === "claude/auto" ? "chatgpt/auto" : "claude/auto";
  const choices = companyPolicies(store).flatMap(p => p.execution?.subscriptionFallback ?? []);
  if (!choices.length || choices.some(choice => choice !== target)) return;
  try {
    checkRunModel(store, source);
    checkRunModel(store, target);
    return target;
  } catch (e) {
    if (!(e instanceof ModelPolicyError)) throw e;
    return;
  }
}

/** Fassung der geltenden Regeln, um eine Änderung zu erkennen. */
export const companyPolicyKey = (): string => JSON.stringify(companyPolicies());

export interface CompanyVerdict { effect: CompanyEffect; reason: string }

interface ParsedRules { rules: readonly PermissionRule[]; /** Zeilen, die sich nicht lesen ließen. */ unread: boolean }
const parsed = new Map<string, ParsedRules>();
function parsedRules(text: string): ParsedRules {
  let r = parsed.get(text);
  if (!r) {
    if (parsed.size > 20) parsed.clear();
    r = { rules: parseCompanyRules(text).rules, unread: parseLayer(text).errors.length > 0 };
    parsed.set(text, r);
  }
  return r;
}
const rulesOf = (text: string | undefined): readonly PermissionRule[] => (text?.trim() ? parsedRules(text).rules : []);

/** Namen eines Aufrufs: wie in den Regeln (`based.x`, `mcp__app__x`) und bloß (für die Bereiche). */
function namesOf(tool: string): { rule: string[]; bare: string } {
  const own = /^(?:based\.|mcp__based__)(.+)$/i.exec(tool)?.[1];
  // `based.mcp__linear__x`: ein Werkzeug einer Verbindung, dem ein Lauf „based.“ voranstellt.
  if (own && !/^mcp__/i.test(own)) return { rule: ["based." + own, own], bare: own.toLowerCase() };
  return { rule: [own ?? tool], bare: (own ?? tool).toLowerCase() };
}

/** Diese Bereiche ließen sich mit einem Befehl umgehen (`rm`, `curl`, `gh`): sind sie eingeschränkt, fragt auch jeder Befehl. */
const SHELL_REACHES = ["web", "files", "delete", "github"] as const satisfies readonly CompanyGroup[];
const isShell = (name: string) => ["bash", "shell", "execute"].includes(name);

/** Bereich, wegen dem Befehle fragen, obwohl sie selbst nicht eingeschränkt sind. */
const aroundOf = (p: CompanyPolicy) => SHELL_REACHES.find((g) => p.groups?.[g]);
export const companyAsksCommands = (): boolean => companyPolicies().some((p) => aroundOf(p) !== undefined);

const inside = (g: CompanyGroup, name: string) => COMPANY_GROUPS[g].match(name);

function verdictOf(p: CompanyPolicy, call: PermissionCall, write: boolean): CompanyVerdict | undefined {
  const names = [call.tool, ...(call.names ?? [])].map(namesOf);
  const rules = rulesOf(p.rules).filter((r) => names.some((n) => n.rule.some((tool) =>
    ruleMatches(r, { ...call, tool }) || (call.args ?? []).some((argument) => ruleMatches(r, { ...call, tool, argument })))));
  const groups = COMPANY_GROUP_IDS.filter((g) => p.groups?.[g] && names.some((n) => inside(g, n.bare)));
  for (const effect of ["deny", "ask"] as const) {
    const group = groups.find((g) => p.groups![g] === effect);
    if (group) return { effect, reason: `rule for everyone: “${COMPANY_GROUPS[group].label}” is ${effect === "deny" ? "blocked" : "always asked"}` };
    const rule = rules.find((r) => r.effect === effect);
    if (rule) return { effect, reason: `rule for everyone “${ruleText(rule)}”` };
  }
  const around = names.some((n) => isShell(n.bare)) ? aroundOf(p) : undefined;
  if (around) return { effect: "ask", reason: `rule for everyone: commands could get around “${COMPANY_GROUPS[around].label}”` };
  return p.askBeforeChanges && write ? { effect: "ask", reason: "rule for everyone: ask before changes" } : undefined;
}

/** Was die Regeln für alle zu diesem Aufruf sagen; `undefined`: nichts, dann gilt die persönliche Einstellung allein. */
export function companyVerdict(call: PermissionCall, write: boolean, store?: WorkspaceStore): CompanyVerdict | undefined {
  let ask: CompanyVerdict | undefined;
  for (const p of companyPolicies(store)) {
    const v = verdictOf(p, call, write);
    if (v?.effect === "deny") return v;
    ask ??= v;
  }
  return ask;
}

/**
 * Aufruf mit allem, worauf eine Regel für alle zielen kann. Jede Stelle, die einen echten Aufruf prüft, baut ihn hier:
 * fehlte einer der Name, die Adresse oder der Pfad, griffe eine Regel mit Muster dort nicht. `paths` weglassen, wenn
 * sie sich nicht ermitteln ließen; nennt der Aufruf Seiten, gelten einschränkende Pfad-Regeln dann als getroffen.
 */
export function companyCall(tool: string, input: unknown, paths?: readonly string[]): PermissionCall {
  const args = ruleArguments(input);
  const unknown = paths === undefined && (touchedPages(input).length > 0 || namesOf(tool).bare === "empty_trash");
  return { tool: ruleName(tool), argument: mainArgument(input as Record<string, unknown>) ?? args[0], args, ...(paths ? { paths } : {}), ...(unknown ? { pathsUnknown: true } : {}) };
}

/** Wie `companyVerdict`, dort wo der Store selbst da ist. `ids`: weitere Seiten, die der Aufruf berührt. */
export function companyVerdictIn(store: WorkspaceStore, tool: string, input: unknown, write: boolean, ids?: readonly string[]): CompanyVerdict | undefined {
  if (companyPolicies(store).length === 0) return undefined;
  const pages = [...new Set([...touchedPages(input), ...(ids ?? [])])];
  const whole = namesOf(tool).bare === "empty_trash" && ids === undefined;
  const found = pages.map((id) => pagePathCandidates(store, id));
  const call = companyCall(tool, input, whole ? undefined : found.flat());
  // Es gibt den Record, aber nicht die Seite, auf der er liegt. Kennungen von woanders (Mail, Termine) zählen nicht.
  const lost = pages.some((id, i) => found[i]!.length === 0 && (store.blocks.has(id) || store.databases.has(id) || store.views.has(id)));
  return companyVerdict(lost ? { ...call, pathsUnknown: true } : call, write, store);
}

/** Wie `companyVerdictIn`, wenn die Pfade erst erfragt werden müssen. Scheitert das, gelten sie als unbekannt. */
export async function companyCheck(tool: string, input: unknown, write: boolean, pathsOf?: (ids: readonly string[]) => Promise<readonly string[]> | readonly string[]): Promise<{ call: PermissionCall; verdict: CompanyVerdict | undefined } | undefined> {
  if (companyPolicies().length === 0) return undefined;
  const ids = touchedPages(input);
  let paths: readonly string[] | undefined;
  if (ids.length && pathsOf) try { paths = await pathsOf(ids); } catch { /* unbekannt */ }
  const call = companyCall(tool, input, paths);
  return { call, verdict: companyVerdict(call, write) };
}

/**
 * Ein Projekt zählt für die Regeln unter Name und Kennung, egal wie der Aufruf es nennt. Eine Routine gehört zu ihrem
 * gespeicherten Projekt (`scheduleProjectID`).
 */
export function projectArguments(input: unknown, projects: readonly { id: string; name: string }[], scheduleProjectID?: string): string[] {
  const o = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const refs = [o.project, o.project_id, o.projectID, o.projectName, scheduleProjectID].filter((x): x is string => typeof x === "string" && x !== "");
  return [...new Set(refs.flatMap((ref) => {
    const p = projects.find((x) => x.id === ref) ?? projects.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
    return p ? [p.id, p.name] : [];
  }))];
}

/** Was `callRules` für einen Werkzeugaufruf eines Modells braucht; der Host liest es, bevor er fragt. */
export interface CallFacts {
  /** Je genannter Seite ihre Pfade; `undefined`: sie ließen sich nicht ermitteln. */
  paths?: ReadonlyMap<string, readonly string[]> | undefined;
  projects?: readonly { id: string; name: string }[] | undefined;
  scheduleProjectID?: string | undefined;
}

/**
 * Was persönliche Regeln und Regeln für alle zu einem Aufruf in Chat oder Lauf sagen. Eine Erlaubnis zählt für die
 * Zielseite. Einschränken können auch die anderen Seiten des Aufrufs, und bei einer Verbindung der Name, unter dem sie
 * überall sonst steht (`mcp__linear__create_issue`).
 */
export function callRules(perms: Permissions, name: string, input: unknown, facts: CallFacts = {}): PermissionEffect | undefined {
  const { paths } = facts, target = targetPage(input as Record<string, unknown>);
  const args = [...new Set([...ruleArguments(input), ...projectArguments(input, facts.projects ?? [], facts.scheduleProjectID)])];
  const asked: PermissionCall = { tool: "based." + name, argument: mainArgument(input as Record<string, unknown>), args, paths: target ? paths?.get(target) : undefined, pathsUnknown: paths === undefined && touchedPages(input).length > 0 };
  // `write: false`: ob der Aufruf etwas ändert, weiß erst `executeTool` und prüft die Regeln für alle dort noch einmal.
  let verdict = perms.ruleVerdict(asked, false)?.effect;
  const tighter: PermissionCall[] = paths && paths.size > (target ? 1 : 0) ? [{ ...asked, paths: [...paths.values()].flat() }] : [];
  if (ruleName(name) !== asked.tool) tighter.push({ ...asked, tool: ruleName(name) });
  for (const other of tighter) {
    const effect = perms.ownRules(other)?.effect;
    if (effect === "deny" || (effect === "ask" && verdict !== "deny") || (effect === "allow" && verdict === undefined && other.tool !== asked.tool)) verdict = effect;
  }
  return verdict;
}

export const companyAsksBeforeChanges = () => companyPolicies().some((p) => p.askBeforeChanges === true);

/** Aufruf eines Based-Werkzeugs unter seinem Namen in den Regeln (`create_page` → `based.create_page`). */
export const ruleName = (tool: string) => (/^(?:based\.|mcp__)/i.test(tool) ? tool : "based." + tool);

// MARK: Abo-Agenten (Claude Code, Codex …)

/** Strengster Stand eines Bereichs über alle Quellen. */
export function companyGroup(g: CompanyGroup): CompanyEffect | undefined {
  const all = companyPolicies().map((p) => p.groups?.[g]);
  return all.includes("deny") ? "deny" : all.includes("ask") ? "ask" : undefined;
}

/** Betreffen die Regeln, was eine Agenten-CLI auf ihrem Rechner selbst tut (nicht über die Werkzeuge von Based)? */
export function companyLimitsCli(): boolean {
  return companyPolicies().some((p) => p.askBeforeChanges === true || !!p.rules?.trim()
    || (["web", "code", "files", "connections", "delete", "github"] as const).some((g) => p.groups?.[g]));
}
