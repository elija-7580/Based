// BSD-138: das Bundle, das der Desktop-App als Resource beiliegt (keine eigene Node-Laufzeit; es läuft mit der Node
// des Nutzers, ≥ 22). Nur Weiterleitung, keine Logik (ADR 0011):
//   based-server.cjs cli …        die Kommandozeile `based` (der installierte Starter ruft das auf)
//   based-server.cjs desktop      Aufruf aus der App über das Shell-Plugin; was zu tun ist, steht in BASED_ACTION
//                                 (local | install-cli | uninstall-cli | cli-status), Werte in BASED_* – so bleibt der
//                                 erlaubte Befehl in der Capability fest (keine freien Argumente)
//   based-server.cjs …            based-server wie gewohnt (z. B. --local)
// Dynamische Importe: die CLI lädt den Server nicht mit.
// BSD-455: BASED_CHANNEL=beta (Based Beta) – eigener Port, eigene Discovery-Datei, eigener Befehl `based-beta`.
import { homedir } from "node:os";
import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { dirname, join } from "node:path";
import { desktopChannel, desktopPlaces } from "../../../packages/core/src/desktop-channel.js";
import { loginShellPath } from "../../server/src/login-path.js";
import { desktopCodingArgs } from "./coding-root.mjs";

const argv = process.argv.slice(2);
const env = process.env;

// A private per-workspace environment works from Finder, launchd and systemd without
// putting secrets in a plist, service unit, command line, workspace or browser storage.
function loadAgentSettings(db: string) {
  const file = join(dirname(db), ".based-server.env");
  if (!existsSync(file)) return;
  const info = lstatSync(file);
  if (!info.isFile() || info.size > 65536 || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
    throw new Error("The local .based-server.env must be a private file owned by this user (mode 600).");
  }
  // Optional device features use this same owner-only file. Keep the binary
  // locator BASED_NODE separate from the logical device name.
  const localKeys = new Set([
    "BASED_AGENT_DEVICE_ID", "BASED_PEER_CONFIG", "BASED_STATIONS_FILE", "BASED_LOCAL_TOOL_AGENTS",
    "BASED_BROWSER_ORIGINS", "BASED_BROWSER_EXECUTABLE", "BASED_DESKTOP_APPS",
    "BASED_WASI_PYTHON", "BASED_PYTHON_DIR", "BASED_REPLAY_DIR", "BASED_CODING_ROOT",
  ]);
  const values = parseEnv(readFileSync(file, "utf8"));
  for (const [key, value] of Object.entries(values)) {
    if ((localKeys.has(key) || /^BASED_(PROJECT_MODEL|AGENT_(MODEL|LOW_MODEL|PROVIDER)|GITHUB_(TOKEN|PROJECTS|WEBHOOK_SECRET)|OLLAMA_URL|COMPATIBLE_URL|ANTHROPIC_BASE_URL|[A-Z][A-Z0-9_]*_API_KEY)$/.test(key)) && value !== undefined) {
      env[key] ??= value;
    }
  }
}

async function desktop(): Promise<void> {
  const action = env.BASED_ACTION ?? "";
  const channel = desktopChannel(env.BASED_CHANNEL);
  if (action === "local") {
    // On first launch Tauri can return an app data path before that folder exists.
    if (env.BASED_DB) {
      mkdirSync(dirname(env.BASED_DB), { recursive: true, mode: 0o700 });
      loadAgentSettings(env.BASED_DB);
    }
    // BASED_NODE is used by the shell to locate the binary. It is not a sync node identifier.
    delete env.BASED_NODE;
    if (env.BASED_PEER_CONFIG) {
      if (!env.BASED_AGENT_DEVICE_ID) throw new Error("Set BASED_AGENT_DEVICE_ID when using peer sync in the desktop app.");
      env.BASED_NODE = env.BASED_AGENT_DEVICE_ID;
    }
    // Die Login-Shell braucht je nach Einrichtung 0,1 bis 1 s: gleich starten, der Server lädt währenddessen.
    const loginPath = loginShellPath(env.SHELL);
    const { main } = await import("../../server/src/main.js");
    await main(["--local", "--port", env.BASED_PORT ?? String(desktopPlaces(channel).port), "--db", env.BASED_DB ?? "local-server.sqlite", ...desktopCodingArgs(homedir(), env)], loginPath);
    return;
  }
  const { defaultTarget, installStarter, starterStatus, uninstallStarter } = await import("../../cli/src/install.js");
  const target = env.BASED_TARGET || defaultTarget(homedir(), channel);
  let result: unknown;
  if (action === "install-cli") {
    result = installStarter({ target, node: process.execPath, nodeVersion: process.version, bundle: env.BASED_BUNDLE ?? process.argv[1] ?? "", path: env.PATH, channel });
  } else if (action === "uninstall-cli") result = uninstallStarter(target, channel);
  else if (action === "cli-status") result = { ok: true, ...starterStatus(target, channel), node: process.execPath, nodeVersion: process.version };
  else {
    result = { ok: false, message: `unknown action ${action}` };
    process.exitCode = 2;
  }
  process.stdout.write(`BASED_RESULT ${JSON.stringify(result)}\n`);
}

// BSD-424: Ein Startfehler war ein unbehandelter Promise-Fehler – Node druckt den Stacktrace und als letzte Zeile
// „Node.js v26.x“, und genau die zeigte die App an. Jetzt eine Zeile mit der Ursache (stdout für die Hülle, stderr fürs
// Protokoll) und Exit 1.
function fail(e: unknown): void {
  const message = (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 500);
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  process.exitCode = 1;
  // erst beenden, wenn beide Zeilen draußen sind (Pipes sind auf macOS asynchron)
  process.stdout.write(`BASED_LOCAL_FAILED ${JSON.stringify({ message, ...(code ? { code } : {}) })}\n`, () =>
    process.stderr.write(`based-server: ${message}\n`, () => process.exit(1)));
}

void (async () => {
  if (argv[0] === "cli") {
    const { main } = await import("../../cli/src/main.js");
    process.exitCode = await main(argv.slice(1));
  } else if (argv[0] === "desktop") {
    await desktop();
  } else {
    const { main } = await import("../../server/src/main.js");
    await main(argv);
  }
})().catch(fail);
