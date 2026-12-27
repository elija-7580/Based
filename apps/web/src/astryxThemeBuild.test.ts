// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { generateThemeCSS, type DefinedTheme } from "@astryxdesign/core/theme";
import { describe, expect, it } from "vitest";
import { cssClasses, edges, pruneCss, reachableWords } from "../scripts/astryx-css.js";
import { prebuiltModule, type ThemeCss } from "../scripts/astryx-theme.js";
import { astryxThemes } from "./astryxTheme.js";
import { basedIconRegistry } from "./astryxIcons.js";
import { fastThemeCss } from "./themeStyles.js";

describe("Theme aus dem Bau", () => {
  it("ist dasselbe wie das beim Start gerechnete, das CSS in der schnellen Form", () => {
    const code = prebuiltModule(astryxThemes, (t) => fastThemeCss(generateThemeCSS(t), t.name)).replace(/^import .*$/m, "").replace("export const astryxThemes =", "return");
    const built = new Function("basedIconRegistry", code)(basedIconRegistry) as Record<"comfortable" | "compact", DefinedTheme & { __basedCss: ThemeCss }>;
    for (const density of ["comfortable", "compact"] as const) {
      const { __basedCss, ...theme } = built[density];
      expect(theme).toEqual(astryxThemes[density]);
      expect(__basedCss).toEqual(fastThemeCss(generateThemeCSS(astryxThemes[density]), theme.name));
      expect(__basedCss.component).toContain(`[data-astryx-theme="${theme.name}"]`);
    }
  });
});

describe("Astryx-CSS im Bau", () => {
  const css = `/* Kopf */
@layer reset, astryx-base;
@layer astryx-base {
  @property --x-a { syntax: "*"; inherits: false;}
  @property --x-b { syntax: "*"; inherits: false;}
  @keyframes xspin-B{from{opacity:0;}to{opacity:1;}}
  @keyframes xgone-B{from{opacity:0;}to{opacity:1;}}
  :root, .xroot{--a:1}
  .xused{width:var(--x-a);content:"}"}
  .xgone{width:var(--x-b);animation-name:xgone-B}
  .xspin{animation-name:xspin-B}
  @media (hover: hover){.xgone.xgone:hover:not(#\\#){color:red}}
  @media (hover: hover){.xused.xused:where(.xmark:hover *):not(#\\#){color:red}}
}`;
  it("lässt nur ungenutzte Regeln weg; Reihenfolge und Wortlaut der übrigen bleiben", () => {
    expect([...cssClasses(css)].sort()).toEqual(["xgone", "xroot", "xspin", "xused"]);
    expect(pruneCss(css, new Set(["xused", "xspin"]))).toBe(css.replace("/* Kopf */", "").split("\n").filter((l) => !/xgone|--x-b/.test(l)).join("\n").concat(""));
  });
  it("folgt aus Sammeldateien nur den gebrauchten Namen", () => {
    const files: Record<string, string> = {
      "/a/index.js": `'use client';\n/** Kommentar */\nexport { A } from "./A.js";\nexport { B as C } from "./B.js";\nexport * from "./rest.js";`,
      "/a/A.js": `import { jsx } from "react/jsx-runtime";\nimport { s } from "./s.js";\nconst c = "xa1 xa2";`,
      "/a/B.js": `const c = "xb1";`, "/a/s.js": `export const s = "xs1";`, "/a/rest.js": `export const R = "xr1";`,
    };
    const words = (names: Set<string> | "all") => { const w = reachableWords([{ file: "/a/index.js", names }], (f) => files[f]!, (f) => f in files); return ["xa1", "xa2", "xb1", "xr1", "xs1"].filter((c) => w.has(c)); };
    expect(words(new Set(["A"]))).toEqual(["xa1", "xa2", "xr1", "xs1"]);
    expect(words(new Set(["C"]))).toEqual(["xb1", "xr1"]);
    expect(words("all")).toEqual(["xa1", "xa2", "xb1", "xr1", "xs1"]);
    expect(edges(`import type { T } from "./t.js"; import x, { y } from "./x.js";`).list).toEqual([{ from: "./x.js", names: "all" }]);
  });
});
