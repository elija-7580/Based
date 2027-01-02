// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etwas umbenennen, das am Telefon kein Feld für seinen Namen hat (ein Gespräch, eine Datenbank): ein halbes Blatt
// der Hülle mit einem Feld.
import { useRef, useState } from "react";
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

/** „Rename database“ für die offene Seite. `may`: Jetzt lässt sie sich umbenennen. Das offene Blatt hängt nicht daran: Wird die
 *  Seite inzwischen gesperrt oder der Speicher voll, bleibt das Getippte stehen, und „Save“ sagt, warum es nicht geht. */
export function useDatabaseName({ may, ...sheet }: Omit<DatabaseNameProps, "onClose">) {
  const [open, setOpen] = useState<string>();
  // Eine andere Seite: Es geht auch nicht wieder auf, wenn man zurückkommt.
  if (open !== undefined && open !== sheet.pageID) setOpen(undefined);
  return {
    rename: may ? () => setOpen(sheet.pageID) : undefined,
    sheet: open !== undefined && open === sheet.pageID ? <NativeDatabaseName key={open} {...sheet} may={may} onClose={() => setOpen(undefined)} /> : null,
  };
}

interface DatabaseNameProps { client: Pick<StoreClient, "command" | "pageInfo">; pageID: string; title: string; may: boolean; onClose: () => void }

const AGAIN = "Copy your text, then open Rename again.";

/** Eine Datenbank umbenennen. Hat sie inzwischen jemand anders umbenannt, gilt dieser Name, und das Getippte bleibt stehen. */
function NativeDatabaseName({ client, pageID, title, may, onClose }: DatabaseNameProps) {
  // Der Name, wie er nach der Antwort dasteht, nicht wie er beim „Save“ war.
  const latest = useRef(title);
  latest.current = title;
  return <NativeName id="database-name" heading="Rename database" title={title === "Untitled" ? "" : title} placeholder="Untitled" onClose={onClose} onSave={async (name, was) => {
    if (may && await client.command<boolean>({ op: "rename", id: pageID, title: name, expectedTitle: was })) return;
    // Der Host kann schon ablehnen, während seine Titelmeldung noch unterwegs ist.
    const before = was || "Untitled";
    const read = may && (latest.current || "Untitled") === before;
    const pages = read ? await client.pageInfo([pageID]).catch(() => undefined) : undefined;
    const now = (pages?.[pageID]?.title ?? latest.current) || "Untitled";
    if (now !== before) throw new Error(`Name not saved. It was changed to “${now}” in the meantime. ${AGAIN}`);
    if (read && !pages) throw new Error(`Name not saved. ${AGAIN}`);
    throw new Error(`Name not saved. This database can’t be edited now. ${AGAIN}`);
  }} />;
}
