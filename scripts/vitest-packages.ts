// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unit-Tests schneller laden: jede Testdatei läuft in einem eigenen Prozess und lud bisher rund 600 Quelldateien der
// anderen Pakete einzeln (rund eine Sekunde je Datei, mehr als die Tests selbst). Dieses Vitest-Plugin baut die
// benutzten `@based/*`-Pakete einmal je Lauf frisch aus den Quellen (esbuild, wie Vite sie übersetzt, unter einer
// Sekunde) und reicht den Testprozessen die fertigen Dateien. Alle Einstiege kommen aus einem Bau mit gemeinsamen
// Stücken: Klassen und Modulzustand gibt es wie vorher genau einmal je Testdatei. Die Isolation bleibt, das eigene
// Paket (`src/` neben den Tests) wird weiter Datei für Datei geladen, `vi.mock` darauf wirkt wie bisher.
// Nur bei `vitest run`; im Watch-Modus und mit BASED_TEST_BUNDLE=0 lädt Vitest die Quellen einzeln.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Plugin } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const packages = fileURLToPath(new URL("../packages/", import.meta.url));

/** Teile der esbuild-Schnittstelle, die hier vorkommen: esbuild kommt mit Vite und ist keine eigene Abhängigkeit. */
interface Resolved { path: string; errors: unknown[]; external: boolean }
interface EsbuildSetup {
  onResolve(o: { filter: RegExp }, cb: (a: { path: string; resolveDir: string; kind: string; pluginData?: unknown }) => unknown): void;
  onLoad(o: { filter: RegExp }, cb: () => unknown): void;
  resolve(path: string, o: { resolveDir: string; kind: string; pluginData: unknown }): Promise<Resolved>;
}
interface Esbuild { build(o: Record<string, unknown>): Promise<unknown> }

/** Einstiege aus dem `exports`-Feld: `@based/brain/mail` → packages/brain/src/mail/index.ts. */
function entries(names: string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const name of names) {
    const { exports } = JSON.parse(readFileSync(join(packages, name, "package.json"), "utf8")) as { exports: Record<string, string> };
    for (const [sub, file] of Object.entries(exports)) if (/\.tsx?$/.test(file)) found.set(`@based/${name}${sub.slice(1)}`, join(packages, name, file));
  }
  return found;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** `names`: Ordner unter packages/, die das getestete Paket benutzt (samt allem, was diese selbst benutzen). */
export function bundledPackages(names: string[]): Plugin {
  const sources = entries(names);
  const files = new Map([...sources.keys()].map((spec) => [spec, spec.slice(1).replaceAll("/", "-")]));
  let out = "", built: Promise<unknown> | undefined;
  const build = async () => {
    mkdirSync(out, { recursive: true });
    const viaVitest = createRequire(createRequire(import.meta.url).resolve("vitest/config"));
    const esbuild = createRequire(viaVitest.resolve("vite"))("esbuild") as Esbuild;
    await esbuild.build({
      entryPoints: Object.fromEntries([...sources].map(([spec, file]) => [files.get(spec)!, file])),
      outdir: out, outExtension: { ".js": ".mjs" }, bundle: true, splitting: true, format: "esm", platform: "node", target: "node22",
      keepNames: true, sourcemap: true, logLevel: "error",
      plugins: [{
        name: "based-packages",
        setup(b: EsbuildSetup) {
          // Stile spielen in Unit-Tests keine Rolle (Vitest liefert sie ebenfalls leer).
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
          b.onResolve({ filter: /^@based\// }, (a) => (sources.has(a.path) ? { path: sources.get(a.path) } : undefined));
          // Fremde Pakete bleiben draußen, mit dem Pfad, den Node vom Paket aus fände: sonst gäbe es sie doppelt.
          b.onResolve({ filter: /^[^./]/ }, async (a) => {
            if (a.pluginData === "raw" || a.path.startsWith("node:") || a.path.startsWith("@based/") || a.kind === "entry-point") return undefined;
            const r = await b.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: "raw" });
            return r.errors.length > 0 || r.external ? { path: a.path, external: true } : { path: pathToFileURL(r.path).href, external: true };
          });
        },
      }],
    });
  };
  return {
    name: "based-packages",
    enforce: "pre",
    apply: () => process.env.VITEST !== undefined && process.argv.includes("run") && process.env.BASED_TEST_BUNDLE !== "0",
    configResolved(config) {
      // Unter node_modules: Vitest reicht solche Dateien unverändert an Node weiter. Je Lauf ein Ordner.
      const all = join(config.root, "node_modules", ".based-packages");
      if (existsSync(all)) for (const pid of readdirSync(all)) if (!alive(Number(pid))) rmSync(join(all, pid), { recursive: true, force: true });
      out = join(all, String(process.pid));
      // V8 übersetzt react-dom, jsdom, das MCP-SDK und die Pakete dann nur im ersten Prozess, nicht in jedem.
      process.env.NODE_COMPILE_CACHE ??= join(out, "compiled");
      process.once("exit", () => rmSync(out, { recursive: true, force: true }));
    },
    async resolveId(id) {
      const file = files.get(id);
      if (!file) return undefined;
      await (built ??= build());
      return join(out, file + ".mjs");
    },
  };
}

/**
 * Dateien, die lange laufen und dabei fast nur warten (echte Server, Abstürze, Fristen). Ohne Messwerte aus einem
 * früheren Lauf (CI) ordnet Vitest nach Dateigröße; sie kämen spät und hielten den Lauf am Ende allein auf.
 */
const LONG = ["chain-crash-runs", "chain-mail", "crash-soak", "chain-ideas", "mail-imap", "import-large", "voice-transcripts", "mail-followup", "local", "mcp", "company-login"];

export class LongestFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const rank = (f: TestSpecification) => {
      const i = LONG.indexOf(/([^/]+)\.test\.tsx?$/.exec(f.moduleId)?.[1] ?? "");
      return i < 0 ? LONG.length : i;
    };
    return (await super.sort(files)).sort((a, b) => rank(a) - rank(b));
  }
}
