// Reine Abbildungen der Based-Wrapper auf Astryx-Props (ohne React, darum hier und getestet).
import type { ReactNode } from "react";
import { tidyEntries, type MenuEntry } from "../native/logic.js";

/** Based kennt vier Button-Rollen; „primary“ = Tinte, höchstens eine pro Ansicht. */
export type BasedButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type AstryxButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

export function buttonVariant(v: BasedButtonVariant | undefined): AstryxButtonVariant {
  return v === "danger" ? "destructive" : (v ?? "secondary");
}

/** Wie sich ein Dialog schließen lässt: beschäftigt → gar nicht, Formular → nicht per Klick daneben, sonst frei. */
export function dialogPurpose(opts: { busy?: boolean | undefined; form?: boolean | undefined; required?: boolean | undefined }): "required" | "form" | "info" {
  if (opts.busy || opts.required) return "required";
  return opts.form ? "form" : "info";
}

/** Fehlertext eines Formularfelds als Astryx-Status. */
export function fieldStatus(error: string | undefined): { type: "error"; message: string } | undefined {
  const message = error?.trim();
  return message ? { type: "error", message } : undefined;
}

export interface BasedMenuItem {
  /** Fehlt `label`, ist der Eintrag eine Trennlinie. */
  label?: string;
  description?: string;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Taste, die dasselbe ohne Menü tut („F2“): steht als Kappe rechts im Eintrag. */
  keys?: string;
  /** Der geltende Eintrag trägt rechts ein Häkchen, wie in `BasedPicker`. */
  checked?: boolean;
}

export type AstryxMenuOption<K = never> =
  | { type: "divider" }
  | { label: string; description?: string; onClick?: () => void; isDisabled?: boolean; variant?: "destructive"; endContent?: K };

/** Based-Menüeinträge → `items` von DropdownMenu; führende, doppelte und abschließende Trennlinien fallen weg. `cap` zeichnet die Taste, `check` ist das Häkchen (index.tsx). */
export function menuItems<K = never>(items: readonly BasedMenuItem[], cap?: (keys: string) => K, check?: K): AstryxMenuOption<K>[] {
  const out: AstryxMenuOption<K>[] = [];
  for (const it of items) {
    if (it.label === undefined) {
      const last = out[out.length - 1];
      if (out.length && !(last && "type" in last)) out.push({ type: "divider" });
      continue;
    }
    out.push({
      label: it.label,
      ...(it.description ? { description: it.description } : {}),
      ...(it.onSelect ? { onClick: it.onSelect } : {}),
      ...(it.disabled ? { isDisabled: true } : {}),
      ...(it.danger ? { variant: "destructive" as const } : {}),
      ...(it.checked && check !== undefined ? { endContent: check } : it.keys && cap ? { endContent: cap(it.keys) } : {}),
    });
  }
  const last = out[out.length - 1];
  if (last && "type" in last) out.pop();
  return out;
}

/** Dieselben Einträge für ein Menü des Systems (native/systemUI.ts). */
export function menuEntries(items: readonly BasedMenuItem[]): MenuEntry[] {
  return tidyEntries(items.map((it): MenuEntry => it.label === undefined ? { separator: true } : {
    label: it.label, run: () => it.onSelect?.(),
    ...(it.description ? { hint: it.description } : {}), ...(it.disabled ? { disabled: true } : {}), ...(it.danger ? { danger: true } : {}),
    ...(it.checked ? { checked: true } : {}),
  }));
}

export interface BasedPickerOption {
  id: string;
  label: string;
  description?: string;
  /** Kurzfassung für die Pille mit `brief`, wo der Platz knapp wird („Ask first“); wann sie gilt, sagt das CSS der Stelle. */
  short?: string;
  /** Zeichen vor dem Namen (Logo des Anbieters). */
  icon?: ReactNode;
  /** Häkchen unabhängig vom Wert, für eine zweite Wahl im selben Menü („Then by …“). */
  checked?: boolean;
  /** Steht da, lässt sich gerade nicht wählen (ausgegraut); `description` sagt warum. */
  disabled?: boolean;
}

/** Text der Filter-Pille (BasedPicker): „Type: All types“. Fehlt der Wert in den Optionen, nur das Label. */
export function pickerText(label: string, options: readonly BasedPickerOption[], value: string): string {
  const current = options.find((o) => o.id === value);
  return current ? `${label}: ${current.label}` : label;
}
