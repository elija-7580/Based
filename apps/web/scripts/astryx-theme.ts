// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Rechnet das Theme „Based Default“ beim Bau aus statt bei jedem Start (defineTheme und das Erzeugen des Theme-CSS
// kosteten beim Start rund 40 ms und ~50 kB Skript). Quelle bleibt src/astryxTheme.ts mit den Tokens aus tokens.json:
// der Bau führt genau diese Datei aus und setzt ihr Ergebnis ein, es gibt also keine erzeugte Datei im Repo, die
// abweichen könnte. Das CSS bekommt dabei die Form, die WebKit nicht bremst (src/themeStyles.ts). Wo und wann es ins
// Dokument kommt, entscheidet weiter `<Theme>` selbst.
import type { DefinedTheme } from "@astryxdesign/core/theme";
import { fileURLToPath } from "node:url";
import { runnerImport, type Plugin } from "vite";
import { fastThemeCss } from "../src/themeStyles.js";

const source = fileURLToPath(new URL("../src/astryxTheme.ts", import.meta.url));

export type ThemeCss = { prose: string; component: string };
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isObject = (v: Json | undefined): v is { [key: string]: Json } => typeof v === "object" && v !== null && !Array.isArray(v);

/** JavaScript für `next` als Abweichung von `base` (Ausdruck `ref`), damit das zweite Theme nicht alles wiederholt. */
export function difference(ref: string, base: Json, next: Json): string {
  if (JSON.stringify(base) === JSON.stringify(next)) return ref;
  if (!isObject(base) || !isObject(next) || Object.keys(base).join() !== Object.keys(next).join()) return JSON.stringify(next);
  const changed = Object.keys(next).filter((k) => JSON.stringify(base[k]) !== JSON.stringify(next[k]));
  return `{...${ref},${changed.map((k) => `${JSON.stringify(k)}:${difference(`${ref}[${JSON.stringify(k)}]`, base[k]!, next[k]!)}`).join()}}`;
}

/** Alles am Theme außer den Icons (React-Elemente); etwas, das JSON nicht trägt, bricht den Bau ab. */
export function themeData(theme: DefinedTheme): { [key: string]: Json } {
  const { icons: _icons, ...rest } = theme;
  const check = (value: unknown, path: string): void => {
    if (typeof value === "function" || typeof value === "symbol") throw new Error(`astryx-theme: ${path} cannot be prebuilt`);
    if (typeof value === "object" && value !== null) for (const [k, v] of Object.entries(value)) check(v, `${path}.${k}`);
  };
  check(rest, theme.name);
  return JSON.parse(JSON.stringify(rest)) as { [key: string]: Json };
}

/** Ersatz für src/astryxTheme.ts im Bündel. */
export function prebuiltModule(themes: Record<"comfortable" | "compact", DefinedTheme>, css: (theme: DefinedTheme) => ThemeCss): string {
  const data = (t: DefinedTheme): Json => ({ ...themeData(t), __basedCss: css(t) });
  const first = data(themes.comfortable);
  return `import { basedIconRegistry } from "./astryxIcons.js";
const comfortable = { ...${JSON.stringify(first)}, icons: basedIconRegistry };
const compact = ${difference("comfortable", first, data(themes.compact))};
export const astryxThemes = { comfortable, compact };
`;
}

const generator = 'import { generateThemeCSS } from "./defineTheme.js";';

export function astryxTheme(): Plugin {
  return {
    name: "based-astryx-theme",
    apply: "build",
    enforce: "pre",
    async load(id) {
      if (id !== source) return;
      const { module } = await runnerImport<typeof import("../src/astryxTheme.js")>(source, { configFile: false, logLevel: "error" });
      const { generateThemeCSS } = await import("@astryxdesign/core/theme");
      return { code: prebuiltModule(module.astryxThemes, (t) => fastThemeCss(generateThemeCSS(t), t.name)), map: null };
    },
    transform(code, id) {
      if (!/@astryxdesign\/core\/dist\/theme\/Theme\.js$/.test(id.split("?")[0]!)) return;
      if (!code.includes(generator)) this.error("astryx-theme: Theme.js no longer imports generateThemeCSS as expected; adjust scripts/astryx-theme.ts");
      return { code: code.replace(generator, "const generateThemeCSS = (theme) => theme.__basedCss;"), map: null };
    },
  };
}
