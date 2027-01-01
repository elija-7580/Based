// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schreibfeld mit Formatierung (Maßstab Apple Mail, „Format“): fett, kursiv, unterstrichen, durchgestrichen, Listen,
// Zitat, Link, Größe, Farbe und Bilder im Text. Ein `contenteditable` mit der Formatleiste darüber; die Tasten ⌘B, ⌘I, ⌘U bringt der Browser mit.
// Alles, was hineinkommt (Tippen, Einfügen), läuft durch `sanitizeRich`; der Entwurf bekommt das bereinigte HTML und
// die Textfassung. Bearbeitet wird nur der eigene Teil; das Zitat einer Antwort steht darunter und bleibt, wie es ist.
import { useCallback, useEffect, useRef, useState } from "react";
import { BasedButton, BasedField, BasedIconButton, BasedMenu } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { imageForText } from "./richImage.js";
import { RICH_COLORS, RICH_IMAGES_CHARS, RICH_SIZES, richToText, safeHref, sanitizeRich } from "./richText.js";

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
  /** Ein Bild wird umgerechnet: so lange geht der Entwurf nicht hinaus. Antwort: fertig. */
  onImage?: (() => () => void) | undefined;
}

const IMAGES_FULL = "The images in this message are too large together. Attach more as files instead.";
const NOT_IN_TEXT = "This image can’t be placed in the text. Attach it as a file instead.";
/** Eingebettete Bilder in diesem HTML: Zeichen zusammen und Anzahl. */
function imagesIn(html: string) {
  const all = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("img")].map((i) => i.getAttribute("src")?.trim() ?? "").filter((src) => src.startsWith("data:"));
  return { count: all.length, chars: all.reduce((n, src) => n + src.length, 0) };
}
/** Passt das Eingefügte ganz in die Mail? Sonst kommt nur sein Text an, und es steht dabei: nie ein Bild zeigen, das der Entwurf nicht hält (Astra E7-008). */
export function pasteRich(now: string, pasted: string): { html: string; problem?: string } {
  const html = sanitizeRich(pasted), fits = imagesIn(html), room = imagesIn(now).chars + fits.chars <= RICH_IMAGES_CHARS;
  const problem = !room ? IMAGES_FULL : fits.count < imagesIn(pasted).count ? NOT_IN_TEXT : undefined;
  return { html: room ? html : html.replace(/<img\b[^>]*>/gi, ""), ...(problem ? { problem } : {}) };
}

