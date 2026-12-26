// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// astryx.css enthält die Klassen aller 174 Astryx-Bausteine (270 kB). Der Bau nimmt nur Regeln mit, deren Klasse in
// einem Baustein steht, den Based irgendwo einbindet; Reihenfolge, Ebenen und Spezifität der übrigen bleiben Zeichen
// für Zeichen gleich. Die Menge folgt allein aus den Quellen (nicht aus dem fertigen Bündel), damit der Dateiname der
// CSS-Datei weiter aus ihrem Inhalt entsteht. Beim Entwickeln (vite dev) bleibt die Datei ganz.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/** Welche Namen einer Datei gebraucht werden; "all" = unbekannt, also alles. */
type Names = Set<string> | "all";

const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const names = (list: string): Names => new Set(list.split(",").map((s) => s.trim()).filter((s) => s && !s.startsWith("type ")).map((s) => s.split(/\s+as\s+/)[0]!.trim()));

export interface Edge { from: string; names: Names; reexport?: Map<string, string> | "star" }

/** Alle Verweise einer Datei; `barrel` = die Datei besteht nur aus Weiterreichungen (`export … from`). */
export function edges(source: string): { list: Edge[]; barrel: boolean } {
  let rest = strip(source);
  const list: Edge[] = [];
  const take = (re: RegExp, edge: (m: string[]) => Edge | undefined) => { rest = rest.replace(re, (...m) => { const e = edge(m as string[]); if (e) list.push(e); return ""; }); };
  take(/\b(?:import|export)\s+type\s+[^;]*?\bfrom\s*["'][^"']+["'];?/g, () => undefined);
  take(/\bexport\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g, (m) => ({
    from: m[2]!, names: names(m[1]!),
    reexport: new Map(m[1]!.split(",").map((s) => s.trim()).filter((s) => s && !s.startsWith("type ")).map((s) => { const [a, b] = s.split(/\s+as\s+/); return [(b ?? a)!.trim(), a!.trim()]; })),
  }));
  take(/\bexport\s*\*\s*from\s*["']([^"']+)["'];?/g, (m) => ({ from: m[1]!, names: "all", reexport: "star" }));
  take(/["']use client["'];?/g, () => undefined);
  const barrel = rest.trim() === "" && list.every((e) => e.reexport);
  take(/\bimport\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g, (m) => ({ from: m[2]!, names: names(m[1]!) }));
  // Alles Übrige (Vorgabe, `* as`, reine Nebenwirkung, `export * as`, dynamisch): die ganze Datei.
  take(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g, (m) => ({ from: m[1]!, names: "all" }));
  return { list, barrel };
}

const word = /[A-Za-z0-9_-]+/g;

/** Alle Wörter in den Astryx-Dateien, die von `roots` aus erreichbar sind. */
export function reachableWords(roots: { file: string; names: Names }[], read = (f: string) => readFileSync(f, "utf8"), isFile = (f: string) => existsSync(f) && statSync(f).isFile()): Set<string> {
  const words = new Set<string>();
  const seen = new Map<string, Names>();
  const parsed = new Map<string, ReturnType<typeof edges>>();
  const queue = [...roots];
  while (queue.length) {
    const { file, names: want } = queue.pop()!;
    const before = seen.get(file);
    if (before === "all" || (before && want !== "all" && [...want].every((n) => before.has(n)))) continue;
    if (!/\.m?js$/.test(file)) continue;
    if (!isFile(file)) throw new Error(`astryx-css: ${file} is missing`);
    seen.set(file, want === "all" || !before ? want : new Set([...before, ...want]));
    let p = parsed.get(file);
    if (!p) {
      const source = read(file);
      parsed.set(file, p = edges(source));
      if (!p.barrel) for (const w of source.match(word) ?? []) words.add(w);
    }
    for (const e of p.list) {
      if (!e.from.startsWith(".")) continue;
      let next: Names = e.names;
      if (p.barrel && want !== "all") {
        if (e.reexport === "star") next = want;
        else if (e.reexport) {
          const map = e.reexport;
          next = new Set([...want].flatMap((n) => map.get(n) ?? []));
          if (!next.size) continue;
        }
      }
      queue.push({ file: join(dirname(file), e.from), names: next });
    }
  }
  return words;
}

interface Rule { head: string; body: string | undefined; text: string }

/** Oberste Regeln eines Blocks, ohne Text dazwischen zu verändern. */
function rules(css: string): Rule[] {
  const out: Rule[] = [];
  let start = 0, depth = 0, open = -1, quote = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (c === "\\") { i++; continue; }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "/" && css[i + 1] === "*") i = css.indexOf("*/", i + 2) + 1;
    else if (c === "{") { if (depth++ === 0) open = i; }
    else if (c === "}" && --depth === 0) { out.push({ head: css.slice(start, open), body: css.slice(open + 1, i), text: css.slice(start, i + 1) }); start = i + 1; }
    else if (c === ";" && depth === 0) { out.push({ head: css.slice(start, i), body: undefined, text: css.slice(start, i + 1) }); start = i + 1; }
  }
  out.push({ head: "", body: undefined, text: css.slice(start) });
  return out;
}

