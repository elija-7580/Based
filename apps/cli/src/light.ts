// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die leichten Befehle: `based mcp` läuft, solange ein MCP-Client offen ist (je Client ein Prozess), und `based hook`
// startet bei Ereignissen eines Agenten. Beide leiten nur weiter. Die Desktop-App bündelt diese Datei darum für sich
// (apps/desktop/sidecar/entry.ts); hier nichts einbinden, was den Server oder den ganzen Kern mitzieht.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { handleHook, httpCall, OpenRunFiles, type HookInput } from "./agent-hook.js";
import { CLIError, parseArgs, type CLICommand, type CLIOptions } from "./args.js";
import { FALLBACK_NOTICE, resolveConfig, type CLIConfig, type ConfigIO } from "./config.js";
import { bridge } from "./mcp-proxy.js";

/** Ein- und Ausgabe eines Befehls; in Tests ersetzt. */
export interface CLIIO {
  env: Record<string, string | undefined>;
  home: string;
  out: (s: string) => void;
  err: (s: string) => void;
  stdin: () => Promise<string>;
}

/** Ein Hook am Ende einer Sitzung hat nur rund eine Sekunde, sonst mehr. */
const HOOK_MS = 5000, HOOK_END_MS = 1200;

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export function processIO(io: Partial<CLIIO> = {}): CLIIO {
  const env = io.env ?? process.env;
  return {
    env,
    home: io.home ?? env.HOME ?? homedir(),
    out: io.out ?? ((s) => void process.stdout.write(s + "\n")),
    err: io.err ?? ((s) => void process.stderr.write(s + "\n")),
    stdin: io.stdin ?? readStdin,
  };
}

const orUndefined = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

/** Läuft ein Prozess noch? (Signal 0 prüft nur; EPERM heißt: läuft, gehört aber jemand anderem.) */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Zugriff auf Dateien und Prozesse, den `resolveConfig` braucht. */
export const configIO = ({ env, home }: Pick<CLIIO, "env" | "home">): ConfigIO => ({
  env,
  home,
  readFile: (p) => orUndefined(() => readFileSync(p, "utf8")),
  fileMode: (p) => orUndefined(() => statSync(p).mode & 0o777),
  alive,
});

/** Fehler eines Befehls melden; Rückgabe: Exit-Code. */
export function reportError(e: unknown, err: CLIIO["err"]): number {
  err(`based: ${e instanceof Error ? e.message : String(e)}`);
  return e instanceof CLIError ? e.exitCode : 1;
}

/** BSD-581: stdout gehört dem Protokoll; Meldungen nur auf stderr. Endet, wenn der Client stdin schließt. */
async function runConnector(config: CLIConfig, err: CLIIO["err"]): Promise<void> {
  const notice = config.fallback ? FALLBACK_NOTICE : undefined;
  if (notice) err(notice);
  const allTools = process.env.BASED_MCP_TOOLS?.trim().toLowerCase() === "all";
  const upstream = new StreamableHTTPClientTransport(new URL(config.url + (allTools ? "/mcp?tools=all" : "/mcp")), { requestInit: { headers: { Authorization: `Bearer ${config.token}` } } });
  const local = new StdioServerTransport();
  const done = bridge(local, upstream, (e) => err(`based mcp: ${e.message}`), notice);
  process.stdin.once("end", () => void local.close());
  await done;
}

/** Immer Erfolg: ein Hook, der scheitert, darf die Sitzung des Agenten nicht aufhalten. */
async function runHook(options: CLIOptions, io: CLIIO): Promise<void> {
  try {
    const input = JSON.parse(await io.stdin()) as HookInput;
    const c = resolveConfig(options, configIO(io));
    const said = await handleHook(input, new OpenRunFiles(io.home), httpCall(c.url, c.token, input.hook_event_name === "SessionEnd" ? HOOK_END_MS : HOOK_MS));
    if (said) io.out(said);
  } catch { /* Server aus, keine Anmeldung, fremde Eingabe */ }
}

/** Führt einen leichten Befehl aus. Rückgabe: Exit-Code, oder `undefined`, wenn es keiner ist. */
export async function runLight(command: CLICommand, options: CLIOptions, io: CLIIO): Promise<number | undefined> {
  if (command.name === "hook") await runHook(options, io);
  else if (command.name === "mcp") await runConnector(resolveConfig(options, configIO(io)), io.err);
  else return undefined;
  return 0;
}

/**
 * Einstieg des kleinen Bundles. `undefined`: kein leichter Befehl oder falsche Argumente, dann übernimmt die ganze
 * Kommandozeile (`main.ts`) und meldet auch den Fehler.
 */
export async function lightMain(argv: string[], over: Partial<CLIIO> = {}): Promise<number | undefined> {
  const parsed = orUndefined(() => parseArgs(argv));
  if (!parsed) return undefined;
  const io = processIO(over);
  try {
    return await runLight(parsed.command, parsed.options, io);
  } catch (e) {
    return reportError(e, io.err);
  }
}