export function RichBody({ html, onChange, disabled = false, autoFocus = false, onImage }: RichBodyProps) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<string | undefined>(undefined);
  const range = useRef<Range | undefined>(undefined);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [link, setLink] = useState<string>();
  const [linkError, setLinkError] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const files = useRef<HTMLInputElement>(null);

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
    // Menüs und die Dateiauswahl nehmen dem Feld den Fokus: die letzte Stelle im Text gilt weiter.
    range.current = document.getSelection()!.getRangeAt(0).cloneRange();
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
  const applyAt = (command: string, value: string) => { if (disabled) return; restore(); run(command, value); settle(); emit(); };
  /** „Normal“ und „Default“ sind keine Angabe: im Feld steht dann wieder die Schrift der App, auch dunkel. */
  const settle = () => {
    for (const f of box.current?.querySelectorAll("font") ?? []) {
      if (f.getAttribute("size") === "3") f.removeAttribute("size");
      if (f.getAttribute("color")?.toLowerCase() === RICH_COLORS[0]!.value) f.removeAttribute("color");
    }
  };
  const addImages = async (list: readonly File[]) => {
    if (disabled || !list.length) return;
    setProblem(undefined);
    let issue: string | undefined;
    const ready = onImage?.();
    try {
      for (const file of list) {
        const image = await imageForText(file).catch(() => undefined);
        // Inzwischen geschlossen oder auf reinen Text gestellt: dann nichts in ein fremdes Feld schreiben.
        if (!box.current) return;
        if (!image) { issue = NOT_IN_TEXT; continue; }
        if (box.current.innerHTML.length + image.src.length > RICH_IMAGES_CHARS) { issue = IMAGES_FULL; continue; }
        const alt = file.name.replace(/[&<>"]/g, "");
        applyAt("insertHTML", `<img src="${image.src}" alt="${alt}" width="${image.width}">`);
      }
      setProblem(issue);
    } finally { ready?.(); }
  };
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
        <BasedMenu label="Text size" icon={<Icon name="textSize" size={16} />} variant="ghost" items={RICH_SIZES.map((z) => ({ label: z.label, disabled, onSelect: () => applyAt("fontSize", z.value) }))} />
        <BasedMenu label="Text colour" icon={<Icon name="palette" size={16} />} variant="ghost" items={RICH_COLORS.map((c) => ({ label: c.label, disabled, onSelect: () => applyAt("foreColor", c.value) }))} />
        <BasedIconButton label="Quote" tooltip="Quote" icon={<Icon name="quote" size={16} />} pressed={!!on.quote} disabled={disabled} onClick={quote} testID="mail-format-quote" />
        <BasedIconButton label="Link" tooltip="Link" icon={<Icon name="link" size={16} />} pressed={!!on.link || link !== undefined} disabled={disabled} onClick={() => (link === undefined ? openLink() : setLink(undefined))} testID="mail-format-link" />
        <BasedIconButton label="Image" tooltip="Image in the text" icon={<Icon name="image" size={16} />} disabled={disabled} onClick={() => files.current?.click()} testID="mail-format-image" />
        <input ref={files} hidden multiple type="file" accept="image/*" aria-label="Choose images for the text" disabled={disabled} onChange={(e) => { const picked = [...(e.target.files ?? [])]; e.target.value = ""; void addImages(picked); }} />
        <BasedIconButton label="Remove formatting" tooltip="Remove formatting" icon={<Icon name="clearFormat" size={16} />} disabled={disabled} onClick={() => apply("removeFormat")} testID="mail-format-clear" />
      </div>
      {link !== undefined ? (
        <div className="mail-rich-link" data-testid="mail-format-link-row" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setLink(undefined); restore(); } }}>
          <BasedField label="Link address" labelHidden value={link} onChange={(v) => { setLink(v); setLinkError(undefined); }} placeholder="https://… or name@example.com" autoComplete="off" autoFocus onEnter={saveLink} {...(linkError ? { error: linkError } : {})} />
          <BasedButton label={link.trim() ? "Apply" : "Remove link"} variant="secondary" onClick={saveLink} />
        </div>
      ) : null}
      {problem ? <p role="alert" className="mail-form-alert">{problem}</p> : null}
      <div ref={box} className="mail-rich-text" role="textbox" aria-multiline="true" aria-label="Message" data-placeholder="Write your message" contentEditable={!disabled} suppressContentEditableWarning
        onInput={() => { setProblem(undefined); emit(); }} onKeyUp={refresh} onMouseUp={refresh}
        onKeyDown={e => {
          // WebKit führt die Formatkürzel im eingebetteten Schreibfeld nicht zuverlässig selbst aus.
          if (e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey)) return;
          const mark = MARKS.find(m => m.key === "⌘" + e.key.toUpperCase());
          if (!mark) return;
          e.preventDefault();
          e.stopPropagation();
          apply(mark.command);
        }}
        onPaste={(e) => {
          e.preventDefault();
          const images = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (images.length && !e.clipboardData.getData("text/plain")) { void addImages(images); return; }
          const rich = e.clipboardData.getData("text/html"), plain = e.clipboardData.getData("text/plain");
          const paste = rich ? pasteRich(box.current?.innerHTML ?? "", rich) : undefined;
          if (paste?.html) run("insertHTML", paste.html); else if (!paste && plain) run("insertText", plain);
          emit();
          if (paste?.problem) setProblem(paste.problem);
        }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
        onDrop={(e) => {
          const images = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          if (images.length) { e.stopPropagation(); void addImages(images); }
        }} />
    </div>
  );
}
