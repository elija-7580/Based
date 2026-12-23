// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Button } from "@astryxdesign/core/Button";
import type { ReactNode } from "react";
import { BasedKeys, visibleKeys } from "./keys.js";
import { buttonVariant, type BasedButtonVariant } from "./variants.js";

export interface BasedButtonProps {
  label: string;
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
   * Tastenkürzel der Aktion in Register-Schreibweise („N“, „Mod+Enter“): steht als Tastenkappe hinter dem Label.
   * Für die Hauptaktion eines Screens und die Aktionen einer Vorschau – nicht für jede Zeile einer Liste.
   */
  keys?: string;
}

export function BasedButton({ label, variant, size = "md", type = "button", disabled = false, busy = false, icon, onClick, ariaLabel, keys }: BasedButtonProps) {
  // Mit Kappe nimmt Astryx `label` als aria-label (Kinder ≠ label) – ein eigener Name muss deshalb dort hinein, sonst
  // hieße jeder „Select“-Knopf einer Liste gleich („Select X“).
  return <Button label={keys ? `${ariaLabel ?? label} ${visibleKeys(keys)}` : label} {...(keys ? { children: <>{label}{" "}<span className="based-button-keys" data-keys={keys}><BasedKeys keys={keys} /></span></> } : {})} variant={buttonVariant(variant)} size={size} type={type} isDisabled={disabled} isLoading={busy} icon={icon} {...(onClick ? { onClick: () => onClick() } : {})} {...(ariaLabel && !keys ? { "aria-label": ariaLabel } : {})} />;
}
