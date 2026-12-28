// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeile, Kürzel und Farben, die alle Menüs des Block-Editors teilen (Blockmenü, Formatleiste, Tabellenmenü).
import type { ReactNode } from "react";
import { comboLabel } from "@based/ui";
import { ChevronIcon } from "../ui/icons.js";

/** BSD-622: Kürzel aus der Register-Schreibweise („Mod+Shift+P“) in der Schreibweise des Systems – „⇧⌘P“ auf dem Mac,
 *  „Ctrl+Shift+P“ sonst (wie Tastenkappen, Übersicht und Kontextmenü; @based/ui keys.ts). */
export function keyHint(combo: string): string {
  const nav = (globalThis.navigator ?? {}) as { platform?: string; userAgent?: string };
  return comboLabel(combo, /Mac|iPhone|iPad/.test(nav.platform ?? "") || /Mac OS X|iPhone|iPad/.test(nav.userAgent ?? ""));
}

/** Zeile in einem Editor-Menü: Icon links in einer Spalte, Text, Kürzel rechts – wie `.menu-item` der App. */
export function MenuRow({ icon, label, hint, danger, sub, role = "menuitem", checked, onSelect }: {
  icon: ReactNode; label: string; hint?: string | undefined; danger?: boolean | undefined; sub?: boolean | undefined;
  role?: "menuitem" | "menuitemradio" | "menuitemcheckbox"; checked?: boolean | undefined; onSelect: () => void;
}) {
  return (
    <div role={role} tabIndex={-1} aria-checked={role === "menuitem" ? undefined : checked === true} aria-haspopup={sub ? "menu" : undefined}
      className={"bx2-menu-item" + (danger ? " bx2-menu-danger" : "")} onClick={onSelect}>
      <span className="bx2-menu-glyph" aria-hidden="true">{icon}</span>
      <span className="bx2-menu-text">{label}</span>
      {hint ? <span className="bx2-menu-hint">{hint}</span> : null}
      {sub ? <span className="bx2-menu-sub" aria-hidden="true"><ChevronIcon /></span> : null}
    </div>
  );
}

export const BLOCK_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
