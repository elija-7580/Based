// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Button } from "@astryxdesign/core/Button";
import type { ReactNode } from "react";
import { ariaKeys, ButtonKeys } from "./keys.js";
import { buttonVariant, type BasedButtonVariant } from "./variants.js";

export interface BasedButtonProps {
  label: string;
  testID?: string;
  /** „primary“ höchstens einmal pro Ansicht. Standard: secondary. */
  variant?: BasedButtonVariant;
  size?: "sm" | "md" | "lg";
  type?: "button" | "submit";
  disabled?: boolean;
  /** Zeigt den Spinner und sperrt erneutes Auslösen. */
  busy?: boolean;
  icon?: ReactNode;
  onClick?: () => void;
  /** Genauerer Name für Screenreader, wenn das Label allein mehrdeutig ist (z. B. „Link“ in einer Liste). */
  ariaLabel?: string;
  /**
   * Tastenkürzel der Aktion in Register-Schreibweise („N“, „Mod+Enter“): erscheint als Tastenkappe, solange ⌘ gehalten
   * wird. Gemeinsame Handlungen nehmen ihre Taste aus `ACTION_KEYS`. Nicht für jede Zeile einer Liste.
   */
  keys?: string;
  /** Klappt einen Bereich auf der Seite auf und zu: `aria-expanded`. */
  expanded?: boolean;
}

export function BasedButton({ testID,label, variant, size = "md", type = "button", disabled = false, busy = false, icon, onClick, ariaLabel, keys, expanded }: BasedButtonProps) {
  // Mit Kappe nimmt Astryx `label` als aria-label (Kinder ≠ label) – ein eigener Name muss deshalb dort hinein, sonst
  // hieße jeder „Select“-Knopf einer Liste gleich („Select X“). Die Taste steht in aria-keyshortcuts, nicht im Namen.
  return <Button data-testid={testID} label={keys ? ariaLabel ?? label : label} {...(keys ? { children: <>{label}<ButtonKeys keys={keys} /></>, "aria-keyshortcuts": ariaKeys(keys) } : {})} variant={buttonVariant(variant)} size={size} type={type} isDisabled={disabled} isLoading={busy} icon={icon} {...(onClick ? { onClick: () => onClick() } : {})} {...(ariaLabel && !keys ? { "aria-label": ariaLabel } : {})} {...(expanded !== undefined ? { "aria-expanded": expanded } : {})} />;
}
