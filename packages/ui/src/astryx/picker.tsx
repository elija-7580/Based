// Filter, Auswahl (docs/design/elements.md, Abschnitt 4): Pille `surface-raised`, Höhe `md`, Text „Type: All types“
// und Pfeil. Öffnet das eine Menü; der gewählte Eintrag trägt ein Häkchen. Ist ein Filter gesetzt (nicht der
// Standardwert), steht die Pille auf `selected`.
import type { ReactNode } from "react";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { systemUI } from "../native/systemUI.js";
import { SystemMenuButton } from "./systemMenu.js";
import { CHECK, Glyph } from "./mediaIcons.js";
import { pickerText, type BasedPickerOption } from "./variants.js";

export type { BasedPickerOption };

export interface BasedPickerProps {
  /** Was gewählt wird („Type“); steht vor dem Wert in der Pille. */
  label: string;
  options: readonly BasedPickerOption[];
  value: string;
  onChange: (id: string) => void;
  /** Wert, der „kein Filter“ bedeutet; weicht `value` davon ab, ist die Pille aktiv. */
  defaultValue?: string;
  /** Text der Pille, solange der Standardwert gilt („No project“ statt „Project: None“). */
  emptyLabel?: string;
  /** Nur der Wert in der Pille („Day“ statt „Calendar view: Day“), wo der Platz knapp ist. Der Name bleibt vollständig. */
  brief?: boolean;
  /** What the button shows where space is tight (`--choice-short`); name and tooltip stay complete. */
  short?: string | undefined;
  /** Sign on the button when the chosen option brings none of its own. */
  icon?: ReactNode;
  testID?: string;
  /** Nicht wählbar; der Wert bleibt lesbar. */
  disabled?: boolean;
}

export function BasedPicker({ label, options, value, onChange, defaultValue, emptyLabel, brief, short, icon, testID, disabled = false }: BasedPickerProps) {
  const active = defaultValue !== undefined && value !== defaultValue;
  const text = emptyLabel && value === defaultValue ? emptyLabel : pickerText(label, options, value);
  const chosen = options.find((o) => o.id === value), current = brief ? chosen : undefined, sign = chosen?.icon ?? icon;
  const tight = current?.short ?? short;
  // The name holds what stands on the button, also in its short form: whoever says "click Ask first" means this button.
  const name = tight && !text.includes(tight) ? `${text}, ${tight}` : text;
  const shown = tight ? <><span className="based-picker-full">{current?.label ?? text}</span><span className="based-picker-short">{tight}</span></> : current?.label;
  return (
    <span className="based-picker" data-active={active ? "" : undefined} data-testid={testID} title={brief || short || icon ? text : undefined}>
      {systemUI() ? <SystemMenuButton label={name} variant="secondary" disabled={disabled}
        entries={() => options.map((o) => ({ label: o.label, checked: o.checked ?? o.id === value, run: () => onChange(o.id), ...(o.description ? { hint: o.description } : {}), ...(o.disabled ? { disabled: true } : {}) }))}>{shown}</SystemMenuButton>
      : <DropdownMenu
        button={{ label: name, variant: "secondary", isDisabled: disabled, ...(sign ? { icon: sign } : {}), ...(shown ? { children: shown } : {}) }}
        items={options.map((o) => ({
          label: o.label,
          ...(o.icon ? { icon: o.icon } : {}),
          ...(o.description ? { description: o.description } : {}),
          ...(o.disabled ? { isDisabled: true } : {}),
          onClick: () => onChange(o.id),
          ...(o.checked ?? o.id === value ? { endContent: <Glyph d={CHECK} size={16} /> } : {}),
        }))}
      />}
    </span>
  );
}
