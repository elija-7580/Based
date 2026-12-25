// Tastenkürzel als Tastenkappe (docs/design/elements.md): eine flache Kappe je Kombination („⇧⌘K“ bzw. „Ctrl+Shift+K“),
// überall dieselbe – Menü, Tooltip, Seitenleiste, Übersicht, ⌘-Anzeige. Nimmt die Schreibweise des Tastatur-Registers
// („Mod+Shift+K“, mehrere mit „ / “).
import { Fragment } from "react";
import { comboKeys, comboLabel, parseCombo } from "../keys.js";

const KBD_KEY: Record<string, string> = { arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", "+": "plus", arrows: "↑↓←→" };

/** Register-Schreibweise → „mod+shift+k“ (für Bausteine, die Tasten einzeln brauchen). */
export function kbdKeys(combo: string): string {
  const c = parseCombo(combo);
  return [...(c.mod ? ["mod"] : []), ...(c.ctrl ? ["ctrl"] : []), ...(c.alt ? ["alt"] : []), ...(c.shift ? ["shift"] : []), KBD_KEY[c.key] ?? c.key].join("+");
}

const apple = (): boolean => {
  const nav = (globalThis.navigator ?? {}) as { platform?: string; userAgent?: string };
  return /Mac|iPhone|iPad/.test(nav.platform ?? "") || /Mac OS X|iPhone|iPad/.test(nav.userAgent ?? "");
};

/** Eine Taste als Text für Tooltips und Namen („⌘K“ bzw. „Ctrl+K“). */
export function visibleKeys(keys: string): string {
  const mac = apple();
  return keys.split(" / ").map((k) => comboLabel(k, mac)).join(" ");
}

const ARIA_KEY: Record<string, string> = { esc: "Escape", escape: "Escape", enter: "Enter", space: "Space", backspace: "Backspace", delete: "Delete", tab: "Tab", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight" };

/** Register-Schreibweise → `aria-keyshortcuts`: so kennt eine Vorlesehilfe die Taste, ohne dass sie im Namen des Knopfs steht. */
export function ariaKeys(keys: string): string {
  const mac = apple();
  return keys.split(" / ").map((k) => {
    const c = parseCombo(k);
    const key = ARIA_KEY[c.key] ?? (c.key.length === 1 || /^f\d+$/.test(c.key) ? c.key.toUpperCase() : c.key);
    return [...(c.mod ? [mac ? "Meta" : "Control"] : []), ...(c.ctrl ? ["Control"] : []), ...(c.alt ? ["Alt"] : []), ...(c.shift ? ["Shift"] : []), key].join("+");
  }).join(" ");
}

/**
 * Tastenkappe eines Knopfs (24.12.2026, Elijá: „das sollte doch erst auftauchen, wenn man lange Command gedrückt hält“):
 * in Ruhe unsichtbar, beim Halten von ⌘ hängt sie an der unteren Kante, ohne etwas zu verschieben (elements.css).
 * `data-keys` ist zugleich die Belegung: der Bildschirm drückt den Knopf mit dieser Taste (apps/web/src/shell/screenKeys.ts).
 */
export function ButtonKeys({ keys }: { keys: string }) {
  return <span className="based-button-keys" data-keys={keys} aria-hidden="true"><BasedKeys keys={keys} /></span>;
}

export function BasedKeys({ keys }: { keys: string }) {
  const mac = apple();
  const all = keys.split(" / ");
  const spoken = all.map((k) => comboKeys(k, mac).join(" + ")).join(" or ");
  return (
    <span className="keycaps" role="img" aria-label={spoken}>
      {all.map((k) => <Fragment key={k}><kbd className="keycap" aria-hidden="true">{comboLabel(k, mac)}</kbd></Fragment>)}
    </span>
  );
}
