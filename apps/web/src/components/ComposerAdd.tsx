// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { BasedIconButton } from "@based/ui/astryx";
import { showMenu, type MenuEntry } from "@based/ui/native";
import { Icon } from "../icons.js";

/**
 * „+“ im schmalen Eingabefeld (elements.md, „Eingabefeld an Based“): Was in die Nachricht kommt, steht dort in einem
 * Menü, damit das Feld bei einer Zeile Knöpfe bleibt. Ob es statt der einzelnen Knöpfe zu sehen ist, entscheidet die
 * Breite des Felds (chat.css). `entries` wird erst beim Öffnen gefragt und kennt darum den Stand von jetzt.
 */
export function ComposerAdd({ entries, disabled }: { entries: (at: Element) => readonly MenuEntry[]; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <span className="composer-add">
    <BasedIconButton label="Add" icon={<Icon name="plus" size={18} />} disabled={disabled} menu={{ expanded: open }} onClick={(at) => {
      setOpen(true);
      showMenu(entries(at), at, { label: "Add", onClose: () => setOpen(false) });
    }} />
  </span>;
}
