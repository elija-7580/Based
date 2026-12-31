// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// 22. 12. 2026: eine Liste für Filter, Sortierung und Gruppierung. Der erste Klick zeigt sofort die Felder der
// Datenbank (vorher ein leeres Blatt mit „+ Add …“), der zweite setzt die Regel. Ab neun Feldern mit Suche.
import { useState, type ReactNode } from "react";
import type { PropertySchema } from "@based/core";
import { composing, Icon, MenuItem, MenuLabel, PROPERTY_ICONS } from "../ui.js";

const SEARCH_FROM = 9;

export function PropertyPicker({ title, properties, selected, onPick, none, children }: {
  /** „Filter by“, „Sort by“, „Group by“: Überschrift und Name der Liste. */
  title: string;
  properties: readonly PropertySchema[];
  selected?: string | undefined;
  onPick: (p: PropertySchema) => void;
  /** Erste Zeile „None“ (nur Gruppierung). */
  none?: (() => void) | undefined;
  /** Weitere Zeilen unter der Liste. */
  children?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const searchable = properties.length >= SEARCH_FROM;
  const q = query.trim().toLowerCase();
  const shown = q ? properties.filter((p) => p.name.toLowerCase().includes(q)) : properties;
  return (
    <div className="dbui-settings-pages" role="menu" aria-label={title}>
      <MenuLabel>{title}</MenuLabel>
      {searchable && (
        <input className="dbui-input dbui-pick-search" type="search" aria-label="Search properties" placeholder="Search" value={query} data-autofocus autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === "Enter" && shown[0]) { e.preventDefault(); onPick(shown[0]); }
            if (e.key === "ArrowDown") {
              e.preventDefault(); e.stopPropagation();
              e.currentTarget.parentElement?.querySelector<HTMLElement>(".dbui-menu-scroll [role=menuitem]")?.focus();
            }
          }} />
      )}
      <div className="dbui-menu-scroll">
        {none && !q && <MenuItem icon={<Icon name="close" />} selected={!selected} onClick={none}>None</MenuItem>}
        {shown.map((p, i) => (
          <MenuItem key={p.id} icon={<Icon name={PROPERTY_ICONS[p.type] ?? "text"} />} selected={p.id === selected} autoFocus={!searchable && (selected ? p.id === selected : i === 0)}
            testID={`pick-${p.id}`} onClick={() => onPick(p)}>{p.name}</MenuItem>
        ))}
        {shown.length === 0 && <p className="dbui-hint" role="status">No property found</p>}
      </div>
      {children}
    </div>
  );
}

/** Nach der Wahl eines Felds springt der Fokus in die neue Regel, damit man gleich weitertippt. */
export function focusRule(root: HTMLElement | null, selector: string) {
  const all = root?.querySelectorAll<HTMLElement>(selector);
  focusField(all?.[all.length - 1]);
}

/** Vor dem Entfernen bleibt der Fokus in derselben Regelliste, auch bei verschachtelten Filtern. */
export function focusAdjacentRule(button: HTMLButtonElement) {
  const rows = [...(button.closest(".dbui-popover")?.querySelectorAll<HTMLElement>(".dbui-filter-row") ?? [])];
  const i = rows.findIndex(row => row.contains(button));
  const next = rows[i + 1] ?? rows[i - 1];
  focusField(next?.querySelector<HTMLSelectElement>("select"));
}

function focusField(field?: HTMLElement | null) {
  // Am iPad klappt eine Auswahl auf, sobald sie den Fokus bekommt. Dort bekommt ihn das Fenster um sie herum.
  const at = field?.matches("select") && globalThis.matchMedia?.("(hover: none)")?.matches ? field.closest<HTMLElement>(".dbui-popover") : field;
  if (at && at !== field) at.tabIndex = -1;
  at?.focus({ preventScroll: true });
  field?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
