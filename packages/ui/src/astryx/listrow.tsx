// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Listenzeile (docs/design/elements.md, „Listenzeile“; 14.12.2026): EIN dichtes Zeilenmuster für die Listen der App
// (Home, Inbox, Agents) statt je Bereich eigener Karten. Eine Zeile `md` hoch: links Punkt (ungelesen) und Icon 16,
// Titel `ui`, dahinter eine zweite Angabe in `description` auf derselben Zeile, rechts Zusatz (z. B. Verlauf) und Zeit
// in `meta`. Aktionen stehen rechts und blenden beim Überfahren, mit Fokus und in der gewählten Zeile an der Stelle
// der Zeit ein (`actions`), oder stehen immer (`actionsShown="always"`). `agent` kennzeichnet Arbeit eines Agenten (seit 22. 12. 2026 ohne Strich).
// Aussehen in elements.css (.based-row), nur Tokens.
import type { MouseEvent, ReactNode } from "react";

export interface BasedListRowProps {
  title: string;
  state?: string;
  owner?: string;
  /** Icon 16 links (in `muted`; `iconTone="ink"`: wartet auf den Nutzer, `danger`: gescheitert). */
  icon?: ReactNode;
  iconTone?: "muted" | "ink" | "danger";
  /** 2: die zweite Angabe steht unter dem Titel statt dahinter, links ist Platz für ein größeres Zeichen (Eingang, Vorbild Linear, 22. 12. 2026). */
  lines?: 1 | 2;
  /** Zweite Angabe hinter dem Titel (`lines={2}`: darunter), gekürzt. */
  description?: ReactNode;
  /** Ganz rechts in `meta` (Zeit, Anzahl). */
  meta?: ReactNode;
  metaTone?: "muted" | "strong" | "danger";
  /** Vor der Zeit: Verlauf, Präsenz, Anzahl offen … */
  extra?: ReactNode;
  /** Knöpfe rechts (Icon-Knöpfe oder `ghost`). */
  actions?: ReactNode;
  /** `hover` (Standard): erscheinen an der Stelle der Zeit; `always`: stehen immer da. */
  actionsShown?: "hover" | "always";
  /** Ungelesen: Punkt links und Titel fett. `undefined` = kein Platz für den Punkt. */
  unread?: boolean;
  /** Arbeit eines Agenten (nur als `data-agent`). */
  agent?: boolean;
  /** In einer Auswahlliste (`listbox`): Zeile ist `option`, `selected` = `aria-selected`. */
  option?: boolean;
  selected?: boolean;
  /** Unter der Zeile (aufgeklappte frühere Einträge). Die Zeile wächst dann. */
  below?: ReactNode;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  onDoubleClick?: (e: MouseEvent<HTMLElement>) => void;
  as?: "div" | "li";
  id?: string;
  className?: string;
  ariaLabel?: string;
  /** Nur für Sprungziele (`-1`): die Zeile kann den Fokus bekommen, ohne Tab-Stopp zu sein. */
  tabIndex?: number;
  testID?: string;
  /** Weitere `data-*`-Attribute (z. B. `data-object` fürs Objektmenü). */
  data?: Record<string, string | undefined>;
}

export function BasedListRow({
  title, state, owner, icon, iconTone = "muted", description, meta, metaTone = "muted", extra, actions, actionsShown = "hover", unread, agent = false, option = false, lines = 1,
  selected = false, below, onClick, onDoubleClick, as = "div", id, className, ariaLabel, tabIndex, testID, data,
}: BasedListRowProps) {
  const Tag = as;
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(data ?? {})) if (v !== undefined) attrs[`data-${k}`] = v;
  const head = <span className="based-row-title" title={title}>{title}</span>;
  const desc = description ? <span className="based-row-desc t-desc" title={typeof description === "string" ? description : undefined}>{description}</span> : null;
  return (
    <Tag id={id} className={"based-row" + (className ? " " + className : "")} {...(option ? { role: "option", "aria-selected": selected } : {})}
      aria-label={ariaLabel} tabIndex={tabIndex} data-testid={testID} data-unread={unread ? "" : undefined} data-agent={agent ? "" : undefined} data-lines={lines === 2 ? "2" : undefined}
      data-actions={actions ? actionsShown : undefined} onClick={onClick} onDoubleClick={onDoubleClick} {...attrs}>
      <span className="based-row-line">
        {unread !== undefined ? <span className="based-row-dot" aria-hidden="true" /> : null}
        {icon ? <span className="based-row-icon" data-tone={iconTone} aria-hidden="true">{icon}</span> : null}
        {lines === 2 ? <span className="based-row-text">{head}{desc}</span> : <span className="based-fit">{head}{desc}</span>}
        {state && <span className="based-row-info t-desc" title={state}>{state}</span>}
        {owner && <span className="based-row-info t-desc" title={owner}>{owner}</span>}
        {extra ? <span className="based-row-extra">{extra}</span> : null}
        {meta !== undefined || actions ? (
          <span className="based-row-end">
            {meta !== undefined ? <span className="based-row-meta t-meta" data-tone={metaTone}>{meta}</span> : null}
            {actions ? <span className="based-row-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>{actions}</span> : null}
          </span>
        ) : null}
      </span>
      {below ? <span className="based-row-below">{below}</span> : null}
    </Tag>
  );
}
