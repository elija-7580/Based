// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { capabilities } from "../shell/capabilities.js";
import { insertMention, startsMention } from "../shell/composeMention.js";
import type { StoreClient } from "../worker/client.js";
import { ObjectPicker } from "./ObjectPicker.js";

/** Arten, die „@“ in einem Textfeld anbietet (Kommentar, Mail, Textzelle). */
export const mentionTypes = [...capabilities].filter(([, cap]) => cap.mention).map(([type]) => type);

interface Selection {
  field: HTMLTextAreaElement;
  text: string;
  start: number;
  range: [number, number];
}

/** Der Dialog ist Geschwister des Formulars. So kann sein Mod+Enter weder senden noch kommentieren. */
export function useComposeMention(client: StoreClient | undefined, write: (value: string) => void, context?: "mail") {
  const [selection, setSelection] = useState<Selection>();
  const open = (field: HTMLTextAreaElement, typed = false) => {
    if (!client || field.disabled || field.readOnly) return;
    setSelection({ field, text: field.value, start: field.selectionStart, range: [field.selectionStart - Number(typed), field.selectionEnd] });
  };
  const onInput = (e: SyntheticEvent) => {
    const field = e.target;
    if (field instanceof HTMLTextAreaElement && startsMention(field.value, field.selectionStart, e.nativeEvent as InputEvent)) open(field, true);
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
    {...(context === "mail" ? { subtitle: "The recipient will see the title and Based link. This does not grant access." } : {})}
    onClose={() => close()}
    onPick={ref => {
      const { field, text, range } = selection;
      if (!field.isConnected || field.disabled || field.readOnly || field.value !== text) return close();
      const next = insertMention(text, range, ref);
      flushSync(() => write(next.text));
      close(next.cursor);
    }} />;
  return { open, onInput, dialog };
}
