// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CHECK, Glyph, SearchGlyph } from "./mediaIcons.js";

export interface QuickChoice {
  id: string;
  label: string;
  detail: string;
  icon?: ReactNode;
  group: string;
  keywords?: string;
  preview?: string;
  favorite?: boolean;
}

interface Props {
  label: string;
  value: string;
  title: string;
  /** What the button shows where space is tight (`--choice-short`); name and tooltip stay complete. */
  brief?: string | undefined;
  /** Ende von `title` oder `brief`, das nie gekürzt wird: wohin die Anfrage geht und dass sie Geld kostet. */
  note?: string | undefined;
  /** Zeichen der Wahl vor dem Namen am Knopf (Logo des Anbieters). */
  icon?: ReactNode;
  scope: string;
  options: QuickChoice[];
  onChange: (id: string) => void;
  onFavorite: (id: string) => void;
  footer?: ReactNode;
  /** Das Menü geht auf: Zeitpunkt, um eine Liste nachzuladen, die erst auf Wunsch geholt wird. */
  onOpen?: () => void;
  testID?: string;
  disabled?: boolean;
  shortcut?: string;
  placeholder?: string;
}

const star = "M12 3l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3L2.8 9.7l6.4-.9z";

/** Wird es eng, kürzt nur der Name. */
function Name({ text, note }: { text: string; note: string | undefined }) {
  return note && text.endsWith(note) ? <span className="based-quick-name"><span>{text.slice(0, -note.length)}</span><span>{note}</span></span> : text;
}

