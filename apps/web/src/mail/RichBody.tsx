// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schreibfeld mit Formatierung (Maßstab Apple Mail, „Format“): fett, kursiv, unterstrichen, durchgestrichen, Listen,
// Zitat, Link. Ein `contenteditable` mit der Formatleiste darüber; die Tasten ⌘B, ⌘I, ⌘U bringt der Browser mit.
// Alles, was hineinkommt (Tippen, Einfügen), läuft durch `sanitizeRich`; der Entwurf bekommt das bereinigte HTML und
// die Textfassung. Bearbeitet wird nur der eigene Teil; das Zitat einer Antwort steht darunter und bleibt, wie es ist.
import { useCallback, useEffect, useRef, useState } from "react";
import { BasedButton, BasedField, BasedIconButton } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { richToText, safeHref, sanitizeRich } from "./richText.js";

type Command = "bold" | "italic" | "underline" | "strikeThrough" | "insertUnorderedList" | "insertOrderedList";
const MARKS: { command: Command; label: string; icon: IconName; key?: string }[] = [
  { command: "bold", label: "Bold", icon: "bold", key: "⌘B" },
  { command: "italic", label: "Italic", icon: "italic", key: "⌘I" },
  { command: "underline", label: "Underline", icon: "underline", key: "⌘U" },
  { command: "strikeThrough", label: "Strikethrough", icon: "strike" },
  { command: "insertUnorderedList", label: "Bulleted list", icon: "listBullets" },
  { command: "insertOrderedList", label: "Numbered list", icon: "listNumbers" },
];

/** `document.execCommand` ist alt, aber in allen Browsern da und hält Rückgängig (⌘Z) zusammen. */
const run = (command: string, value?: string) => { try { return document.execCommand(command, false, value); } catch { return false; } };
const state = (command: string) => { try { return document.queryCommandState(command); } catch { return false; } };

export interface RichBodyProps {
  /** Bereinigtes HTML des eigenen Teils. */
  html: string;
  onChange: (next: { html: string; text: string }) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function RichBody({ html, onChange, disabled = false, autoFocus = false }: RichBodyProps) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<string | undefined>(undefined);
  const range = useRef<Range | undefined>(undefined);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [link, setLink] = useState<string>();
  const [linkError, setLinkError] = useState<string>();

  // Von außen gesetzt (Umschalten, behaltener Entwurf): ins Feld schreiben. Was wir selbst gemeldet haben, nicht – sonst spränge die Einfügemarke.
  useEffect(() => {
    const el = box.current;
    if (!el || shown.current === html) return;
    el.innerHTML = html;
    shown.current = html;
  }, [html]);
  useEffect(() => { run("defaultParagraphSeparator", "div"); run("styleWithCSS", "false"); if (autoFocus) box.current?.focus(); }, [autoFocus]);

  const inside = useCallback(() => { const sel = document.getSelection(), el = box.current; return !!sel && !!el && sel.rangeCount > 0 && el.contains(sel.anchorNode); }, []);
  const quoteAt = useCallback(() => { const n = document.getSelection()?.anchorNode; const el = n?.nodeType === 1 ? n as Element : n?.parentElement; return el?.closest("blockquote") && box.current?.contains(el) ? el.closest("blockquote") : null; }, []);
  const linkAt = useCallback(() => { const n = document.getSelection()?.anchorNode; const el = n?.nodeType === 1 ? n as Element : n?.parentElement; const a = el?.closest("a"); return a && box.current?.contains(a) ? a : null; }, []);
  const refresh = useCallback(() => {
    if (!inside()) return;
    const next: Record<string, boolean> = { quote: !!quoteAt(), link: !!linkAt() };
    for (const m of MARKS) next[m.command] = state(m.command);
    setOn((old) => (Object.keys(next).every((k) => !!old[k] === next[k]) ? old : next));
  }, [inside, quoteAt, linkAt]);
  useEffect(() => { document.addEventListener("selectionchange", refresh); return () => document.removeEventListener("selectionchange", refresh); }, [refresh]);

