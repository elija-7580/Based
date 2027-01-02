// BSD-223 Teil 2: Coding-Agent-Sitzungen über den Server (nur Owner). Die Logik liegt in `@based/brain`
// (`CodingSessions`); hier nur HTTP. Ereignisse und Freigabe-Inbox per Long-Poll (wie /sync/pull), damit jedes Gerät
// mitlesen und Freigaben beantworten kann. Aus, solange der Server ohne `--coding-root` startet.
import { validChatImages, agentStatus, CodingError, isComputeLevel, rankFiles, unapprovedKeys, type CodexLogin, type CodingSessions, type SessionRun } from "@based/brain";
import { claudeLoggedIn, codexLoginState, listSessionFiles, probeTools, readCliTranscript, scanCliSessions, testAgent, which } from "@based/brain/acp-node";
import type { WorkspaceStore } from "@based/core";
import { stat } from "node:fs/promises";
import type { CliSession } from "@based/brain";
import type { Logger } from "./log.js";
import { registerSessionGit } from "./session-git.js";
import { AgentHosts, registerAgentHosts } from "./agent-hosts.js";
import { Herdr } from "./herdr.js";
import { T3Code } from "./t3-code.js";
import { Orca } from "./orca.js";
import { registerPrograms } from "./agent-programs.js";
import { trackCodingWork, workOf, workPlace } from "./coding-work.js";
import { ResetQueue } from "./runtime-resume.js";
import { registerAccounts } from "./runtime-account-routes.js";
import { registerChatGPTLogin } from "./chatgpt-login.js";
import { registerClaudeLogin } from "./claude-login.js";
import { approvedValues, chatgptStatusOf, claudePlanOf, type CodingHost } from "./plan-backend.js";
import { error, json, type RouteResult, type Router } from "./router.js";

export type { CodingHost };

export const CODING_LONG_POLL_MS = 25_000;

function parse(body: Buffer): Record<string, unknown> {
  try {
    const v = JSON.parse(body.toString("utf8")) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** So long the answer waits for the account report. Later the chat starts without a proven subscription. */
const CLAUDE_REPORT_WAIT_MS = 3_000;

async function guarded(f: () => Promise<RouteResult> | RouteResult): Promise<RouteResult> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof CodingError) return error(e.message, e.status);
    throw e;
  }
}

/** `wait` in ms aus der Query (0…25 s). */
async function fileSize(path: string): Promise<number | undefined> {
  try { return (await stat(path)).size; } catch { return undefined; }
}

/** Wartet bis zu `ms`, ob die Datei über `since` Bytes wächst (Prüfung alle 300 ms – zuverlässig auch bei Anhängen). */
async function waitForGrowth(path: string, since: number, ms: number, signal: AbortSignal | undefined): Promise<number | undefined> {
  const end = Date.now() + ms;
  let size: number | undefined = since;
  while (Date.now() < end && !signal?.aborted) {
    await new Promise((r) => setTimeout(r, Math.min(300, Math.max(0, end - Date.now()))));
    size = await fileSize(path);
    if (size !== since) return size;
  }
  return size;
}

function waitParam(url: URL, max: number): number {
  const raw = Number(url.searchParams.get("wait") ?? 0);
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, max) : 0;
}

/** Was ein Lauf darf, für den eine App eine Sitzung öffnet (run-access.ts). `refused`: er beginnt hier nicht, mit Grund. `unknown`: dieser Server hat ihn nicht. */
export type SessionRights = (run: string) => { refused: string; unknown?: true } | { personal: boolean; computes: boolean };

/**
 * Der Lauf aus der Anfrage. Die App kann ihn nur weiter einschränken, nie freigeben. Gehört er einem anderen Server
 * (`elsewhere`, etwa beim lokalen Server eines Macs), gilt, was die App von dort weiß.
 */