/** The persistent choice and the current keyboard target are independent. */
export function BasedQuickPicker({ label, title, brief, note, icon, scope, value, options, onChange, onFavorite, footer, onOpen, testID, disabled, shortcut, placeholder }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const opened = useRef(onOpen);
  opened.current = onOpen;
  useEffect(() => { if (open) opened.current?.(); }, [open]);
  const [hover, setHover] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const words = query.trim().toLowerCase().split(/\s+/);
  const matches = options.filter(o => {
    const text = [o.label, o.detail, o.keywords, o.group].join(" ").toLowerCase();
    return words.every(w => text.includes(w));
  });
  const current = matches.findIndex(o => o.id === cursor);
  const index = Math.max(0, current);
  const target = matches[index];
  const preview = (matches.find(item => item.id === hover) ?? target)?.preview;
  const close = (restore = true) => {
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  const show = (fromSelected = false) => {
    setHover(undefined);
    setQuery("");
    setCursor(fromSelected ? value : undefined);
    setOpen(true);
  };
  const choose = (item: QuickChoice) => {
    close();
    onChange(item.id);
  };
  const favorite = (item: QuickChoice) => {
    if (item.favorite === undefined) return;
    setCursor(item.id);
    onFavorite(item.id);
    field.current?.focus({ preventScroll: true });
  };

  // The top layer escapes both the chat scroll container and the agent dialog's clipping.
  useLayoutEffect(() => {
    const box = panel.current;
    const button = trigger.current;
    if (!open || !box || !button) return;
    box.showPopover();
    const viewport = window.visualViewport;
    const position = () => {
      const rect = button.getBoundingClientRect();
      const h = viewport?.height ?? innerHeight;
      const width = viewport?.width ?? innerWidth;
      const top = viewport?.offsetTop ?? 0;
      const above = rect.top - top > h / 2;
      const gap = parseFloat(getComputedStyle(box).paddingTop) * 2;
      const room = above ? rect.top - top : top + h - rect.bottom;
      box.style.maxHeight = Math.max(0, room - gap * 2) + "px";
      box.style.left = Math.max(gap, Math.min(rect.left, width - box.offsetWidth - gap)) + "px";
      box.style.top = (above ? rect.top - gap - box.offsetHeight : rect.bottom + gap) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(button);
    const outside = (e: Event) => {
      const node = e.target as Node;
      if (!box.contains(node) && !button.contains(node)) close(false);
    };
    const scroll = (e: Event) => { if (!box.contains(e.target as Node)) position(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    field.current?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      if (box.matches(":popover-open")) box.hidePopover();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) document.getElementById(id + "-" + index)?.scrollIntoView({ block: "nearest" });
  }, [open, index, target?.id, id]);

  return <span className="based-quick" data-testid={testID}>
    <button ref={trigger} type="button" className="based-quick-trigger" aria-label={label + ": " + title + (brief && !title.includes(brief) ? ", " + brief : "") + ", " + scope}
      title={[title, scope, shortcut].filter(Boolean).join(" · ")} disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => open ? close() : show()}
      onKeyDown={e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(true); }
      }}>
      {icon}{brief && brief !== title ? <span><span className="based-picker-full"><Name text={title} note={note} /></span><span className="based-picker-short"><Name text={brief} note={note} /></span></span> : <span><Name text={title} note={note} /></span>}<Glyph d="M7 10l5 5 5-5" size={16} />
    </button>
    {open && <div ref={panel} id={id} role="dialog" aria-label={label + " selection"} popover="manual" className="based-quick-panel"
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) { e.stopPropagation(); return; }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
        if (e.target !== field.current) return;
        setHover(undefined);
        if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); close(); }
        if (e.key === "Enter") {
          e.preventDefault(); e.stopPropagation();
          if (target) { if (e.altKey) favorite(target); else choose(target); }
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault(); e.stopPropagation();
          const count = matches.length;
          if (count) setCursor(matches[(index + (e.key === "ArrowDown" ? 1 : -1) + count) % count]?.id);
        }
      }}>
      <div className="based-quick-search"><SearchGlyph />
        <input type="text" ref={field} role="combobox" aria-expanded="true" aria-controls={id + "-list"} aria-autocomplete="list"
          aria-activedescendant={target ? id + "-" + index : undefined} aria-label={"Search " + label.toLowerCase()}
          placeholder={placeholder ?? "Search…"} autoComplete="off" value={query} onChange={e => { setQuery(e.target.value); setCursor(undefined); }} />
      </div>
      <div className="based-quick-scope">{scope}</div>
      <div className="based-quick-list" role="listbox" id={id + "-list"} aria-label={label}>
        {matches.map((item, i) => <div key={item.id}>
          {item.group && matches[i - 1]?.group !== item.group && <div className="based-quick-group">{item.group}</div>}
          <div className="based-quick-line" onMouseMove={() => setHover(item.id)} onMouseLeave={() => setHover(undefined)} data-default={!item.group || undefined} data-target={index === i || undefined}>
            <div role="option" id={id + "-" + i} aria-selected={value === item.id} aria-label={[item.label, item.detail, item.group].filter(Boolean).join(", ")} title={item.keywords ?? item.label}
              onMouseDown={e => e.preventDefault()} onClick={() => choose(item)}>
              {item.icon}<span className="based-quick-name">{item.label}</span><span className="based-quick-detail">{item.detail}</span>
              {value === item.id && <Glyph d={CHECK} size={16} />}
            </div>
            {item.favorite !== undefined && <button type="button" aria-label={(item.favorite ? "Unpin " : "Pin ") + item.label}
              title={(item.favorite ? "Remove from favorites" : "Add to favorites") + " (Alt+Enter)"} aria-pressed={item.favorite}
              onMouseDown={e => e.preventDefault()} onClick={() => favorite(item)}><Glyph d={star} size={16} /></button>}
          </div>
        </div>)}
      </div>
      {preview && <div role="status" className="based-quick-scope">{preview}</div>}
      {!target && <div role="status" className="based-quick-scope">{options.length ? "No matches" : "No models available"}</div>}
      {/* Wie bei den Zeilen bleibt der Fokus beim Drücken im Suchfeld: sonst kann er in WebKit (Mac-App) verloren gehen
          und das Menü schließt, bevor der Klick den Knopf erreicht. */}
      {footer && <div className="based-quick-footer" onMouseDown={e => e.preventDefault()} onClick={() => close(false)}>{footer}</div>}
    </div>}
  </span>;
}
