// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstieg based-server.cjs. Jeder MCP-Client hält ein `based mcp` offen, und jedes lud den ganzen Server mit (11 MB
// JavaScript, rund 70 MB Arbeitsspeicher je Prozess). Die leichten Befehle laufen jetzt aus dieser kleinen Datei; erst
// alles andere lädt based-main.cjs daneben (main.ts). Name und Aufruf bleiben: Installierte Starter und die Einträge
// der MCP-Clients zeigen hierher.
import { mkdirSync } from "node:fs";
import { createRequire, enableCompileCache } from "node:module";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { lightMain } from "../../cli/src/light.js";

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

/**
 * Node merkt sich den übersetzten Code des großen Teils (rund 1,3 MB): Der lokale Server steht damit beim Start der App
 * rund 0,2 s früher bereit, und jeder Befehl der Kommandozeile spart die Hälfte. Der Ordner gehört nur dem Nutzer, Node
 * verwirft Einträge, die nicht zur Datei oder Version passen. Ohne Ordner geht es ohne.
 */
function rememberCompiledCode(): void {
  if (process.env.NODE_COMPILE_CACHE) return void enableCompileCache?.();
  const home = homedir();
  if (!isAbsolute(home)) return; // HOME="": der Ordner läge sonst im aktuellen Verzeichnis
  const dir = join(home, ".cache", "based", "node");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return; // nur lesbarer oder fehlender Home-Ordner
  }
  enableCompileCache?.(dir);
}

void (async () => {
  const argv = process.argv.slice(2);
  const code = argv[0] === "cli" ? await lightMain(argv.slice(1)) : undefined;
  if (code !== undefined) {
    process.exitCode = code;
    return;
  }
  rememberCompiledCode();
  const { run } = createRequire(import.meta.url)("./based-main.cjs") as typeof import("./main.js");
  await run(argv);
})().catch(fail);
