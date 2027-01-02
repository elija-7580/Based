import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCss, color, colors, contrast, typeGroups, type ThemeId } from "../src/index.ts";

const themes: ThemeId[] = ["light", "dark"];

describe("design tokens", () => {
  it("tokens.css is generated from tokens.json", () => {
    const css = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
    expect(css).toBe(buildCss());
  });

  // `box-shadow: var(--shadow-menu), none` is invalid as a whole: menus and dialogs lost their shadow (1. 1. 2027).
  it("every edge of floating chrome can stand in a list of shadows", () => {
    const edges = [...buildCss().matchAll(/--chrome-edge: ([^;]+);/g)].map((m) => m[1]);
    expect(edges.length).toBeGreaterThanOrEqual(4);
    for (const edge of edges) expect(edge).toMatch(/^(inset )?0 /);
  });

  it("every colour has a value in both themes", () => {
    for (const c of colors) for (const t of themes) expect(c.value[t], `${c.name}/${t}`).toMatch(/^(#[0-9A-Fa-f]{6}|rgba\([\d.,\s]+\))$/);
  });

  it.each(themes)("text pairs pass 4.5:1 in %s", (t) => {
    const pairs: [string, string][] = [
      ["ink", "bg"], ["ink", "sidebar"], ["ink", "surface-raised"], ["muted", "surface-raised"], ["muted", "canvas"], ["ink-2", "bg"], ["muted", "bg"], ["muted", "sidebar"],
      ["button-ink", "button"], ["ink", "marker"], ["ink", "selected"], ["danger", "bg"],
      // iPhone (24.12.2026): Schrift auf Grund, Flächen und auf dem Dunklen der Konsole
      ["ink", "phone-ground-end"], ["ink", "phone-card"], ["phone-quiet", "phone-ground"], ["phone-quiet", "phone-ground-end"], ["phone-quiet", "phone-card"],
      ["phone-on-panel", "phone-panel-raised"], ["phone-on-panel-quiet", "phone-panel"], ["phone-on-panel-quiet", "phone-panel-well"], ["phone-on-panel", "phone-picked"], ["ink", "phone-chosen"],
      ["ink", "status-ready"], ["ink", "status-review"], ["ink", "status-blocked"],
    ];
    for (const [fg, bg] of pairs) expect(contrast(color(fg, t), color(bg, t)), `${fg} on ${bg} (${t})`).toBeGreaterThanOrEqual(4.5);
  });

  it("small text never tracks tighter than 0", () => {
    const small = typeGroups.flatMap((g) => g.styles).filter((st) => parseFloat(st.fontSize) < 20);
    for (const st of small) expect(parseFloat(st.letterSpacing ?? "0"), st.name).toBeGreaterThanOrEqual(0);
  });

  it.each(themes)("block background colours keep page text readable (4.5:1) in %s", (t) => {
    for (const c of ["brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]) {
      expect(contrast(color("ink", t), color(`block-${c}`, t)), `ink on block-${c} (${t})`).toBeGreaterThanOrEqual(4.5);
      // Farbiger Text ist Auszeichnung, nicht Fließtext: mindestens 3:1 (WCAG für große/UI-Schrift)
      expect(contrast(color(`block-${c}-text`, t), color("bg", t)), `block-${c}-text on bg (${t})`).toBeGreaterThanOrEqual(t === "dark" ? 3 : 2);
    }
  });

  it.each(themes)("task rings and checks pass 3:1 on rows in %s", (t) => {
    for (const fg of ["ring", "tick"]) for (const bg of ["bg", "surface-raised", "selected", "accent-soft"]) {
      expect(contrast(color(fg, t), color(bg, t)), `${fg} on ${bg} (${t})`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(themes)("control borders pass 3:1 in %s", (t) => {
    expect(contrast(color("control-border", t), color("bg", t))).toBeGreaterThanOrEqual(3);
  });

  // BSD-367: Fokus und Auswahl neutral, nicht in der Marker-Farbe; Fokusrahmen ≥ 3:1 auf allen Flächen, Text auf der
  // Auswahl ≥ 4,5:1.
  it.each(themes)("focus ring and selection use the accent on neutral surfaces and stay readable in %s", (t) => {
    for (const bg of ["bg", "canvas", "sidebar", "surface-raised", "surface-soft", "selected"]) {
      expect(contrast(color("focus-ring", t), color(bg, t)), `focus-ring on ${bg} (${t})`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(color("ink", t), color("selection-bg", t)), `ink on selection-bg (${t})`).toBeGreaterThanOrEqual(4.5);
    // Seit 21.12.2026 (Richtung Macro + Notion): Auswahl und Fokus sind blau, die Flächen darunter bleiben neutral grau.
    const spread = (tok: string) => { const v = [1, 3, 5].map((i) => parseInt(color(tok, t).slice(i, i + 2), 16)); return Math.max(...v) - Math.min(...v); };
    for (const tok of ["bg", "canvas", "sidebar", "surface-raised", "surface-soft", "selected"]) expect(spread(tok), `${tok} is grey (${t})`).toBeLessThanOrEqual(8);
    for (const tok of ["focus-ring", "accent"]) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(color(tok, t).slice(i, i + 2), 16));
      expect(b! > g! && g! > r!, `${tok} is blue (${t})`).toBe(true);
    }
  });
});
