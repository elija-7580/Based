// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bausteine der dreispaltigen Arbeitsfläche (docs/design/elements.md, „Arbeitsfläche in Spalten“; 21.12.2026):
// links wählt man, wessen Arbeit man sieht (Auswahlzeile), in der Mitte stehen die Einträge in zuklappbaren Gruppen
// (Gruppenkopf mit Anzahl), rechts die Vorschau. Aussehen in elements.css, nur Tokens.
import type { ReactNode } from "react";

export interface BasedChoiceRowProps {
  title: string;
  /** Zweite Zeile: Stand oder Rolle, gekürzt. */
  detail?: ReactNode;
  /** `danger`: wartet auf den Nutzer, `active`: arbeitet gerade. */
  tone?: "muted" | "active" | "danger";
  selected: boolean;
  onSelect: () => void;
  /** Rechts in `meta`; 0 und undefined zeigen nichts. */
  count?: number;
  ariaLabel?: string;
  as?: "li" | "div";
  /** Nur für Sprungziele (`-1`). */
  tabIndex?: number;
  testID?: string;
  data?: Record<string, string | undefined>;
}

/** Auswahlzeile: zwei Zeilen, links ein Stand-Punkt. Die gewählte trägt `aria-current`. */
export function BasedChoiceRow({ title, detail, tone = "muted", selected, onSelect, count, ariaLabel, as = "li", tabIndex, testID, data }: BasedChoiceRowProps) {
  const Tag = as;
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(data ?? {})) if (v !== undefined) attrs[`data-${k}`] = v;
  return (
    <Tag className="based-choice" aria-label={as === "li" ? ariaLabel ?? title : undefined} tabIndex={tabIndex} data-testid={testID} data-tone={tone} {...attrs}>
      <button type="button" className="based-choice-button" aria-current={selected ? "true" : undefined} onClick={onSelect}>
        <span className="based-choice-dot" aria-hidden="true" />
        <span className="based-choice-text">
          <span className="based-choice-title" title={title}>{title}</span>
          {detail ? <span className="based-choice-detail t-desc">{detail}</span> : null}
        </span>
        {count ? <span className="based-choice-count t-meta">{count}</span> : null}
      </button>
    </Tag>
  );
}

export interface BasedGroupHeadProps {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  /** `danger`: hier wartet etwas auf den Nutzer. */
  tone?: "muted" | "danger";
  /** Id der Liste, die der Kopf auf- und zuklappt. */
  controls?: string;
  testID?: string;
}

/** Gruppenkopf einer Liste: Pfeil, Name, Anzahl. Der ganze Kopf klappt auf und zu. */
export function BasedGroupHead({ label, count, open, onToggle, tone = "muted", controls, testID }: BasedGroupHeadProps) {
  return (
    <h3 className="based-group-head" data-tone={tone} data-testid={testID}>
      <button type="button" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
        <svg className="based-group-arrow" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span>{label}</span>
        <span className="t-meta">{count}</span>
      </button>
    </h3>
  );
}
