// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbundenes Ding als Zeile (docs/design/elements.md, „Objektzeile“; Codex-Review F20, 13.12.2026): Icon, Titel,
// rechts die Art der Verbindung in `meta`. Die ganze Zeile öffnet das Ding; eine Aktion (z. B. „Unlink“) steht als
// eigener Knopf daneben, nicht im Knopf. In einer Auswahlliste (`option`) trägt die gewählte Zeile `aria-selected`.
// Farben und Maße stehen im CSS der App (.backlink), hier nur Aufbau und Zugänglichkeit.
import { BasedKeys } from "./keys.js";
import type { ReactNode } from "react";

export interface BasedLinkRowProps {
  label: string;
  snippet?: string;
  showKey?: boolean;
  icon?: ReactNode;
  /** Rechts gedämpft: Art der Verbindung („Linked“, „Project“) oder zweite Angabe („Acme Inc.“). */
  meta?: string;
  onClick: () => void;
  /** Aktion neben der Zeile (Icon-Knopf); erscheint beim Überfahren und mit Fokus. */
  action?: ReactNode;
  /** In einer Auswahlliste: Zeile ist eine Option (Tastatur über die Liste, nicht per Tab). */
  option?: boolean;
  selected?: boolean;
  /** Die Zeile klappt einen Bereich darunter auf und zu (`aria-expanded`), statt etwas zu öffnen. */
  expanded?: boolean;
  /** `data-object` für das Objektmenü (Rechtsklick). */
  object?: string;
  id?: string;
  testID?: string;
}

export function BasedLinkRow({ label, snippet, showKey, icon, meta, onClick, action, option = false, selected = false, expanded, object, id, testID }: BasedLinkRowProps) {
  const row = (
    <button type="button" className="backlink" onClick={onClick} {...(option ? { role: "option", "aria-selected": selected, tabIndex: -1 } : {})}
      {...(expanded !== undefined ? { "aria-expanded": expanded } : {})} {...(object ? { "data-object": object } : {})} {...(id ? { id } : {})} {...(testID ? { "data-testid": testID } : {})}>
      {icon ? <span className="backlink-icon" aria-hidden="true">{icon}</span> : null}
      <span className="backlink-title" data-tip={label}>{label}</span>
      {snippet && <span className="t-desc unlinked-snippet" data-tip={snippet}>{snippet}</span>}
      {showKey && <span className="backlink-key" aria-hidden="true"><BasedKeys keys="Enter" /></span>}
      {meta ? <span className="t-meta connected-label">{meta}</span> : null}
    </button>
  );
  if (!action) return row;
  return <span className="backlink-with-action">{row}<span className="backlink-action">{action}</span></span>;
}
