// `based` – Ein-/Ausgabe: argv, Umgebung, Konfigurationsdatei, MCP über Streamable HTTP (POST /mcp mit Bearer-Token),
// stdin. Entscheidungen stehen in args.ts, config.ts und cli.ts (getestet).
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadArchive, propertyRecords } from "@based/core";
import { CLIError, parseArgs, VERSION } from "./args.js";
import { BasedCLI, type MCPSession } from "./cli.js";
import { checkURL, configFileContents, configPath, FALLBACK_NOTICE, resolveConfig } from "./config.js";
import { connectProgram, disconnectProgram } from "./agent-connect.js";
import { handleHook, httpCall, OpenRunFiles, type HookInput } from "./agent-hook.js";
import { bridge } from "./mcp-proxy.js";
import { formatReports, listReports } from "./reports.js";

const readFile = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const fileMode = (p: string) => {
  try {
    return statSync(p).mode & 0o777;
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

/** Token am Terminal ohne Echo lesen (wie `getpass`). */
function promptHidden(label: string): Promise<string> {
  return new Promise((resolve) => {
    const input = process.stdin;
    process.stderr.write(label);
    input.setRawMode(true);
    input.resume();
    let value = "";
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString("utf8")) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          input.setRawMode(false);
          input.pause();
          input.off("data", onData);
          process.stderr.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") process.exit(130);
        value = ch === "\u007f" ? value.slice(0, -1) : value + ch;
      }
    };
    input.on("data", onData);
  });
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Verbindet einen MCP-Client mit `<url>/mcp`. Der Token geht nur im Authorization-Header. Die CLI ruft Werkzeuge beim
 * Namen und prüft vorher, ob der Server sie hat – deshalb die ganze Liste (`tools=all`), nicht die kurze für Modelle.
 */
export async function connect(url: string, token: string): Promise<MCPSession & { close(): Promise<void> }> {
  const client = new Client({ name: "based-cli", version: VERSION });
  const transport = new StreamableHTTPClientTransport(new URL(url + "/mcp?tools=all"), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  try {
    await client.connect(transport);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: unknown }).code;
    if (code === 401 || code === 403 || /\b(401|403)\b|unauthori[sz]ed|forbidden/i.test(msg)) throw new CLIError("Not authorised — check the token (`based config`).");
    throw new CLIError(`Can't reach ${url}: ${msg.slice(0, 200)}`);
  }
  return {
    listTools: async () => (await client.listTools()).tools,
    callTool: async (name, args) => (await client.callTool({ name, arguments: args })) as Awaited<ReturnType<MCPSession["callTool"]>>,
    close: () => client.close(),
  };
}