/** Auswahl an den Kommas der obersten Ebene teilen (nicht in `:is(…)`). */
function selectors(head: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < head.length; i++) {
    const c = head[i];
    if (c === "\\") i++;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { out.push(head.slice(start, i)); start = i + 1; }
  }
  out.push(head.slice(start));
  return out;
}

/** Klasse am Anfang einer Auswahl (StyleX schreibt sie immer dorthin); `:root` und Elemente haben keine. */
const leading = (selector: string) => /^\s*\.(x[a-z0-9]+)/.exec(selector)?.[1];

/** Alle Klassen, die astryx.css kennt. */
export function cssClasses(css: string): Set<string> {
  const out = new Set<string>();
  const walk = (text: string) => {
    for (const r of rules(text)) {
      if (r.body === undefined || /^\s*@(?:keyframes|property)/.test(r.head)) continue;
      if (r.head.trim().startsWith("@")) walk(r.body);
      else for (const s of selectors(r.head)) { const c = leading(s); if (c) out.add(c); }
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""));
  return out;
}

/** Nimmt Regeln heraus, deren Klassen alle fehlen; danach `@property` und `@keyframes`, die niemand mehr nennt. */
export function pruneCss(css: string, used: ReadonlySet<string>): string {
  const walk = (text: string): string => rules(text).map((r) => {
    if (r.body === undefined || /^\s*@(?:keyframes|property)/.test(r.head)) return r.text;
    if (r.head.trim().startsWith("@")) {
      const inner = walk(r.body);
      return inner.trim() === "" && r.body.trim() !== "" ? "" : `${r.head}{${inner}}`;
    }
    return selectors(r.head).every((s) => { const c = leading(s); return c !== undefined && !used.has(c); }) ? "" : r.text;
  }).join("");
  const kept = walk(css.replace(/\/\*[\s\S]*?\*\//g, ""));
  const dropUnnamed = (text: string): string => rules(text).map((r) => {
    if (r.body === undefined) return r.text;
    const name = /^\s*@(?:keyframes|property)\s+([\w-]+)/.exec(r.head)?.[1];
    if (name) return used.has(name) || count(kept, name) > 1 ? r.text : "";
    return /^\s*@layer\b/.test(r.head) ? `${r.head}{${dropUnnamed(r.body)}}` : r.text;
  }).join("");
  return dropUnnamed(kept);
}
const count = (text: string, name: string) => text.match(new RegExp(`(?<![\\w-])${name}(?![\\w-])`, "g"))?.length ?? 0;

const repo = fileURLToPath(new URL("../../../", import.meta.url));

/** Eigene Quellen, die im Web-Bündel landen können. */
function* ownSources(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!/^(?:node_modules|dist|e2e|test|tests)$/.test(e.name)) yield* ownSources(join(dir, e.name)); }
    else if (/\.(?:tsx?|m?js)$/.test(e.name) && !/\.(?:test|d)\.[a-z]+$/.test(e.name)) yield join(dir, e.name);
  }
}

/** Astryx-Einstiege, die Based einbindet, mit den gebrauchten Namen. */
export function astryxRoots(core: string, dirs = ["apps/web/src", ...readdirSync(join(repo, "packages")).map((p) => `packages/${p}/src`)]): { file: string; names: Names }[] {
  const exported = (JSON.parse(readFileSync(join(core, "package.json"), "utf8")) as { exports: Record<string, string | { default?: string }> }).exports;
  const roots: { file: string; names: Names }[] = [];
  for (const dir of dirs) {
    if (!existsSync(join(repo, dir))) continue;
    for (const file of ownSources(join(repo, dir))) {
      const source = readFileSync(file, "utf8");
      if (!source.includes("@astryxdesign/core")) continue;
      for (const e of edges(source).list) {
        const sub = /^@astryxdesign\/core(\/.*)?$/.exec(e.from);
        if (!sub || sub[1]?.endsWith(".css")) continue;
        const target = exported[`.${sub[1] ?? ""}`];
        const path = typeof target === "string" ? target : target?.default;
        if (!path) throw new Error(`astryx-css: ${e.from} (${file}) is not exported by @astryxdesign/core`);
        roots.push({ file: resolve(core, path), names: e.names });
      }
    }
  }
  return roots;
}

export function astryxCss(): Plugin {
  let all: Set<string> | undefined;
  let used: Set<string> | undefined;
  return {
    name: "based-astryx-css",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (!/@astryxdesign\/core\/dist\/astryx\.css$/.test(file)) return;
      const core = dirname(dirname(file));
      all = cssClasses(code);
      used = reachableWords(astryxRoots(core));
      return { code: pruneCss(code, used), map: null };
    },
    // Sicherung: Steht im fertigen Bündel doch eine Klasse, deren Regel fehlt, bricht der Bau ab, statt still falsch auszusehen.
    generateBundle(_, bundle) {
      if (!all || !used) return;
      const missing = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk") continue;
        for (const w of file.code.match(word) ?? []) if (all.has(w) && !used.has(w)) missing.add(w);
      }
      if (missing.size) this.error(`astryx-css: rules missing for ${[...missing].slice(0, 10).join(", ")} (${missing.size})`);
    },
  };
}
