// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wahl mit Vorschau (docs/design/elements.md, „Einstellungen“): Hell, Dunkel und System als kleine Fenster statt nur als
// Wort. Bleibt ein BasedSwitcher (Radiogruppe, Pfeiltasten); das Bild ist Schmuck und trägt keinen Namen.
import { BasedSwitcher } from "@based/ui/astryx";
import type { Appearance } from "../../appearance.js";

const THEMES: readonly { value: Appearance["theme"]; label: string }[] = [
  { value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" },
];

const Pane = ({ theme }: { theme: "light" | "dark" }) => (
  <span className="theme-pane" data-theme={theme}><span className="theme-pane-side" /><span className="theme-pane-lines"><i /><i /><i /></span></span>
);

export function ThemeChoice({ value, onChange }: { value: Appearance["theme"]; onChange: (theme: Appearance["theme"]) => void }) {
  return (
    <span className="settings-choice theme-choice">
      <BasedSwitcher label="Theme" value={value} onChange={(v) => onChange(v as Appearance["theme"])}
        items={THEMES.map((t) => ({ id: t.value, label: t.label, icon: (
          <span className="theme-thumb" aria-hidden="true">
            {t.value === "system" ? <><Pane theme="light" /><Pane theme="dark" /></> : <Pane theme={t.value} />}
          </span>) }))} />
    </span>
  );
}
