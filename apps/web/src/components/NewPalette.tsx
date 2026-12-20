// BSD-204: Befehlspalette „New…“ (⌘N), wie SearchOverlay.swift im Modus „New“: Seite, Datenbank, Chat, Import.
// Tippen filtert, Pfeiltasten wählen, Enter führt aus, Esc schließt. Aussehen wie Quick Find.
// BSD-256: Bei leerem Suchfeld führen die Ziffern 1–9 den Eintrag mit dieser Nummer sofort aus (Nummer rechts sichtbar);
// beim Tippen filtern Ziffern wie jeder andere Buchstabe.
import { BasedButton, BasedKeys, BasedQuickPicker, visibleKeys } from "@based/ui/astryx";
import { bindDigit, defaultBindings, readBindings, saveBindings, type CreatePrefs } from "../shell/createPrefs.js";
import "./commands.css";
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
function NewPaletteContent({ commands, onClose }: { commands: readonly PaletteCommand[]; onClose: () => void }) {
  // BSD-421/438: Fokus (und Schreibmarke) zurück, wenn die Leiste zugeht – nicht, wenn ein Befehl lief (neue Seite …)
  const ran = useRef(false);
  useRestoreFocus(() => ran.current);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const listID = useId();
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [prefs, setPrefs] = useState(() => readBindings(commands));
  const [draft, setDraft] = useState<CreatePrefs>();
  const [failed, setFailed] = useState(false);
  const editing = !!draft;
  useEffect(() => {
    if (editing) dialog.current?.querySelector<HTMLElement>(".based-quick-trigger")?.focus();
    else input.current?.focus();
  }, [editing]);
  const byId = new Map(commands.map(c => [c.id, c]));
  const pinned = prefs.slots.flatMap(id => byId.get(id) ?? []);
  const rest = commands.filter(c => !prefs.slots.includes(c.id));
  const items = query ? filterCommands(commands, query) : [...pinned, ...rest];
  const run = (i: number) => {
    const c = items[i];
    if (!c) return;
    ran.current = true;
    onClose();
    c.run();
  };
  const move = (to: number) => {
    if (!items[to]) return;
    setSelected(to);
    document.getElementById(`${listID}-${to}`)?.scrollIntoView({ block: "nearest" });
  };
  const binding = (prefs: CreatePrefs, index: number) => {
    const direct = index < 0;
    const keys = direct ? "Mod+N" : String(index + 1);
    const id = direct ? prefs.direct : prefs.slots[index] ?? "";
    const fallback = direct ? "Open Create menu" : "Unassigned";
    const options = commands.map(c => {
      const slot = prefs.slots.indexOf(c.id);
      return { id: c.id, label: c.title, group: "Actions", detail: direct || slot < 0 ? "" : String(slot + 1),
        icon: <Icon name={c.icon} size={16} />, keywords: c.keywords ?? "" };
    });
    return <div className="create-binding" key={keys}>
      <BasedKeys keys={keys} />
      <BasedQuickPicker testID={"bind-" + keys} label={visibleKeys(keys)} value={id} title={byId.get(id)?.title ?? fallback}
        scope={direct ? "Create shortcut" : "Create menu"} placeholder="Find an action…"
        options={[{ id: "", label: fallback, detail: "", group: "" }, ...options]}
        onChange={value => setDraft(direct ? { ...prefs, direct: value } : bindDigit(prefs, index, value))}
        onFavorite={() => {}} />
    </div>;
  };
  const cancel = () => draft ? setDraft(undefined) : onClose();
  return (
    <div className="qf-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label="New" className="qf create-palette" data-testid="new-palette"
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") { e.preventDefault(); cancel(); }
          if (e.key !== "Tab") return;
          const stops = e.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled)");
          const first = stops[0], last = stops[stops.length - 1];
          if (e.target === (e.shiftKey ? first : last)) {
            e.preventDefault();
            (e.shiftKey ? last : first)?.focus();
          }
        }}>
        {draft ? <>
          <div className="qf-field">
            <strong>Customize Create</strong>
            <BasedButton label="Reset" variant="ghost" onClick={() => setDraft(defaultBindings(commands))} />
            <BasedButton label="Done" variant="primary" onClick={() => {
              if (!saveBindings(draft)) { setFailed(true); return; }
              setPrefs(draft); setDraft(undefined); setQuery(""); setSelected(0);
            }} />
          </div>
          <div className="create-bindings">
            {failed && <div role="alert">Could not save shortcuts on this device.</div>}
            {binding(draft, -1)}
            <div className="t-desc">Create in the sidebar always opens this menu.</div>
            <div className="qf-head t-meta">Number keys in Create</div>
            {draft.slots.map((_, i) => binding(draft, i))}
          </div>
        </> : <>
          <div className="qf-field">
            <Icon name="plus" size={18} />
            <input ref={input} role="combobox" aria-expanded="true" aria-controls={listID}
              aria-activedescendant={items[selected] ? `${listID}-${selected}` : undefined}
              aria-label="New" placeholder="Create something new…" value={query}
              onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (!query && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  const assigned = prefs.slots[Number(e.key) - 1];
                  if (assigned) { e.preventDefault(); run(items.findIndex(c => c.id === assigned)); }
                }
                else if (e.key === "ArrowDown") { e.preventDefault(); move(selected + 1); }
                else if (e.key === "ArrowUp") { e.preventDefault(); move(selected - 1); }
                else if (e.key === "Enter") { e.preventDefault(); run(selected); }
              }} />
            <BasedButton label="Customize" variant="ghost" onClick={() => { setFailed(false); setDraft(prefs); }} />
          </div>
          <ul id={listID} role="listbox" aria-label="Commands" className="qf-list">
            {items.map((c, i) => {
              const digit = query ? 0 : prefs.slots.indexOf(c.id) + 1;
              const heading = query ? "" : i === pinned.length ? "More actions" : i === 0 ? "Quick create" : "";
              return <li key={c.id} role="presentation">
                {heading && <div className="qf-head t-meta" aria-hidden="true">{heading}</div>}
                <div id={`${listID}-${i}`} role="option" aria-selected={i === selected} className="qf-item"
                  onMouseMove={() => setSelected(i)} onClick={() => run(i)}>
                  <Icon name={c.icon} size={18} />
                  <span className="grow"><strong>{c.title}</strong></span>
                  {c.id === prefs.direct ? <BasedKeys keys="Mod+N" /> : c.hint && <BasedKeys keys={c.hint} />}
                  {digit > 0 && <span className="qf-digit" aria-label={`Press ${digit}`}><BasedKeys keys={String(digit)} /></span>}
                </div>
              </li>;
            })}
            {!items.length && <li className="qf-none t-desc">Nothing to create by that name</li>}
          </ul>
        </>}
      </div>
    </div>
  );
}
