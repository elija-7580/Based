// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { composing } from "../shell/composing.js";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { BasedKeys } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { capabilities } from "../shell/capabilities.js";
import { insertMention, startsMention } from "../shell/composeMention.js";
import { objectNoun } from "../shell/objectDirectory.js";
import type { StoreClient } from "../worker/client.js";
import { LoadProblem } from "./LoadProblem.js";
import { OBJECT_ICON, ObjectPicker, useObjectHits, type PickedObject } from "./ObjectPicker.js";

/** Arten, die „@“ in einem Textfeld anbietet (Kommentar, Mail, Textzelle). */
export const mentionTypes = [...capabilities].filter(([, cap]) => cap.mention).map(([type]) => type);

/** Was eine Erwähnung in einer Mail bedeutet: Empfänger sehen Titel und Link, mehr nicht. */
export const MAIL_MENTION_NOTE = "The recipient will see the title and Based link. This does not grant access.";

interface Selection {
  field: HTMLTextAreaElement;
  text: string;
  start: number;
  range: [number, number];
}

/** Nur ein einfacher Klick wählt: Rechtsklick (am Mac auch Ctrl-Klick) führt nichts aus. */
export const primary = (e: { button: number; ctrlKey: boolean }): boolean => e.button === 0 && !e.ctrlKey;

/** Wo das @ steht, solange die Liste am Feld offen ist. Der Suchtext ist, was danach bis zur Schreibmarke steht. */
interface Inline { field: HTMLTextAreaElement; at: number; query: string; /** Was der Knopf „@“ selbst geschrieben hat („@“ oder „ @“). */ wrote?: string; /** Anfang der markierten Stelle, die erst die Wahl ersetzt. */ from?: number }

/**
 * Die Liste direkt am Feld (elements.md J7, 24.12.2026): der Fokus bleibt im Textfeld, Tippen filtert, ↑/↓ wählt,
 * ↩ oder Tab fügt ein, Esc schließt und lässt den getippten Text stehen.
 */
function MentionList({ client, state, active, setActive, hitsRef, busyRef, retryRef, onPick }: {
  client: StoreClient; state: Inline; active: number; setActive: (n: number) => void;
  hitsRef: { current: readonly PickedObject[] }; busyRef: { current: boolean }; retryRef: { current: (() => void) | undefined }; onPick: (o: PickedObject) => void;
}) {
  const found = useObjectHits(client, state.query, mentionTypes, [], 8);
  const id = useId();
  // Während die nächste Suche läuft, bleiben die letzten Treffer stehen: die Liste flackert nicht, und ein schnelles
  // Enter trifft, was man sieht.
  const last = useRef<readonly PickedObject[]>([]);
  if (!found.loading) last.current = found.hits;
  const hits = last.current, loading = found.loading;
  hitsRef.current = hits;
  busyRef.current = loading;
  retryRef.current = found.failed ? found.retry : undefined;
  useEffect(() => setActive(0), [hits]);
  useEffect(() => {
    state.field.setAttribute("aria-controls", id);
    return () => state.field.removeAttribute("aria-controls");
  }, [state.field, id]);
  return (
    <div className="mention-list" role="listbox" id={id} aria-label="Mention" data-testid="mention-list">
      {hits.map((h, i) => (
        <div key={`${h.type}:${h.id}`} role="option" aria-selected={i === active} className="mention-row" data-active={i === active ? "" : undefined} data-object={`${h.type}:${h.id}`}
          onMouseDown={(e) => { e.preventDefault(); if (primary(e)) onPick(h); }}>
          <span className="mention-icon" aria-hidden="true"><Icon name={OBJECT_ICON[h.type] ?? "link"} size={16} /></span>
          <span className="mention-title">{h.title}</span>
          <span className="t-meta mention-kind">{h.type === "run" ? "Agent run" : objectNoun(h.type)}</span>
        </div>
      ))}
      {found.failed && !loading ? <div className="mention-empty" onMouseDown={(e) => e.preventDefault()}><LoadProblem what={hits.length ? "some results" : "results"} retry={found.retry} /></div>
        : hits.length === 0 ? <p className="mention-empty t-desc" role="status">{loading ? "Searching…" : state.query.trim() ? "Nothing found." : "Type to find a page, task, person or project."}</p> : null}
      <div className="mention-foot t-meta"><BasedKeys keys="ArrowUp / ArrowDown" /> move {hits.length ? <><BasedKeys keys="Enter" /> insert </> : null}<BasedKeys keys="Escape" /> close</div>
    </div>
  );
}

/**
 * „@“ in einem einfachen Textfeld. Ohne `inline` öffnet es den Dialog (Geschwister des Formulars, damit sein
 * Mod+Enter weder sendet noch kommentiert); mit `inline` die kleine Liste am Feld, auch am Handy.
 * Zeigt das Feld Erwähnungen als „@Titel“, gibt `write` die Stelle der Schreibmarke im gezeigten Text zurück.
 */
