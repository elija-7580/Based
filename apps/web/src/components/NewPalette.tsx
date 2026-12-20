// BSD-204: Befehlspalette „New…“ (⌘N), wie SearchOverlay.swift im Modus „New“: Seite, Datenbank, Chat, Import.
// Tippen filtert, Pfeiltasten wählen, Enter führt aus, Esc schließt. Aussehen wie Quick Find.
// BSD-256: Bei leerem Suchfeld führen die Ziffern 1–9 den Eintrag mit dieser Nummer sofort aus (Nummer rechts sichtbar);
// beim Tippen filtern Ziffern wie jeder andere Buchstabe.
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { PhoneQuickActions } from "../phone/PhoneQuickActions.js";
import { guarded } from "../shell/ViewBoundary.js";
import { creation } from "../shell/capabilities.js";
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
 * mit dem KI-Schalter sichtbar ist.
 */
export function createCommands(ai: boolean, open: (route: Route, kind: CreateKind) => void, channel = CHANNEL): PaletteCommand[] {
  return (Object.keys(creation) as CreateKind[]).flatMap(kind => {
    const { route, ...info } = creation[kind];
    if (!commandVisible(route.name, channel) || (route.name === "team" && !ai)) return [];
    return [{ ...info, id: "new-" + kind, run: () => open(route, kind) }];
  });
}

/**
 * Befehle, deren Titel oder Stichworte alle Wörter der Eingabe enthalten. Wer den Titel trifft, steht vorn
 * (gleicher Titel, dann Titel beginnt so, dann alle Wörter im Titel, dann nur über Stichworte); sonst bleibt die
 * Reihenfolge. Sonst gewann „New AI chat“ (Stichwort „agent“) gegen „New agent“.
 */
export function filterCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const rank = (c: PaletteCommand) => {
    const title = c.title.toLowerCase();
    return title === q ? 0 : title.startsWith(q) ? 1 : words.every((w) => title.includes(w)) ? 2 : 3;
  };
  return commands
    .filter((c) => {
      const hay = (c.title + " " + (c.keywords ?? "")).toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .map((c, i) => ({ c, i, r: q ? rank(c) : 0 }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}

export const NewPalette = guarded("NewPalette", NewPaletteContent);
function NewPaletteContent({ commands, onClose, quickNotes }: { quickNotes?: boolean; commands: readonly PaletteCommand[]; onClose: () => void }) {
  // BSD-421/438: Fokus (und Schreibmarke) zurück, wenn die Leiste zugeht – nicht, wenn ein Befehl lief (neue Seite …)
  const ran = useRef(false);
  useRestoreFocus(() => ran.current);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const listID = useId();
  const input = useRef<HTMLInputElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  // Keep the iPhone keyboard closed until the user actually wants to filter.
  useEffect(() => { (quickNotes ? sheet : input).current?.focus(); }, [quickNotes]);
  const [expanded, setExpanded] = useState(false);
  const compact = quickNotes && !expanded && !query.trim();
  const items = compact
    ? ["page", "new-task", "new-event", "capture"].flatMap(id => commands.filter(c => c.id === id))
    : filterCommands(commands, query);
  const run = (i: number) => {
    const c = items[i];
    if (!c) return;
    ran.current = true;
    onClose();
    c.run();
  };
  return (
    <div className="qf-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={sheet} tabIndex={-1} role="dialog" aria-modal="true" aria-label="New" className="qf" data-testid="new-palette"
        onKeyDown={e => { if (!e.defaultPrevented && e.key === "Escape") onClose(); }}>
        {compact && <PhoneQuickActions onPick={() => { ran.current = true; onClose(); }} />}
        <div className="qf-field">
          <Icon name="plus" size={18} />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={listID}
            aria-activedescendant={items[selected] ? `${listID}-${selected}` : undefined}
            aria-label="New" placeholder={quickNotes ? "Find an action…" : "Create something new…"} value={query}
            onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
            onKeyDown={(e) => {
              if (!quickNotes && query === "" && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
                const i = Number(e.key) - 1;
                if (items[i]) { e.preventDefault(); run(i); }
              }
              else if (e.key === "ArrowDown") { e.preventDefault(); setSelected((s) => Math.max(0, Math.min(items.length - 1, s + 1))); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSelected((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); run(selected); }
              else if (e.key === "Escape") { e.preventDefault(); onClose(); }
            }} />
          {quickNotes && <BasedIconButton label="Close" icon={<Icon name="close" />} onClick={onClose} />}
        </div>
        {!quickNotes && <div className="qf-head t-meta">New</div>}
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
        {compact && <BasedButton label="All actions" variant="ghost" icon={<Icon name="more" />}
          onClick={() => { setExpanded(true); setSelected(0); sheet.current?.focus(); }} />}
      </div>
    </div>
  );
}