  const emit = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const clean = sanitizeRich(el.innerHTML);
    shown.current = clean;
    onChange({ html: clean, text: richToText(clean) });
    refresh();
  }, [onChange, refresh]);

  const apply = (command: string, value?: string) => {
    if (disabled) return;
    if (!inside()) box.current?.focus();
    run(command, value);
    emit();
  };
  const quote = () => apply(quoteAt() ? "outdent" : "formatBlock", quoteAt() ? undefined : "blockquote");

  // Link: die Adresse steht in einer Zeile unter der Leiste (kein Fenster); die Markierung merken wir uns, weil das Feld den Fokus nimmt.
  const openLink = () => {
    const sel = document.getSelection();
    range.current = sel && inside() ? sel.getRangeAt(0).cloneRange() : undefined;
    setLinkError(undefined);
    setLink(linkAt()?.getAttribute("href") ?? "");
  };
  const restore = () => { const sel = document.getSelection(); box.current?.focus(); if (sel && range.current) { sel.removeAllRanges(); sel.addRange(range.current); } };
  const saveLink = () => {
    const raw = (link ?? "").trim();
    if (!raw) { restore(); if (linkAt()) apply("unlink"); setLink(undefined); return; }
    const href = safeHref(raw) ?? safeHref(raw.includes("@") && !raw.includes("/") ? `mailto:${raw}` : `https://${raw}`);
    if (!href || /\s/.test(raw)) { setLinkError("Use a web address or an email address."); return; }
    restore();
    // Ohne markierten Text wird die Adresse selbst zum Linktext.
    if (document.getSelection()?.isCollapsed && !linkAt()) apply("insertHTML", `<a href="${href.replace(/"/g, "&quot;")}">${raw.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</a>`);
    else apply("createLink", href);
    setLink(undefined);
  };

  return (
    <div className="mail-rich" data-testid="mail-rich">
      <div className="mail-rich-bar" role="toolbar" aria-label="Format" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }}>
        {MARKS.map((m) => <BasedIconButton key={m.command} label={m.label} tooltip={m.key ? `${m.label} (${m.key})` : m.label} icon={<Icon name={m.icon} size={16} />} pressed={!!on[m.command]} disabled={disabled} onClick={() => apply(m.command)} testID={`mail-format-${m.command}`} />)}
        <BasedIconButton label="Quote" tooltip="Quote" icon={<Icon name="quote" size={16} />} pressed={!!on.quote} disabled={disabled} onClick={quote} testID="mail-format-quote" />
        <BasedIconButton label="Link" tooltip="Link" icon={<Icon name="link" size={16} />} pressed={!!on.link || link !== undefined} disabled={disabled} onClick={() => (link === undefined ? openLink() : setLink(undefined))} testID="mail-format-link" />
        <BasedIconButton label="Remove formatting" tooltip="Remove formatting" icon={<Icon name="clearFormat" size={16} />} disabled={disabled} onClick={() => apply("removeFormat")} testID="mail-format-clear" />
      </div>
      {link !== undefined ? (
        <div className="mail-rich-link" data-testid="mail-format-link-row">
          <BasedField label="Link address" labelHidden value={link} onChange={(v) => { setLink(v); setLinkError(undefined); }} placeholder="https://… or name@example.com" autoComplete="off" autoFocus onEnter={saveLink}
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setLink(undefined); restore(); } }} {...(linkError ? { error: linkError } : {})} />
          <BasedButton label={link.trim() ? "Apply" : "Remove link"} variant="secondary" onClick={saveLink} />
        </div>
      ) : null}
      <div ref={box} className="mail-rich-text" role="textbox" aria-multiline="true" aria-label="Message" data-placeholder="Write your message" contentEditable={!disabled} suppressContentEditableWarning
        onInput={emit} onKeyUp={refresh} onMouseUp={refresh}
        onPaste={(e) => {
          e.preventDefault();
          const rich = e.clipboardData.getData("text/html"), plain = e.clipboardData.getData("text/plain");
          if (rich) run("insertHTML", sanitizeRich(rich)); else if (plain) run("insertText", plain);
          emit();
        }} />
    </div>
  );
}
