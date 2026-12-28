// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „/“ im Eingabefeld (Elijá, 24.12.2026: „/ geht nicht“): dieselbe kleine Liste am Feld wie bei „@“
// (useComposeMention.tsx, elements.md J7). Der Fokus bleibt im Text, Tippen filtert, ↑/↓ wählt, ↩ oder Tab nimmt,
// Esc schließt. Der Chat hat eigene Befehle und sein eigenes Menü (chat/ChatTools.tsx) und gibt hier nichts mit.
import { composing } from "../shell/composing.js";
import { BasedKeys } from "@based/ui/astryx";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon, type IconName } from "../icons.js";
import { primary } from "./useComposeMention.js";
import { filterCommands, type PaletteCommand } from "./NewPalette.js";

export interface ComposeCommand {
  id: string;
  title: string;
  icon: IconName;
  /** Rechts in der Zeile, leise (z. B. „Skill“). */
  kind?: string;
  keywords?: string;
  /** Führt aus und leert das Feld … */
  run?: () => void;
  /** … oder schreibt diesen Text ins Feld, zum Weitertippen. */
  insert?: string;
}

/** Was zu „/…“ passt, höchstens so viele Zeilen wie bei „@“; auch mit mehreren Wörtern („/new page“). Passt nichts, geht der Text wie jeder andere hinaus. */
export function composeCommandHits(text: string, commands: readonly ComposeCommand[]): ComposeCommand[] {
  const query = /^\/(?!\s)(.*)$/.exec(text)?.[1];
  if (query === undefined) return [];
  // „/ta“ meint „New task“ vor „Tasks template“: das „New“ vorn zählt beim Suchen nur als Stichwort.
  return filterCommands(commands.map((command) => ({ command, title: command.title.replace(/^New /, ""), keywords: `new ${command.keywords ?? ""}` })), query)
    .slice(0, 8).map((hit) => hit.command);
}

/** Reihenfolge bei leerer Suche: was man am häufigsten anlegt; alles Weitere steht dahinter und kommt beim Tippen. */
const FIRST = ["page", "new-task", "new-event", "new-project", "database", "chat", "capture"];

/** „/“ auf Home: anlegen, was „New“ anlegt, und Skills als Anfang des Auftrags. */
export function homeCommands(create: readonly PaletteCommand[], skills: readonly { id: string; name: string; enabled?: boolean }[]): ComposeCommand[] {
  const rank = (id: string) => { const at = FIRST.indexOf(id); return at < 0 ? FIRST.length : at; };
  return [
    ...create.map(({ id, title, icon, keywords, run }) => ({ id, title, icon, run, ...(keywords ? { keywords } : {}) })).sort((a, b) => rank(a.id) - rank(b.id)),
    ...skills.filter((k) => k.enabled !== false).map((k) => ({ id: `skill-${k.id}`, title: k.name, icon: "auto" as const, kind: "Skill", insert: `Use the skill “${k.name}”: ` })),
  ];
}

export function useComposeCommands(text: string, commands: readonly ComposeCommand[] | undefined, write: (value: string) => void, disabled: boolean) {
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const [active, setActive] = useState(0);
  const hits = !commands || disabled || !focused || dismissed === text ? [] : composeCommandHits(text, commands);
  const at = Math.min(active, Math.max(0, hits.length - 1));
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  // Esc gilt nur, bis sich der Text ändert: löschen und „/“ neu tippen öffnet die Liste wieder.
  useEffect(() => { setActive(0); setDismissed((was) => (was === text ? was : undefined)); }, [text]);
  useEffect(() => { list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" }); }, [at]);
  const pick = (c: ComposeCommand) => {
    write(c.insert ?? "");
    c.run?.();
  };
  /** true = die Taste gehört der Liste; das Feld sendet dann nicht. */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!hits.length || composing(e) || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "ArrowDown") setActive((at + 1) % hits.length);
    else if (e.key === "ArrowUp") setActive((at + hits.length - 1) % hits.length);
    else if (e.key === "Escape") setDismissed(text);
    else if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) pick(hits[at]!);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return {
    onKeyDown,
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    controls: hits.length ? id : undefined,
    list: hits.length ? (
      <div ref={list} className="mention-list" role="listbox" id={id} aria-label="Commands" data-testid="compose-commands">
        {hits.map((c, i) => (
          <div key={c.id} role="option" aria-selected={i === at} className="mention-row" data-active={i === at ? "" : undefined}
            onMouseDown={(e) => { e.preventDefault(); if (primary(e)) pick(c); }}>
            <span className="mention-icon" aria-hidden="true"><Icon name={c.icon} size={16} /></span>
            <span className="mention-title">{c.title}</span>
            {c.kind ? <span className="t-meta mention-kind">{c.kind}</span> : null}
          </div>
        ))}
        <div className="mention-foot t-meta"><BasedKeys keys="ArrowUp / ArrowDown" /> move <BasedKeys keys="Enter" /> choose <BasedKeys keys="Escape" /> close</div>
      </div>
    ) : null,
  };
}