function sessionRun(input: unknown, rights: SessionRights | undefined): { run?: SessionRun; contained?: true } {
  if (input === undefined) return {};
  const { id, personal, computes, elsewhere } = (typeof input === "object" && input ? input : {}) as Partial<Record<keyof SessionRun, unknown>>;
  if (typeof id !== "string" || !id) throw new CodingError("run needs an id", 400);
  const given = rights?.(id), known = given && !("refused" in given) ? given : undefined;
  if (given && "refused" in given && !(given.unknown && elsewhere === true)) throw new CodingError(given.refused, 403);
  return { run: { id, personal: personal !== false && known?.personal !== false }, ...(computes === false || known?.computes === false ? { contained: true } : {}) };
}

export function registerCodingRoutes(router: Router, coding: CodingSessions, log: Logger, longPollMs = CODING_LONG_POLL_MS, host?: CodingHost, store?: WorkspaceStore, rights?: SessionRights) {
  const profiles=host && registerAccounts(router,coding,host);
  registerSessionGit(router,coding);
  const stopChecks = profiles && host && registerPrograms(router, coding, host, profiles.root);
  const place = workPlace(profiles?.root);
  const untrack = store && trackCodingWork(coding, store, place, log);
  const hosts = profiles && new AgentHosts(coding, profiles, [new Herdr(coding, profiles), new T3Code(coding, profiles), new Orca(coding, profiles)], log);
  if (hosts) registerAgentHosts(router, hosts, longPollMs);
  const untrackHosts = store && hosts?.track(store);
  const resets = profiles && new ResetQueue(coding, profiles.root, message => log.warning(message));
  router.add("GET", "/coding/agents", () =>
    json({ cwd: coding.roots[0], agents: coding.agents().map((a) => ({ id: a.id, name: a.name, icon: a.icon, note: a.note })) }));

  router.add("GET", "/coding/sessions", () => json({ sessions: coding.list(), ...(coding.workspace && { place: coding.workspace.place }) }));

  router.add("POST", "/coding/sessions", ({ body }) => guarded(async () => {
    const b = parse(body);
    const agentId = str(b.agent), cwd = str(b.cwd);
    if (!agentId || !cwd) return error("agent and cwd are required", 400);
    const effort = isComputeLevel(b.effort) ? b.effort : undefined;
    const purpose = b.purpose === "chat" ? "chat" as const : undefined;
    const handoffFrom = str(b.handoffFrom);
    const limits = sessionRun(b.run, rights);
    const create = () => coding.create({ ...limits, agentId, cwd, carryTranscript: b.carryTranscript === true, account: str(b.account), mode: str(b.mode), resume: str(b.resume), handoffFrom, effort, model: str(b.model), thinking: str(b.thinking), purpose, ...(purpose && b.connections === "chat" ? { connections: "chat" as const } : {}), ...(purpose ? {} : { work: workOf(b.work) }) });
    const view = await (resets && handoffFrom ? resets.handoff(handoffFrom, create) : create());
    log.info("coding session", { agent: agentId, state: view.state, handoff: view.handoffFrom !== undefined });
    return json(view, view.state === "failed" ? 502 : 201);
  }));

  // Modelle und Denkstufen eines Abo-Agenten, gelesen aus seiner CLI (kurze Sitzung ohne Prompt, 30 min gemerkt).
  router.add("GET", "/coding/models", ({ url }) => guarded(async () => {
    const agent = url.searchParams.get("agent");
    if (!agent) return error("agent is required", 400);
    return json(await coding.models(agent, url.searchParams.get("refresh") === "1"));
  }));

  router.add("GET", "/coding/sessions/:id", ({ params }) => guarded(() => {
    const v = coding.get(params.id!);
    return v ? json(v) : error("session not found", 404);
  }));

  router.add("GET", "/coding/sessions/:id/events", ({ params, url, signal }) => guarded(async () => {
    const since = Number(url.searchParams.get("since") ?? 0);
    if (!Number.isInteger(since) || since < 0) return error("since must be a non-negative integer", 400);
    const { session, ...news } = await coding.events(params.id!, since, waitParam(url, longPollMs), signal);
    // Ein Chat braucht nur die Ereignisse. Die Sitzung trägt alle Befehle der CLI (viele KB) und ginge sonst mit jedem Wort mit.
    return json(url.searchParams.get("session") === "0" ? news : { ...news, session });
  }));

  router.add("POST", "/coding/sessions/:id/prompt-images", ({ params, body }) => guarded(() => {
    const { prompt, images } = parse(body);
    if (typeof prompt !== "string" || !prompt.trim() || !validChatImages(images)) return error("Invalid image request", 400);
    if (resets) resets.prompt(params.id!, prompt, [], images);
    else coding.prompt(params.id!, prompt, [], images);
    return json({ ok: true }, 202);
  }), { bodyLimit: 9 * 1024 * 1024 });

  router.add("POST", "/coding/sessions/:id/prompt", ({ params, body }) => guarded(() => {
    const b = parse(body);
    const text = str(b.prompt);
    if (!text?.trim()) return error("prompt is required", 400);
    const files = b.files === undefined ? [] : Array.isArray(b.files) && b.files.every((f) => typeof f === "string") ? (b.files as string[]) : undefined;
    if (!files || files.length > 50) return error("files must be a list of at most 50 paths", 400);
    if (resets) resets.prompt(params.id!, text, files);
    else coding.prompt(params.id!, text, files);
    return json({ ok: true }, 202);
  }));

  // BSD-313: Modus des Agenten (ACP availableModes), z. B. per ⇧Tab.
  router.add("POST", "/coding/sessions/:id/agent-mode", ({ params, body }) => guarded(async () => {
    const mode = str(parse(body).mode);
    if (!mode) return error("mode is required", 400);
    return json(await coding.setAgentMode(params.id!, mode));
  }));

  // BSD-313: @Dateien – nur Dateien unterhalb des Arbeitsordners der Sitzung (.gitignore beachtet).
  router.add("GET", "/coding/sessions/:id/files", ({ params, url }) => guarded(async () => {
    const view = coding.get(params.id!);
    if (!view) return error("session not found", 404);
    const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") ?? 30) || 30), 200);
    return json({ files: rankFiles(await listSessionFiles(view.cwd), url.searchParams.get("q") ?? "", limit) });
  }));

  router.add("POST", "/coding/sessions/:id/mode", ({ params, body }) => guarded(() => {
    const mode = str(parse(body).mode);
    if (!mode) return error("mode is required", 400);
    return json(coding.setMode(params.id!, mode));
  }));

  router.add("POST", "/coding/sessions/:id/cancel", ({ params }) => guarded(() => {
    coding.cancel(params.id!);
    return json({ ok: true });
  }));

  router.add("DELETE", "/coding/sessions/:id", ({ params }) => guarded(() => {
    resets?.stop(params.id!);
    coding.close(params.id!);
    return json({ ok: true });
  }));

  router.add("GET", "/coding/inbox", ({ url, signal }) => guarded(async () => {
    const raw = url.searchParams.get("since");
    const since = raw === null || raw === "" ? undefined : Number(raw);
    return json(await coding.pendingPermissions(since, waitParam(url, longPollMs), signal));
  }));

  router.add("POST", "/coding/inbox/:id", ({ params, body }) => guarded(() => {
    const b = parse(body);
    const optionId = b.optionId === null ? undefined : str(b.optionId);
    if (b.optionId !== null && optionId === undefined) return error("optionId (string or null to cancel) is required", 400);
    return coding.answer(params.id!, optionId) ? json({ ok: true }) : error("permission request not found (already answered?)", 404);
  }));

  if (!host) return untrack;

  router.add("GET","/coding/resets",({caller})=>caller?.kind==="owner"?json(resets!.list()):error("Owner access required",403));
  router.add("POST","/coding/resets/:id",({caller,params,body})=>guarded(async()=>{
    if(caller?.kind!=="owner")return error("Owner access required",403);
    const action = parse(body).action;
    if(action==="schedule")await resets!.schedule(params.id!);
    else if(action==="stop")resets!.stop(params.id!);
    else if (action === "retry") resets!.retry(params.id!);
    else return error("Choose schedule, retry or stop",400);
    return json(resets!.list());
  }),{bodyLimit:1024});

  // MARK: CLI-Verlauf (~/.claude/projects, ~/.codex/sessions), nur lesend
  router.add("GET", "/coding/history", async ({ url }) => {
    const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") ?? 400) || 400), 2000);
    return json({ sessions: await scanCliSessions(host.home, limit) });
  });
  // Live: `?since=<Bytes>&wait=<ms>` wartet, bis die Datei über `since` hinaus wächst (das CLI schreibt gerade), und
  // liefert dann das neue Transkript. `size` ist der nächste `since`. Ohne `since` sofort (wie bisher).
  const files = new Map<string, CliSession>();
  router.add("GET", "/coding/history/:tool/:id", async ({ params, url, signal }) => {
    const key = `${params.tool}:${params.id}`;
    let found = files.get(key);
    if (!found) {
      found = (await scanCliSessions(host.home, 100_000)).find((x) => x.tool === params.tool && x.id === params.id);
      if (!found) return error("conversation not found", 404);
      if (files.size > 200) files.clear();
      files.set(key, found);
    }
    const rawSince = url.searchParams.get("since");
    const since = rawSince === null || rawSince === "" ? undefined : Number(rawSince);
    let size = await fileSize(found.file);
    if (size === undefined) { files.delete(key); return error("conversation not found", 404); }
    if (since !== undefined && Number.isFinite(since) && size === since) {
      size = await waitForGrowth(found.file, since, waitParam(url, longPollMs), signal);
      if (size === since) return json({ size, unchanged: true });
    }
    const session = size !== found.sizeBytes ? { ...found, updatedAt: Date.now(), sizeBytes: size } : found;
    return json({ session, events: await readCliTranscript(found), size });
  });

  // MARK: Setup-Doctor
  router.add("GET", "/coding/doctor", async () => {
    const tools = await probeTools(host.env);
    const loggedIn = await claudeLoggedIn(host.home, approvedValues(host, "claude"));
    const codexPath = tools.find((t) => t.id === "codex")?.path;
    const codexLogin: CodexLogin | undefined = codexPath ? await codexLoginState(codexPath, host.env) : undefined;
    const found = new Set<string>();
    for (const a of coding.agents()) if (await which(a.command, host.env)) found.add(a.command);
    const agents = coding.agents().map((a) => agentStatus(a, tools, {
      claudeLoggedIn: loggedIn,
      unapprovedKeys: (id) => unapprovedKeys(id, host.env, host.approvedEnv[id] ?? []).filter((k) => !host.claudeSignIn || k !== "CLAUDE_CODE_OAUTH_TOKEN"),
      found: (c) => found.has(c),
      approveHint: (id, names) => `BASED_CODING_ENV="${id}=${[...(host.approvedEnv[id] ?? []), ...names].join(",")}" (restart the server)`,
      codexLogin,
    }));
    return json({ tools, agents });
  });

  // MARK: BSD-257 „Mit ChatGPT anmelden“: Codex-Login für Chat und Agenten (Based liest keine Token)
  registerChatGPTLogin(router, coding, host);
  router.add("GET", "/coding/chatgpt", async () => json(await chatgptStatusOf(coding, host)));
  // MARK: Claude-Abo über Claude Code: gleicher Weg wie ChatGPT über Codex (Based liest keine Token)
  registerClaudeLogin(router, coding, host);
  router.add("GET", "/coding/claude", async () => json(await claudePlanOf(coding, host, CLAUDE_REPORT_WAIT_MS)));
  router.add("POST", "/coding/doctor/:agent/test", async ({ params }) => {
    const agent = coding.agents().find((a) => a.id === params.agent);
    if (!agent) return error("unknown or disabled agent", 404);
    const r = await testAgent(coding.profile?.(agent) ?? agent, { cwd: host.home, baseEnv: host.env, approvedEnv: host.approvedEnv[agent.id] ?? [] });
    log.info("coding agent test", { agent: agent.id, ok: r.ok });
    return json(r);
  });
  return () => { stopChecks?.(); untrackHosts?.(); hosts?.dispose(); untrack?.(); resets?.dispose(); };
}
