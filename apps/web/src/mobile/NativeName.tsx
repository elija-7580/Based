// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etwas umbenennen, das am Telefon kein Feld für seinen Namen hat (ein Gespräch, eine Datenbank): ein halbes Blatt
// der Hülle mit einem Feld.
import { useState } from "react";
import type { StoreClient } from "../worker/client.js";
import { useNativeForm } from "./nativeForm.js";

export interface NativeNameProps { /** Kennung des Blatts. */ id: string; heading: string; title: string; /** Steht im leeren Feld. */ placeholder?: string; /** `was`: der Name beim Öffnen. */ onSave: (name: string, was: string) => Promise<unknown>; onClose: () => void }

export function NativeName({ id, heading, title, placeholder, onSave, onClose }: NativeNameProps) {
  const [was] = useState(title);
  const [name, setName] = useState(title), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  useNativeForm({
    id, title: heading, half: true, save: { label: "Save", ...(name.trim() ? {} : { disabled: true as const }) }, ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [{ id: "name", items: [{ kind: "text", id: "name", label: "Name", value: name, ...(placeholder ? { placeholder } : {}), focus: true }] }],
  }, {
    close: onClose, set: (_, value) => setName(String(value).replace(/[\r\n]+/g, " ")),
    save: async () => {
      if (busy || !name.trim()) return;
      // Nichts geändert: Inzwischen kann woanders ein neuer Name stehen, und der gilt.
      if (name === was) return onClose();
      setBusy(true);
      try { await onSave(name.trim(), was); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
    },
  });
  return null;
}

/** Eine Datenbank umbenennen. Hat sie inzwischen jemand anders umbenannt, gilt dieser Name, und das Getippte bleibt stehen. */
export function NativeDatabaseName({ client, pageID, title, onClose }: { client: Pick<StoreClient, "command">; pageID: string; title: string; onClose: () => void }) {
  return <NativeName id="database-name" heading="Rename database" title={title === "Untitled" ? "" : title} placeholder="Untitled" onClose={onClose} onSave={async (name, expectedTitle) => {
    if (!await client.command<boolean>({ op: "rename", id: pageID, title: name, expectedTitle })) throw new Error("Name not saved. It was changed somewhere else or can’t be edited now. Copy your text, then open Rename again.");
  }} />;
}
