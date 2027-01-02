// BSD-178 / ADR 0009: Farben kommen nur aus @based/design-tokens – kein Hex- oder rgb()-Wert in apps/web/src.
// BSD-303 (docs/quality/checklist.md, Abschnitt 4): auch in packages/editor, database-ui und ui; keine freien
// Pixelwerte für Abstände, Radien und Schriftgrößen; kein `transition: all`; Dauern und Kurven nur aus Tokens;
// SVG-Icons nur aus den Icon-Dateien.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));

const here = new URL(".", import.meta.url).pathname;
const repo = join(here, "../../..");
const ROOTS = [here, join(repo, "packages/editor/src"), join(repo, "packages/database-ui/src"), join(repo, "packages/ui/src")];
const sources = ROOTS.flatMap(files).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f));
const lines = (filter: (f: string) => boolean) =>
  sources.filter(filter).flatMap((f) => readFileSync(f, "utf8").split("\n").map((l, i) => [relative(repo, f), i + 1, l] as const));
/** Kommentare zählen nicht (dort stehen Begründungen mit Zahlen). */
const code = (l: string) => l.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*).*$/, "");

describe("nur Tokens", () => {
  it("keine Farbliterale", () => {
    // Einzige Ausnahme: die Zeichen der Anbieter (`connections/logoMarks.ts`). Ein Originallogo darf nur unverändert
    // in der Farbe des Anbieters gezeigt werden (docs/connections.md „Logos“); das ist keine Farbe der Oberfläche.
    const brandMarks = "apps/web/src/connections/logoMarks.ts";
    const offenders = lines((f) => !f.endsWith(brandMarks)).filter(([, , l]) => /#[0-9A-Fa-f]{3,8}\b|rgba?\(/.test(code(l)));
    expect(offenders).toEqual([]);
  });

  it("keine freien Pixelwerte für Abstände, Radien und Schriftgrößen (0 und 1px-Haarlinien erlaubt, calc() aus Tokens auch)", () => {
    const prop = /(?:^|[;{\s])(border-radius|gap|row-gap|column-gap|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|font-size)\s*:\s*([^;}]*)/g;
    const offenders = lines((f) => f.endsWith(".css")).filter(([, , l]) => {
      for (const m of code(l).matchAll(prop)) {
        // Alles in Klammern (calc() aus Tokens, var()) fällt weg; übrig bleiben freie Werte.
        let value = m[2]!;
        while (/\([^()]*\)/.test(value)) value = value.replace(/\([^()]*\)/g, "");
        if (/(^|[\s(,-])([2-9]|\d{2,})(\.\d+)?px\b/.test(value)) return true;
      }
      return false;
    });
    expect(offenders).toEqual([]);
  });

  it("kein `transition: all`, Dauern und Kurven nur aus --duration*/--ease*", () => {
    const offenders = lines((f) => f.endsWith(".css")).filter(([, , l]) => {
      const c = code(l);
      if (/transition(-property)?\s*:[^;]*\ball\b/.test(c)) return true;
      const motion = /(?:transition|animation)(?:-duration|-timing-function)?\s*:\s*([^;}]*)/g;
      for (const m of c.matchAll(motion)) {
        let value = m[1]!;
        while (/\([^()]*\)/.test(value)) value = value.replace(/[a-z-]*\([^()]*\)/g, "");
        if (/\b\d+(\.\d+)?m?s\b|cubic-bezier|\bease(-in|-out|-in-out)?\b|\blinear\b/.test(value)) return true;
      }
      return false;
    });
    expect(offenders).toEqual([]);
  });

  it("BSD-417: Bewegung im Code aus Tokens, sanftes Rollen nur ohne „Bewegung reduzieren“", () => {
    const offenders = lines((f) => /\.tsx?$/.test(f)).filter(([, , l]) => {
      const c = code(l);
      if (/\.animate\(/.test(c) && /duration:\s*\d|cubic-bezier|easing:\s*"/.test(c)) return true;
      if (/behavior:\s*"smooth"/.test(c) && !/reduce/.test(c)) return true;
      return false;
    });
    expect(offenders).toEqual([]);
  });

  it("SVG-Icons nur aus den Icon-Dateien", () => {
    // Ausnahmen mit Grund: die Icon-Sätze selbst; der Zeitbogen auf Home, Diagramme, das Netz einer Person
    // (customers/Network.tsx: Linien zwischen Personen), die Pfeile der Abhängigkeiten in der Zeitleiste
    // (database-ui layouts/DependencyLinks.tsx), die Pfeile zwischen den Schritten eines Plans (team/PlansView.tsx) und das Logo-Intro
    // (das Zeichen selbst, components/LogoIntro.tsx) sind Grafiken, keine Icons;
    // @based/database-ui und @based/editor sind Pakete ohne Zugriff auf apps/web und haben je einen eigenen Satz auf demselben Raster
    // (Editor: `icons.tsx` und die Menü-Icons im Blockmenü und im Codeblock, `menuIcons.tsx`; Slash-/Blockmenü des Block-Editors,
    // `blocks/icons.tsx`; Phosphor-Seiten-Icons, `phosphor.tsx`; Zeichen der Anbieter in Connections, `ConnectionIcon.tsx`); @based/ui für den Media-Player (`astryx/mediaIcons.tsx`, BSD-447)
    // und für die beiden gezeichneten Werte: der Kreis zeigt den Stand (`StatusCircle.tsx`), die Balken die Priorität (`PriorityIcon.tsx`),
    // und für die kleine Zeichnung einer Ansicht auf der Karte einer Vorlage (`astryx/offer.tsx`), auch eine Grafik.
    // Ebenso die Tinte, die der Stift über den Text schreibt (`blocks/PenLayer.tsx`, BSD-268).
    const allowed = ["packages/ui/src/StatusCircle.tsx", "packages/ui/src/PriorityIcon.tsx", "apps/web/src/icons.tsx", "apps/web/src/astryxIcons.tsx", "apps/web/src/customers/Network.tsx", "apps/web/src/team/PlansView.tsx", "apps/web/src/components/LogoIntro.tsx", "apps/web/src/connections/ConnectionIcon.tsx", "packages/database-ui/src/layouts/Chart.tsx", "packages/database-ui/src/layouts/DependencyLinks.tsx", "packages/database-ui/src/ui.tsx", "packages/editor/src/ui/icons.tsx", "packages/editor/src/ui/menuIcons.tsx", "packages/editor/src/blocks/icons.tsx", "packages/editor/src/ui/phosphor.tsx", "packages/editor/src/blocks/PenLayer.tsx", "packages/ui/src/astryx/mediaIcons.tsx", "packages/ui/src/astryx/offer.tsx"];
    const offenders = lines((f) => f.endsWith(".tsx")).filter(([f, , l]) => /<svg\b/.test(l) && !allowed.includes(f));
    expect(offenders).toEqual([]);
  });
});

// BSD-529 (docs/design/elements.md, Abschnitt 5): Es gibt genau drei Animationen – fade-in, rise-in, pulse.
describe("Einblendungen", () => {
  it("nur die drei @keyframes fade-in, rise-in, pulse", () => {
    const names = lines((f) => f.endsWith(".css")).flatMap(([f, , l]) => [...code(l).matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => `${f}: ${m[1]}`));
    expect(names.map((n) => n.split(": ")[1]).sort()).toEqual(["fade-in", "pulse", "rise-in"]);
  });
});
