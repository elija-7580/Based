// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrzeiliges Feld und Ankreuzfeld (docs/design/elements.md, Abschnitt 4; dazugekommen am 11.12.2026 für den Bereich
// „Team“: Anweisungen eines Agenten, Mitglieder eines Squads). Aussehen wie das einzeilige Feld: Fläche, kein Rahmen.
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { TextArea } from "@astryxdesign/core/TextArea";
import { fieldStatus } from "./variants.js";

export interface BasedTextAreaProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Sichtbare Zeilen (Standard 4). */
  rows?: number;
  hint?: string;
  placeholder?: string;
  /** Fehlertext; leer/undefined = kein Fehler. */
  error?: string;
  disabled?: boolean;
  required?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLTextAreaElement>;
  labelHidden?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
  onKeyUp?: React.KeyboardEventHandler<HTMLTextAreaElement>;
  onClick?: React.MouseEventHandler<HTMLTextAreaElement>;
}

/** Mehrzeiliges Formularfeld mit sichtbarem Label; nimmt die volle Breite seines Containers. */
export function BasedTextArea({ inputRef,labelHidden,onKeyDown,onKeyUp,onClick,label, value, onChange, rows = 4, hint, placeholder, error, disabled = false, required = false, maxLength, autoFocus }: BasedTextAreaProps) {
  const status = fieldStatus(error);
  return (
    <TextArea
      {...(inputRef && {ref:inputRef})} isLabelHidden={labelHidden??false}
      {...(onKeyDown && {onKeyDown})} {...(onKeyUp && {onKeyUp})} {...(onClick && {onClick})}
      label={label}
      value={value}
      onChange={(v) => onChange(v)}
      rows={rows}
      width="100%"
      isDisabled={disabled}
      isRequired={required}
      statusVariant="detached"
      {...(hint ? { description: hint } : {})}
      {...(placeholder ? { placeholder } : {})}
      {...(status ? { status } : {})}
      {...(maxLength ? { maxLength } : {})}
      {...(autoFocus ? { hasAutoFocus: true } : {})}
    />
  );
}

export interface BasedCheckProps {
  label: string;
  /** Zweite Zeile unter dem Label. */
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Nur das Kästchen (Auswahl einer Zeile); das Label bleibt der Name für Vorlesehilfen. */
  labelHidden?: boolean;
}

/** Ankreuzfeld mit Label: eine von mehreren unabhängigen Angaben (Mitglied ja/nein). Für „an/aus“ einer Einstellung: Schalter. */
export function BasedCheck({ label, description, checked, onChange, disabled = false, labelHidden = false }: BasedCheckProps) {
  return <CheckboxInput label={label} isLabelHidden={labelHidden} size={labelHidden ? "sm" : "md"} value={checked} onChange={(v) => onChange(v)} isDisabled={disabled} {...(description ? { description } : {})} />;
}
