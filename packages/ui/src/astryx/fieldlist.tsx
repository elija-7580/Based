// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Liste über einem Textfeld für „/“ und „@“ (docs/design/elements.md, „Liste am Feld“; 28.12.2026). Vorher sah sie auf
// Home, im Chat und beim Coding je anders aus. Der Fokus bleibt im Text: Tasten und die gewählte Zeile gehören dem Feld,
// hier stehen nur Aufbau, Zugänglichkeit und dass die gewählte Zeile sichtbar bleibt. Aussehen in elements.css.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { BasedKeys } from "./keys.js";

export interface BasedFieldListItem {
  id: string;
  title: string;
  /** Leise direkt hinter dem Namen („/rename title“). */
  hint?: string;
  /** Erklärung in derselben Zeile; wird bei knapper Breite gekürzt. */
  description?: string;
  /** Ganz rechts, leise: Art des Eintrags („Skill“, „Task“). */
  kind?: string;
  icon?: ReactNode;
  /** `data-object` für das Objektmenü (Rechtsklick). */
  object?: string;
}

export interface BasedFieldListProps {
  /** Name für Screenreader („Commands“, „Mention“). */
  label: string;
  items: readonly BasedFieldListItem[];
  active: number;
  onPick: (index: number) => void;
  /** Statt der Zeilen, solange nichts zu wählen ist („Searching…“). */
  empty?: string;
  /** Es fehlt etwas (eine Quelle hat nicht geantwortet): steht unter den Zeilen, statt „Nothing found.“ zu behaupten. */
  problem?: ReactNode;
  /** Taste und Wort für das Übernehmen im Fuß, der beim Halten von ⌘ erscheint. */
  accept?: { keys: string; label: string };
  id?: string;
  testID?: string;
}

export function BasedFieldList({ label, items, active, onPick, empty, problem, accept = { keys: "Enter", label: "choose" }, id, testID }: BasedFieldListProps) {
  const list = useRef<HTMLDivElement>(null);
  // Von Hand statt scrollIntoView: das rollte auch das Gespräch dahinter.
  useLayoutEffect(() => {
    const el = list.current, row = el?.querySelector<HTMLElement>("[data-active]");
    if (!el || !row) return;
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight;
  }, [active, items]);
  return (
    <div ref={list} className="based-field-list" role="listbox" id={id} aria-label={label} data-testid={testID} data-wide={items.some((x) => x.description) ? "" : undefined}>
      {items.map((x, i) => (
        <div key={x.id} role="option" aria-selected={i === active} className="based-field-row" data-active={i === active ? "" : undefined} data-object={x.object}
          onMouseDown={(e) => { if (e.button !== 0) return; e.preventDefault(); onPick(i); }}>
          {x.icon ? <span className="based-field-row-icon" aria-hidden="true">{x.icon}</span> : null}
          <span className="based-field-row-title">{x.title}{x.hint ? <span className="based-field-row-quiet"> {x.hint}</span> : null}</span>
          {x.description ? <span className="based-field-row-text based-field-row-quiet">{x.description}</span> : null}
          {x.kind ? <span className="based-field-row-kind t-meta">{x.kind}</span> : null}
        </div>
      ))}
      {problem ? <div className="based-field-list-empty" onMouseDown={(e) => e.preventDefault()}>{problem}</div>
        : items.length === 0 && empty ? <p className="based-field-list-empty t-desc" role="status">{empty}</p> : null}
      <div className="based-field-list-foot t-meta"><BasedKeys keys="ArrowUp / ArrowDown" /> move <BasedKeys keys={accept.keys} /> {accept.label} <BasedKeys keys="Escape" /> close</div>
    </div>
  );
}
