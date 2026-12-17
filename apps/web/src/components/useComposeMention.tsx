// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState, type SyntheticEvent } from "react";
import { capabilities } from "../shell/capabilities.js";
import { insertMention, startsMention } from "../shell/composeMention.js";
import type { StoreClient } from "../worker/client.js";
import { ObjectPicker } from "./ObjectPicker.js";

const types = [...capabilities].filter(([, cap]) => cap.mention).map(([type]) => type);

interface Selection {
  field: HTMLTextAreaElement;
  text: string;
  range: [number, number];
}

/** Der Dialog ist Geschwister des Formulars. So kann sein Mod+Enter weder senden noch kommentieren. */
export function useComposeMention(client: StoreClient | undefined, write: (value: string) => void, context?: "comment" | "mail") {
  const [selection, setSelection] = useState<Selection>();
  const open = (field: HTMLTextAreaElement, typed = false) => {
    if (!client || field.disabled || field.readOnly) return;
    setSelection({ field, text: field.value, range: [field.selectionStart - Number(typed), field.selectionEnd] });
  };
  const onInput = (e: SyntheticEvent) => {
    const field = e.target;
    if (field instanceof HTMLTextAreaElement && startsMention(field.value, field.selectionStart, e.nativeEvent as InputEvent)) open(field, true);
  };
  const close = (cursor?: number) => {
    setSelection(undefined);
    if (!selection) return;
    const { field } = selection;
    const position = cursor ?? selection.range[1];
    requestAnimationFrame(() => {
      if (!field.isConnected || field.disabled) return;
      field.focus();
      field.setSelectionRange(position, position);
    });
  };
  const dialog = client && selection && <ObjectPicker client={client} title="Mention" action="Insert" types={types}
    {...(context === "mail" ? { subtitle: "The recipient will see the title and Based link. This does not grant access." } : {})}
    onClose={() => close()}
    onPick={ref => {
      const { field, text, range } = selection;
      if (!field.isConnected || field.disabled || field.readOnly || field.value !== text) return close();
      // taskComments erkennt @Name auch mitten im Linktext als Auftrag. Nur ausdrücklich getippte Namen ausführen.
      const title = context === "comment" ? ref.title.replaceAll("@", "&#64;") : ref.title;
      const next = insertMention(text, range, { ...ref, title });
      write(next.text);
      close(next.cursor);
    }} />;
  return { open, onInput, dialog };
}
