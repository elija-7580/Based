// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// `based hook <program>` (28.12.2026): ein Hook von Claude Code, Codex oder OpenCode. Er merkt sich, welchen Lauf die
// Sitzung bei Based eingetragen hat (aus der Antwort von `create_run`), und meldet danach von selbst: wartet auf den
// Nutzer, arbeitet wieder, Sitzung zu Ende. Ergebnis und „done“ meldet weiter der Agent.
//
// Ein Hook darf die Arbeit nie stören: Fehler bleiben still, und er entscheidet nie über eine Freigabe.
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runsDir } from "./agent-programs.js";

export interface HookInput {
  hook_event_name?: string;
  session_id?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  [k: string]: unknown;
}

type OpenRuns = { runs: Record<string, "running" | "needsYou">; checkedAt?: number };
/** Ruft ein Werkzeug am Server auf und gibt seinen Text zurück (auch den einer Ablehnung). */
export type HookCall = (tool: string, args: Record<string, unknown>) => Promise<string>;

/** So oft fragt eine arbeitende Sitzung nach, ob der Nutzer ihren Lauf in Based abgebrochen hat. */
const CHECK_MS = 30_000;
/** Reste abgestürzter Sitzungen: danach zählt eine Datei nicht mehr. */
const STALE_MS = 14 * 24 * 3600_000;

const REGISTERED = /Registered your run \(run id: ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)/i;
const CANCELLED = "was cancelled in Based";
const ENDED = "The session ended before the agent reported a result.";

const obj = (v: unknown): Record<string, unknown> => {
  if (typeof v === "string") { try { return obj(JSON.parse(v)); } catch { return {}; } }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
};

/** `run_tool {name, args}` → gemeintes Werkzeug und seine Argumente. */
function toolCall(i: HookInput): { name: string; args: Record<string, unknown> } {
  const name = /(?:^|_)(create_run|update_run|run_tool)$/.exec(i.tool_name ?? "")?.[1] ?? "";
  const input = obj(i.tool_input);
  return name === "run_tool" ? { name: typeof input.name === "string" ? input.name : "", args: obj(input.args) } : { name, args: input };
}

export class OpenRunFiles {
  private readonly dir: string;
  constructor(home: string) { this.dir = runsDir(home); }
  private path(session: string) { return join(this.dir, session + ".json"); }
  read(session: string): OpenRuns {
    try {
      const runs = obj(obj(readFileSync(this.path(session), "utf8")).runs);
      const at = obj(readFileSync(this.path(session), "utf8")).checkedAt;
      return { runs: Object.fromEntries(Object.entries(runs).map(([id, s]) => [id, s === "needsYou" ? "needsYou" : "running"])), ...(typeof at === "number" ? { checkedAt: at } : {}) };
    } catch { return { runs: {} }; }
  }
  write(session: string, state: OpenRuns, now = Date.now()) {
    if (Object.keys(state.runs).length) {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.path(session)}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, this.path(session));
      return;
    }
    rmSync(this.path(session), { force: true });
    // Ein leerer Ordner heißt „niemand arbeitet“: ohne ihn starten die Hooks nichts.
    try {
      for (const f of readdirSync(this.dir)) if (now - statSync(join(this.dir, f)).mtimeMs > STALE_MS) rmSync(join(this.dir, f), { force: true });
      rmdirSync(this.dir);
    } catch { /* andere Sitzungen arbeiten noch */ }
  }
}

/** Verarbeitet ein Ereignis. Rückgabe: Text für stdout (Hinweis an das Modell) oder nichts. */
export async function handleHook(input: HookInput, files: OpenRunFiles, call: HookCall, now = Date.now()): Promise<string | undefined> {
  const session = input.session_id ?? "", event = input.hook_event_name ?? "";
  if (!/^[\w-]{1,128}$/.test(session)) return undefined;
  const state = files.read(session);

  if (event === "PostToolUse") {
    const { name, args } = toolCall(input);
    const id = typeof args.id === "string" ? args.id.trim() : "";
    const answer = typeof input.tool_response === "string" ? input.tool_response : JSON.stringify(input.tool_response ?? "");
    if (name === "create_run") {
      const made = REGISTERED.exec(answer)?.[1];
      if (made) files.write(session, { ...state, runs: { ...state.runs, [made]: "running" } });
      return undefined;
    }
    if (name === "update_run" && state.runs[id]) {
      if (answer.includes(CANCELLED) || (/Updated /.test(answer) && (args.status === "done" || args.status === "failed"))) delete state.runs[id];
      else if (args.status === "needsYou" || args.status === "running") state.runs[id] = args.status;
      files.write(session, state);
      return undefined;
    }
  }
  const ids = Object.keys(state.runs);
  if (!ids.length) return undefined;

  const stopped: string[] = [];
  const move = async (to: "running" | "needsYou") => {
    for (const id of ids) {
      if (state.runs[id] === to) continue;
      const text = await call("update_run", { id, status: to });
      if (text.includes(CANCELLED) || text.startsWith("No run with id")) { delete state.runs[id]; if (text.includes(CANCELLED)) stopped.push(id); }
      else if (text.startsWith("Updated ")) state.runs[id] = to;
    }
    files.write(session, state);
  };
  switch (event) {
    case "PermissionRequest":
    case "Stop":
      await move("needsYou");
      return undefined;
    case "SessionEnd":
      for (const id of ids) {
        await call("update_run", { id, status: "failed", result: ENDED });
        delete state.runs[id];
      }
      files.write(session, state);
      return undefined;
    case "UserPromptSubmit":
    case "PostToolUse": {
      await move("running");
      if (event === "PostToolUse" && now - (state.checkedAt ?? 0) > CHECK_MS) {
        for (const id of Object.keys(state.runs)) {
          if (/^- \[Cancelled\]/.test(await call("get_run", { run_id: id }))) { delete state.runs[id]; stopped.push(id); }
        }
        files.write(session, { ...state, checkedAt: now });
      }
      if (!stopped.length) return undefined;
      return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: `The user cancelled your run in Based (run id: ${stopped.join(", ")}). Stop working on that task, leave your changes as they are, and tell the user where you stopped.` } });
    }
    default:
      return undefined;
  }
}

/**
 * Ein Werkzeug ohne vollen MCP-Client: der Server ist zustandslos, eine Anfrage genügt. Beim Ende einer Sitzung hat ein
 * Hook nur rund eine Sekunde.
 */
export function httpCall(url: string, token: string, timeoutMs: number): HookCall {
  return async (name, args) => {
    const r = await fetch(`${url}/mcp`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const content = obj(obj(await r.json()).result).content;
    return Array.isArray(content) ? content.map((c) => { const t = obj(c).text; return typeof t === "string" ? t : ""; }).join("\n") : "";
  };
}
