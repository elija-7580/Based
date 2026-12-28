// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Ein Tipp soll genügen. iOS spielt nach jeder Berührung eine Maus nach; zeigt sich dabei etwas zum Drücken (`:hover`
 * mit Deckkraft, `display`, `visibility`), gilt der Tipp als Überfahren, und erst der zweite drückt. Darum gelten
 * Regeln, die beim Überfahren etwas zeigen, nicht zwischen Berühren und Klick: solange trägt `:root` `data-finger`
 * (packages/ui/src/native/finger.ts). Danach steht alles da wie bisher. `:where` lässt das Gewicht der Regeln, wie es ist.
 */
const HOVERED = /:hover|\[data-hot\]|\[data-hover\]/;
const REVEALS: Record<string, (value: string) => boolean> = {
  opacity: (v) => v !== "0",
  display: (v) => v !== "none",
  visibility: (v) => v === "visible",
};

export function afterTap(selector: string): string {
  if (!HOVERED.test(selector.replace(/:not\([^()]*\)/g, ""))) return selector;
  const root = /^(:root|html)(?![\w-])/.exec(selector)?.[0];
  return root ? `${root}:where(:not([data-finger]))${selector.slice(root.length)}` : `:where(:root:not([data-finger])) ${selector}`;
}

interface Decl { type: string; prop: string; value: string }
interface Rule { selectors: string[]; nodes?: Decl[]; parent?: { type: string } }

/** PostCSS-Plugin für die Styles aller Pakete (vite.config.ts). */
export function tapFirst() {
  return {
    postcssPlugin: "tap-first",
    Once(sheet: { walkRules(each: (rule: Rule) => void): void }) {
      sheet.walkRules((rule) => {
        if (rule.parent?.type === "rule" || !rule.nodes?.some((d) => d.type === "decl" && REVEALS[d.prop]?.(d.value))) return;
        const next = rule.selectors.map(afterTap);
        if (next.some((s, i) => s !== rule.selectors[i])) rule.selectors = next;
      });
    },
  };
}
