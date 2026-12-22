// BSD-204: Befehlspalette „New…“ (⌘N), wie SearchOverlay.swift im Modus „New“: Seite, Datenbank, Chat, Import.
// Tippen filtert, Pfeiltasten wählen, Enter führt aus, Esc schließt. Aussehen wie Quick Find.
// BSD-256: Bei leerem Suchfeld führen die Ziffern 1–9 den Eintrag mit dieser Nummer sofort aus (Nummer rechts sichtbar);
// beim Tippen filtern Ziffern wie jeder andere Buchstabe.
import { BasedButton, BasedKeys, BasedIconButton, visibleKeys } from "@based/ui/astryx";
import { bindDigit, defaultBindings, moveAction, readBindings, saveBindings, type CreatePrefs } from "../shell/createPrefs.js";
import "./commands.css";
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
  const dialog = useRef<HTMLDivElement>(null);
  const [prefs, setPrefs] = useState(() => readBindings(commands));
  const [draft, setDraft] = useState<CreatePrefs>();
  const [failed, setFailed] = useState(false);
  const orderList = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; offset: number }>();
  const pointer = useRef<{ id: number; from: number; to: number; start: number; y: number; height: number; count: number; frame: number } | undefined>(undefined);
  const editing = !!draft;
  const [expanded, setExpanded] = useState(false);
  const compact = quickNotes && !expanded && !query.trim();
  const focusRow = (index: number) => {
    const row = orderList.current?.children[index]?.querySelector<HTMLElement>("[role=slider]")
      ?? orderList.current?.querySelector<HTMLElement>("[role=slider]");
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    if (editing) focusRow(0);
    else (quickNotes ? dialog : input).current?.focus();
    return () => {
      if (pointer.current) cancelAnimationFrame(pointer.current.frame);
      pointer.current = undefined;
    };
  }, [editing, quickNotes]);
  const byId = new Map(commands.map(c => [c.id, c]));
  const pinned = prefs.slots.flatMap(id => byId.get(id) ?? []);
  const rest = prefs.more.flatMap(id => byId.get(id) ?? []);
  const items = compact
    ? ["page", "new-task", "new-event", "capture"].flatMap(id => byId.get(id) ?? [])
    : query ? filterCommands(commands, query) : [...pinned, ...rest];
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

  // Capture on the list, not the moving row. React reorders the same keyed elements
  // underneath the pointer. Keep scrolling near either edge even when the finger rests.
  const track = () => {
    const p = pointer.current, list = orderList.current;
    if (!p || !list) return;
    cancelAnimationFrame(p.frame);
    const { top, bottom } = list.getBoundingClientRect();
    const edge = p.height * 0.7;
    const speed = Math.max(-1, Math.min(1, (p.y - Math.max(top + edge, Math.min(bottom - edge, p.y))) / edge));
    const before = list.scrollTop;
    if (speed) list.scrollTop += Math.sign(speed) * Math.ceil(Math.abs(speed) * p.height / 4);
    if (list.scrollTop !== before) p.frame = requestAnimationFrame(track);
    const distance = p.y + list.scrollTop - p.start;
    p.to = Math.max(0, Math.min(p.count - 1, p.from + Math.round(distance / p.height)));
    const offset = distance - (p.to - p.from) * p.height;
    setDrag({ from: p.from, to: p.to, offset: Math.max(-p.height / 2, Math.min(p.height / 2, offset)) });
  };
  const release = (commit: boolean) => {
    const p = pointer.current;
    if (!p) return;
    cancelAnimationFrame(p.frame);
    pointer.current = undefined;
    setDrag(undefined);
    if (commit && draft) {
      setDraft(moveAction(draft, p.from, p.to));
      requestAnimationFrame(() => focusRow(p.to));
    }
  };
  const preview = draft && drag ? moveAction(draft, drag.from, drag.to) : draft;
  const order = preview ? [...preview.slots, ...preview.more] : [];
  const toggle = (id: string) => {
    if (draft) setDraft({ ...draft, direct: draft.direct === id ? "" : id });
  };
  const cancel = () => pointer.current ? release(false) : draft ? setDraft(undefined) : onClose();
  return (
    <div className="qf-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="New" className="qf create-palette" data-testid="new-palette"
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          // A hardware keyboard can also be used after tapping +. Only run visible actions.
          if (quickNotes && !draft && !query && e.target === e.currentTarget && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
            const index = items.findIndex(c => c.id === prefs.slots[Number(e.key) - 1]);
            if (index >= 0) { e.preventDefault(); run(index); }
          }
          if (e.key === "Escape") { e.preventDefault(); cancel(); }
          if (e.key !== "Tab") return;
          const stops = e.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled), [role=slider]");
          const first = stops[0], last = stops[stops.length - 1];
          if (e.target === (e.shiftKey ? first : last)) {
            e.preventDefault();
            (e.shiftKey ? last : first)?.focus();
          }
        }}>
        {draft ? <>
          <div className="qf-field create-order-head">
            <strong>Reorder</strong>
            <BasedButton label="Reset" variant="ghost" onClick={() => setDraft(defaultBindings(commands))} />
            <BasedButton label="Done" variant="primary" onClick={() => {
              if (!saveBindings(draft)) { setFailed(true); return; }
              setPrefs(draft); setDraft(undefined); setQuery(""); setSelected(0);
            }} />
          </div>
          <div className="create-order-help t-meta" id={listID + "-help"}>
            <span>Drag or use ↑ ↓ to move</span>
            <span><Icon name="star" size={14} /> sets <BasedKeys keys="Mod+N" /></span>
          </div>
          {failed && <div role="alert">Could not save shortcuts on this device.</div>}
          <ul ref={orderList} aria-label="Create order" className="qf-list create-order" data-moving={drag ? "" : undefined}
            onPointerMove={e => {
              if (pointer.current?.id !== e.pointerId) return;
              pointer.current.y = e.clientY;
              track();
            }}
            onPointerUp={e => { if (e.pointerId === pointer.current?.id) release(true); }}
            onPointerCancel={e => { if (e.pointerId === pointer.current?.id) release(false); }}
            onLostPointerCapture={e => { if (e.pointerId === pointer.current?.id) release(false); }}>
            {order.map((id, i) => {
              const c = byId.get(id);
              const direct = !!c && draft.direct === id;
              const flying = drag?.to === i;
              const clear = () => {
                setDraft(bindDigit(draft, i, ""));
                requestAnimationFrame(() => focusRow(9));
              };
              return <li key={id || "empty-" + i} className="create-order-row" data-create-id={id} data-dragging={flying || undefined}
                style={flying ? { transform: `translateY(${drag.offset}px)` } : undefined}>
                {c ? <>
                  <div role="slider" tabIndex={0} aria-label={"Move " + c.title} aria-orientation="vertical"
                    aria-valuemin={1} aria-valuemax={order.length} aria-valuenow={i + 1} aria-describedby={listID + "-help"}
                    title="Move with ↑ ↓, assign 1–9, clear with Delete" className="create-grip"
                    onPointerDown={e => {
                      if (!e.isPrimary || e.button || pointer.current || !orderList.current) return;
                      // On touch screens leave the title free for normal list scrolling.
                      if (e.pointerType === "touch" && !(e.target as Element).closest(".create-grip-mark")) return;
                      const list = orderList.current;
                      const height = e.currentTarget.getBoundingClientRect().height;
                      list.setPointerCapture(e.pointerId);
                      pointer.current = { id: e.pointerId, from: i, to: i, start: e.clientY + list.scrollTop, y: e.clientY, height, count: order.length, frame: 0 };
                      setDrag({ from: i, to: i, offset: 0 });
                    }}
                    onKeyDown={e => {
                      if (pointer.current || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
                      const digit = /^[1-9]$/.test(e.key);
                      const to = digit ? Number(e.key) - 1 : e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 :
                        e.key === "Home" ? 0 : e.key === "End" ? order.length - 1 : undefined;
                      if (to !== undefined) {
                        e.preventDefault();
                        if (to < 0 || to >= order.length) return;
                        setDraft(digit ? bindDigit(draft, to, id) : moveAction(draft, i, to));
                        requestAnimationFrame(() => focusRow(to));
                      } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(id); }
                      else if (i < 9 && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); clear(); }
                    }}>
                    <span className="create-grip-mark" aria-hidden="true"><Icon name="more" size={16} /><Icon name="more" size={16} /></span>
                    <Icon name={c.icon} size={18} />
                    <span>{c.title}</span>
                  </div>
                  {direct && <BasedKeys keys="Mod+N" />}
                  <BasedIconButton label={"Use " + visibleKeys("Mod+N") + " for " + c.title} pressed={direct}
                    icon={<Icon name="star" size={16} filled={direct} />} onClick={() => toggle(id)} />
                </> : <span className="create-empty t-meta">Drop an action here</span>}
                <span className="create-digit">
                  {i < 9 && (c ? <BasedIconButton label={"Clear shortcut " + (i + 1)}
                    icon={<BasedKeys keys={String(i + 1)} />} onClick={clear} /> : <BasedKeys keys={String(i + 1)} />)}
                </span>
              </li>;
            })}
          </ul>
        </> : <>
          {compact && <PhoneQuickActions onPick={() => { ran.current = true; onClose(); }} />}
          <div className="qf-field">
            <Icon name="plus" size={18} />
            <input ref={input} role="combobox" aria-expanded="true" aria-controls={listID}
              aria-activedescendant={items[selected] ? `${listID}-${selected}` : undefined}
              aria-label="New" placeholder={quickNotes ? "Find an action…" : "Create something new…"} value={query}
              onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (!quickNotes && !query && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  const assigned = prefs.slots[Number(e.key) - 1];
                  if (assigned) { e.preventDefault(); run(items.findIndex(c => c.id === assigned)); }
                }
                else if (e.key === "ArrowDown") { e.preventDefault(); move(selected + 1); }
                else if (e.key === "ArrowUp") { e.preventDefault(); move(selected - 1); }
                else if (e.key === "Enter") { e.preventDefault(); run(selected); }
              }} />
            {quickNotes ? <BasedIconButton label="Close" icon={<Icon name="close" />} onClick={onClose} /> : <BasedButton label="Customize" variant="ghost" onClick={() => { setFailed(false); setDraft(prefs); }} />}
          </div>
          <ul id={listID} role="listbox" aria-label="Commands" className="qf-list">
            {items.map((c, i) => {
              const digit = query ? 0 : prefs.slots.indexOf(c.id) + 1;
              const heading = quickNotes || query ? "" : i === pinned.length ? "More actions" : i === 0 ? "Quick create" : "";
              return <li key={c.id} role="presentation">
                {heading && <div className="qf-head t-meta" aria-hidden="true">{heading}</div>}
                <div id={`${listID}-${i}`} role="option" aria-selected={i === selected} className="qf-item"
                  aria-label={c.title} aria-keyshortcuts={digit ? String(digit) : undefined}
                  aria-description={digit ? `Press ${digit} to create` : undefined}
                  onMouseMove={() => setSelected(i)} onClick={() => run(i)}>
                  <Icon name={c.icon} size={18} />
                  <span className="grow"><strong>{c.title}</strong></span>
                  {c.id === prefs.direct ? <BasedKeys keys="Mod+N" /> : c.hint && <BasedKeys keys={c.hint} />}
                  {!quickNotes && digit > 0 && <span className="qf-digit" aria-hidden="true"><BasedKeys keys={String(digit)} /></span>}
                </div>
              </li>;
            })}
            {!items.length && <li className="qf-none t-desc">Nothing to create by that name</li>}
          </ul>
          {compact && <BasedButton label="All actions" variant="ghost" icon={<Icon name="more" />}
            onClick={() => { setExpanded(true); setSelected(0); dialog.current?.focus(); }} />}
          {quickNotes && expanded && <BasedButton label="Customize" variant="ghost" onClick={() => { setFailed(false); setDraft(prefs); }} />}
        </>}
      </div>
    </div>
  );
}
