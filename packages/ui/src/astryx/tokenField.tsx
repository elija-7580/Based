// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Feld mit mehreren Einträgen und Vorschlägen beim Tippen (elements.md, „Feld mit Einträgen“): Empfänger einer Mail,
// später Teilnehmer und Tags. Jeder Eintrag ist ein Chip im Feld; der Fokus bleibt im Feld, ↑/↓ bewegen die Wahl im
// Menü darunter, Eingabe übernimmt, Rücktaste im leeren Feld nimmt den letzten Eintrag weg.
import { Tokenizer } from "@astryxdesign/core/Tokenizer";
import { TypeaheadItem } from "@astryxdesign/core/Typeahead";
import { useEffect, useMemo, useRef, type ClipboardEvent, type FocusEvent, type KeyboardEvent } from "react";
import { fieldStatus } from "./variants.js";

export interface BasedTokenItem {
  id: string;
  label: string;
  /** Zweite Zeile im Menü (bei einer Person die Adresse). */
  auxiliaryData?: { detail?: string | undefined } | undefined;
}

export interface BasedTokenFieldProps {
  label: string;
  value: readonly BasedTokenItem[];
  onChange: (items: BasedTokenItem[]) => void;
  /** Vorschläge zum getippten Text; schon gewählte Einträge lässt das Feld selbst weg. */
  search: (query: string) => Promise<BasedTokenItem[]> | BasedTokenItem[];
  /** Getippter Text, der noch kein Eintrag ist. */
  onQuery?: (query: string) => void;
  /** Macht aus getipptem oder eingefügtem Text Einträge (bei Komma, Semikolon, Einfügen und Verlassen). Leer: nichts Gültiges. */
  parse?: (text: string) => BasedTokenItem[];
  /** Getippter Text, der beim ersten Anzeigen schon im Feld steht. */
  defaultQuery?: string;
  placeholder?: string;
  error?: string | undefined;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function BasedTokenField({ label, value, onChange, search, onQuery, parse, defaultQuery, placeholder, error, disabled = false, autoFocus = false }: BasedTokenFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const live = useRef({ search, value, query: "" });
  live.current.search = search;
  live.current.value = value;
  const source = useMemo(() => ({ search: (q: string) => live.current.search(q), bootstrap: () => [] as BasedTokenItem[] }), []);
  const status = fieldStatus(error);
  const setQuery = (q: string) => { live.current.query = q; onQuery?.(q); };
  const write = (text: string) => {
    if (!input.current) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input.current, text);
    input.current.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // Nur beim ersten Anzeigen: danach gehört der Text dem, der tippt.
  useEffect(() => { if (defaultQuery) write(defaultQuery); }, []);
  /** Getipptes übernehmen, wenn es etwas Gültiges ist. */
  const commit = (text: string): boolean => {
    const items = parse?.(text) ?? [];
    if (!items.length) return false;
    const have = new Set(live.current.value.map((t) => t.id.toLowerCase()));
    onChange([...live.current.value, ...items.filter((t) => !have.has(t.id.toLowerCase()))]);
    // Das Feld hält den getippten Text selbst: leeren wie eine Eingabe, damit es und `onQuery` denselben Stand haben.
    write("");
    setQuery("");
    return true;
  };
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === "," || e.key === ";") && live.current.query.trim() && commit(live.current.query)) e.preventDefault();
  };
  const onPaste = (e: ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (text && !live.current.query && commit(text)) e.preventDefault();
  };
  const onBlur = (e: FocusEvent) => {
    const next = e.relatedTarget as HTMLElement | null;
    if (next?.closest("[role=listbox]")) return;
    if (live.current.query.trim()) commit(live.current.query);
  };
  return (
    <span className="based-token-field" onKeyDownCapture={onKey} onPasteCapture={onPaste} onBlurCapture={onBlur}>
      <Tokenizer<BasedTokenItem>
        label={label}
        searchSource={source}
        value={value as BasedTokenItem[]}
        onChange={(items) => onChange(items)}
        onChangeQuery={setQuery}
        renderItem={(item) => <TypeaheadItem item={item} {...(item.auxiliaryData?.detail ? { description: item.auxiliaryData.detail } : {})} />}
        ref={input}
        width="100%"
        presentation="popover"
        emptySearchText=""
        debounceMs={120}
        isDisabled={disabled}
        hasAutoFocus={autoFocus}
        statusVariant="detached"
        {...(placeholder ? { placeholder } : {})}
        {...(status ? { status } : {})}
      />
    </span>
  );
}