export function useComposeMention(client: StoreClient | undefined, write: (value: string) => number | void, context?: "mail" | "inline") {
  const [selection, setSelection] = useState<Selection>();
  const [inline, setInline] = useState<Inline>();
  const [active, setActive] = useState(0);
  const hits = useRef<readonly PickedObject[]>([]);
  const busy = useRef(false);
  const retry = useRef<(() => void) | undefined>(undefined);
  const useList = context === "inline";
  const open = (field: HTMLTextAreaElement, typed = false) => {
    if (!client || field.disabled || field.readOnly) return;
    if (useList) {
      let at = field.selectionStart - Number(typed);
      let wrote: string | undefined, from: number | undefined;
      if (!typed) {
        // Der Knopf „@“ schreibt das Zeichen selbst, mit Abstand zum Wort davor. Markiertes bleibt davor stehen, bis
        // etwas gewählt ist: Abbrechen nahm es sonst mit (Astra, 28.12.2026).
        if (field.selectionStart !== field.selectionEnd) from = field.selectionStart;
        const before = field.value.slice(0, field.selectionEnd);
        const lead = before && !/\s$/.test(before) ? " " : "";
        at = before.length + lead.length;
        wrote = lead + "@";
        flushSync(() => write(before + lead + "@" + field.value.slice(field.selectionEnd)));
        field.focus();
        field.setSelectionRange(at + 1, at + 1);
      }
      setInline({ field, at, query: "", ...(wrote ? { wrote } : {}), ...(from === undefined ? {} : { from }) });
      return;
    }
    setSelection({ field, text: field.value, start: field.selectionStart, range: [field.selectionStart - Number(typed), field.selectionEnd] });
  };
  const onInput = (e: SyntheticEvent) => {
    const field = e.target;
    if (!(field instanceof HTMLTextAreaElement)) return;
    if (inline) {
      const cursor = field.selectionStart;
      const query = field.value.slice(inline.at + 1, cursor);
      if (field.value[inline.at] !== "@" || cursor <= inline.at || query.includes("\n") || (/\s$/.test(query) && hits.current.length === 0 && !busy.current)) setInline(undefined);
      else setInline({ ...inline, query });
      return;
    }
    if (startsMention(field.value, field.selectionStart, e.nativeEvent as InputEvent)) open(field, true);
  };
  /** Schließt die Liste ohne Wahl. Das „@“, das der Knopf geschrieben hat, geht mit; ein selbst getipptes bleibt stehen (J7). */
  const dismiss = (focus = false) => {
    if (!inline) return;
    const { field, at, query, wrote, from: marked } = inline;
    setInline(undefined);
    const from = at + 1 - (wrote?.length ?? 0);
    if (!wrote || query || !field.isConnected || field.value.slice(from, at + 1) !== wrote) return;
    const text = field.value.slice(0, from) + field.value.slice(at + 1);
    if (!focus) { write(text); return; }
    flushSync(() => write(text));
    field.setSelectionRange(marked ?? from, from);
  };
  const pick = (ref: PickedObject) => {
    if (!inline) return;
    const { field, at, from = at } = inline;
    setInline(undefined);
    if (!field.isConnected || field.disabled || field.readOnly || field.value[at] !== "@") return;
    const next = insertMention(field.value, [from, Math.max(at + 1, field.selectionStart)], ref);
    const cursor = flushSync(() => write(next.text)) ?? next.cursor;
    field.focus();
    field.setSelectionRange(cursor, cursor);
  };
  /** true = die Taste gehört der Liste; das Feld sendet dann nicht. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!inline || composing(e)) return false;
    const stop = () => { e.preventDefault(); e.stopPropagation(); return true; };
    const n = hits.current.length;
    if (e.key === "Escape") { dismiss(true); return stop(); }
    if (e.key === "ArrowDown" && n) { setActive((active + 1) % n); return stop(); }
    if (e.key === "ArrowUp" && n) { setActive((active + n - 1) % n); return stop(); }
    if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey)) {
      const hit = hits.current[active];
      // Noch am Suchen: die Taste verfällt, statt eine halbe Erwähnung abzuschicken.
      if (!hit && busy.current) return stop();
      // Suche gescheitert: Enter sucht noch einmal, statt die halbe Erwähnung abzuschicken.
      if (!hit && retry.current) { retry.current(); return stop(); }
      if (!hit) { setInline(undefined); return e.key === "Enter" ? false : stop(); }
      pick(hit);
      return stop();
    }
    return false;
  };
  // Fokus und Schreibmarke kommen sofort zurück, nicht erst im nächsten Bild: wer gleich weitertippt (oder wieder „@“),
  // schrieb sonst in WebKit an die alte Stelle, und der verspätete Fokus nahm der nächsten Auswahl das Suchfeld weg.
  const close = (cursor?: number) => {
    flushSync(() => setSelection(undefined));
    if (!selection) return;
    const { field } = selection;
    if (!field.isConnected || field.disabled) return;
    field.focus();
    field.setSelectionRange(cursor ?? selection.start, cursor ?? selection.range[1]);
  };
  const dialog = client && selection && <ObjectPicker client={client} title="Mention" action="Insert" types={mentionTypes}
    {...(context === "mail" ? { subtitle: MAIL_MENTION_NOTE } : {})}
    onClose={() => close()}
    onPick={ref => {
      const { field, text, range } = selection;
      if (!field.isConnected || field.disabled || field.readOnly || field.value !== text) return close();
      const next = insertMention(text, range, ref);
      flushSync(() => write(next.text));
      close(next.cursor);
    }} />;
  const list = client && inline ? <MentionList client={client} state={inline} active={active} setActive={setActive} hitsRef={hits} busyRef={busy} retryRef={retry} onPick={pick} /> : null;
  return { open, onInput, onKeyDown, dialog, list, dismiss: () => dismiss() };
}