export async function main(argv: string[], io: { env?: Record<string, string | undefined>; home?: string; out?: (s: string) => void; err?: (s: string) => void; stdin?: () => Promise<string> } = {}): Promise<number> {
  const env = io.env ?? process.env;
  const home = io.home ?? env.HOME ?? homedir();
  const out = io.out ?? ((s: string) => void process.stdout.write(s + "\n"));
  const err = io.err ?? ((s: string) => void process.stderr.write(s + "\n"));
  const stdin = io.stdin ?? readStdin;
  try {
    const { command, options } = parseArgs(argv);
    if (command.name === "help" || command.name === "version") {
      await new BasedCLI({ listTools: async () => [], callTool: async () => ({}) }, { out }).execute(command);
      return 0;
    }
    if (command.name === "login") {
      // Der Token kommt über stdin (Pipe oder getippt), nie über argv.
      const url = checkURL(command.url);
      const token = (io.stdin === undefined && process.stdin.isTTY ? await promptHidden("Token: ") : await stdin()).trim();
      if (!token) throw new CLIError("no token on stdin (e.g. `pbpaste | based login --url …`)");
      const path = configPath(home, env.BASED_CHANNEL);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, "", { mode: 0o600 });
      chmodSync(path, 0o600);
      writeFileSync(path, configFileContents(url, token), { mode: 0o600 });
      out(`Saved ${url} to ${path} (mode 600).`);
      return 0;
    }
    if (command.name === "reports") {
      // BSD-319: Dateien der Mac-App, kein Server nötig.
      const listDirs = (p: string) => {
        try {
          return readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
        } catch {
          return [];
        }
      };
      out(formatReports(listReports(home, { listDirs, readFile, exists: existsSync }, command.limit), home, options.json));
      return 0;
    }
    if (command.name === "check") {
      // BSD-30: Archiv lesen, Umstellung nur rechnen, Bericht ausgeben. Schreibt nichts, spricht mit keinem Server.
      let bytes: Uint8Array;
      try {
        bytes = readFileSync(command.path);
      } catch {
        throw new CLIError(`can't read ${command.path}`);
      }
      const started = Date.now();
      let loaded: ReturnType<typeof loadArchive>;
      try {
        loaded = loadArchive(bytes);
      } catch (e) {
        throw new CLIError(e instanceof Error ? e.message : String(e));
      }
      const report = propertyRecords.dryRunMigration(loaded.read.records);
      if (options.json) out(JSON.stringify({ ...report, unreadableRecords: loaded.read.skipped, ms: Date.now() - started }));
      else {
        out(`Archive: ${command.path} (${loaded.read.records.length} records, ${loaded.read.skipped} unreadable)`);
        out(propertyRecords.formatMigrationReport(report));
        out(`Time: ${Date.now() - started} ms`);
      }
      return report.ok ? 0 : 1;
    }
    if (command.name === "disconnect") {
      disconnectProgram(command.program, { home, env, out });
      return 0;
    }
    if (command.name === "hook") {
      // Immer Erfolg: ein Hook, der scheitert, darf die Sitzung des Agenten nicht aufhalten.
      try {
        const input = JSON.parse(await stdin()) as HookInput;
        const c = resolveConfig(options, { env, home, readFile, fileMode, alive });
        const said = await handleHook(input, new OpenRunFiles(home), httpCall(c.url, c.token, input.hook_event_name === "SessionEnd" ? 1200 : 5000));
        if (said) out(said);
      } catch { /* Server aus, keine Anmeldung, fremde Eingabe */ }
      return 0;
    }
    const config = resolveConfig(options, { env, home, readFile, fileMode, alive });
    // Auf stderr: stdout bleibt für Skripte und das MCP-Protokoll, wie es ist.
    if (config.fallback && (command.name === "config" || command.name === "mcp")) err(FALLBACK_NOTICE);
    if (command.name === "config") {
      out(`Server: ${config.url}\nToken:  from ${config.tokenSource}`);
      return 0;
    }
    if (command.name === "mcp") {
      // BSD-581: stdout gehört dem Protokoll; Meldungen nur auf stderr. Endet, wenn der Client stdin schließt.
      const upstream = new StreamableHTTPClientTransport(new URL(config.url + (process.env.BASED_MCP_TOOLS?.trim().toLowerCase() === "all" ? "/mcp?tools=all" : "/mcp")), { requestInit: { headers: { Authorization: `Bearer ${config.token}` } } });
      const local = new StdioServerTransport();
      const done = bridge(local, upstream, (e) => err(`based mcp: ${e.message}`), config.fallback ? FALLBACK_NOTICE : undefined);
      process.stdin.once("end", () => void local.close());
      await done;
      return 0;
    }
    const session = await connect(config.url, config.token);
    if (command.name === "connect") {
      const tools = await session.listTools().finally(() => session.close());
      const run = tools.find((t) => t.name === "create_run");
      if (!run) throw new CLIError(`${config.url} doesn't let this login register runs. Use a login with access to create_run and update_run.`);
      if (!("taskID" in (run.inputSchema?.properties ?? {}))) throw new CLIError(`Update the Based server at ${config.url} first. It can't link an agent to a task yet.`);
      if (config.fallback) err(FALLBACK_NOTICE);
      out(`Based at ${config.url}`);
      connectProgram(command.program, { home, env, hooks: command.hooks, out });
      return 0;
    }
    try {
      await new BasedCLI(session, { json: options.json, out, stdin }).execute(command);
    } finally {
      await session.close();
    }
    return 0;
  } catch (e) {
    if (e instanceof CLIError) {
      err(`based: ${e.message}`);
      return e.exitCode;
    }
    err(`based: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
