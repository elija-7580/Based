// BSD-204: Befehlspalette „New…“ (⌘N), wie SearchOverlay.swift im Modus „New“: Seite, Datenbank, Chat, Import.
// Tippen filtert, Pfeiltasten wählen, Enter führt aus, Esc schließt. Aussehen wie Quick Find.
// BSD-256: Bei leerem Suchfeld führen die Ziffern 1–9 den Eintrag mit dieser Nummer sofort aus (Nummer rechts sichtbar);
// beim Tippen filtern Ziffern wie jeder andere Buchstabe.
import { useEffect, useId, useRef, useState } from "react";
import { useRestoreFocus } from "../shell/restoreFocus.js";
import { Icon, type IconName } from "../icons.js";
import { CHANNEL, commandVisible } from "../shell/beta.js";
import type { CreateKind } from "../shell/createIntent.js";
import type { Route } from "../shell/router.js";

export interface PaletteCommand {
  id: string;
  title: string;
  hint?: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
}

/**
 * „New…“ legt jede Objektart an (Elijá, 13.12.2026), nicht nur Seiten: Aufgabe, Person, Firma, Termin, Datei. Jeder
 * Eintrag öffnet den Bereich, dem die Art gehört, und der legt dort an (shell/createIntent.ts). Nur, was im Kanal und
 * mit dem KI-Schalter sichtbar ist (Tasks gehört zu den KI-Bereichen).
 */
export function createCommands(ai: boolean, open: (route: Route, kind: CreateKind) => void, channel = CHANNEL): PaletteCommand[] {
  const all: (PaletteCommand & { show: boolean })[] = [
    { id: "new-task", title: "New task", icon: "tasks", keywords: "todo aufgabe assign agent", show: ai, run: () => open({ name: "tasks" }, "task") },
    { id: "new-person", title: "New person", icon: "person", keywords: "contact customer kontakt people crm", show: commandVisible("customers", channel), run: () => open({ name: "customers" }, "person") },
    { id: "new-company", title: "New company", icon: "buildings", keywords: "organization firma customer crm", show: commandVisible("customers", channel), run: () => open({ name: "customers", view: "companies" }, "company") },
    { id: "new-event", title: "New event", icon: "calendar", keywords: "termin meeting appointment calendar", show: commandVisible("calendar", channel), run: () => open({ name: "calendar" }, "event") },
    { id: "new-file", title: "Upload a file", icon: "drive", keywords: "datei pdf image document drive upload", show: commandVisible("drive", channel), run: () => open({ name: "drive" }, "file") },
  ];
  return all.filter((c) => c.show).map(({ show: _show, ...c }) => c);
}

/** Befehle, deren Titel oder Stichworte alle Wörter der Eingabe enthalten (Reihenfolge bleibt). */
export function filterCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((c) => {
    const hay = (c.title + " " + (c.keywords ?? "")).toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function NewPalette({ commands, onClose }: { commands: readonly PaletteCommand[]; onClose: () => void }) {
  // BSD-421/438: Fokus (und Schreibmarke) zurück, wenn die Leiste zugeht – nicht, wenn ein Befehl lief (neue Seite …)
  const ran = useRef(false);
  useRestoreFocus(() => ran.current);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const listID = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const items = filterCommands(commands, query);
  const run = (i: number) => {
    const c = items[i];
    if (!c) return;
    ran.current = true;
    onClose();
    c.run();
  };
  return (
    <div className="qf-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="New" className="qf" data-testid="new-palette">
        <div className="qf-field">
          <Icon name="plus" size={18} />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={listID}
            aria-activedescendant={items[selected] ? `${listID}-${selected}` : undefined}
            aria-label="New" placeholder="Create something new…" value={query}
            onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
            onKeyDown={(e) => {
              if (query === "" && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
                const i = Number(e.key) - 1;
                if (items[i]) { e.preventDefault(); run(i); }
              }
              else if (e.key === "ArrowDown") { e.preventDefault(); setSelected((s) => Math.min(items.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSelected((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); run(selected); }
              else if (e.key === "Escape") { e.preventDefault(); onClose(); }
            }} />
        </div>
        <div className="qf-head t-meta">New</div>
        <ul id={listID} role="listbox" aria-label="Commands" className="qf-list">
          {items.map((c, i) => (
            <li key={c.id} id={`${listID}-${i}`} role="option" aria-selected={i === selected} className="qf-item"
              onMouseMove={() => setSelected(i)} onClick={() => run(i)}>
              <span className="tile"><Icon name={c.icon} size={18} /></span>
              <span className="grow"><strong>{c.title}</strong></span>
              {c.hint ? <span className="key keycap qf-key">{c.hint}</span> : null}
              {query === "" && i < 9 ? <span className="key keycap qf-key qf-digit" aria-label={`Press ${i + 1}`}>{i + 1}</span> : null}
            </li>
          ))}
          {items.length === 0 ? <li className="qf-none t-desc">Nothing to create by that name</li> : null}
        </ul>
      </div>
    </div>
  );
}
