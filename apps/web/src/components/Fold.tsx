// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Selten Gebrauchtes zum Aufklappen, mit dem Winkel der App statt dem Dreieck des Browsers.
import type { ReactNode } from "react";
import { Icon } from "../icons.js";
import "./fold.css";

export function Fold({ label, open, onToggle, children }: { label: string; open?: boolean; onToggle?: (open: boolean) => void; children: ReactNode }) {
  return (
    <details className="fold" open={open} onToggle={(e) => onToggle?.(e.currentTarget.open)}>
      <summary className="t-meta"><Icon name="chevron" size={14} />{label}</summary>
      {children}
    </details>
  );
}
