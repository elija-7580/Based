// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etwas umbenennen, das am Telefon kein Feld für seinen Namen hat (ein Gespräch, eine Datenbank): ein halbes Blatt
// der Hülle mit einem Feld.
import { useState } from "react";
import { useNativeForm } from "./nativeForm.js";

export interface NativeNameProps { /** Kennung des Blatts. */ id: string; heading: string; title: string; onSave: (name: string) => Promise<unknown>; onClose: () => void }

export function NativeName({ id, heading, title, onSave, onClose }: NativeNameProps) {
  const [name, setName] = useState(title), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  useNativeForm({
    id, title: heading, half: true, save: { label: "Save", ...(name.trim() ? {} : { disabled: true as const }) }, ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [{ id: "name", items: [{ kind: "text", id: "name", label: "Name", value: name, focus: true }] }],
  }, {
    close: onClose, set: (_, value) => setName(String(value)),
    save: async () => {
      if (busy || !name.trim()) return;
      setBusy(true);
      try { await onSave(name.trim()); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
    },
  });
  return null;
}
