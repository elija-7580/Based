// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Feldgruppe (docs/design/elements.md, Abschnitt 4): eine Frage, auf die man mit einer Auswahl oder Ankreuzfeldern
// antwortet. Name, „Required“ und Fehler stehen und klingen wie bei `BasedField`, auch wenn in der Gruppe kein Textfeld ist.
import { useId, type ReactNode } from "react";
import { Field } from "@astryxdesign/core/Field";
import { fieldStatus } from "./variants.js";

export interface BasedFieldGroupProps {
  /** Die Frage; steht über den Antworten und ist der Name der Gruppe. */
  label: string;
  required?: boolean;
  disabled?: boolean;
  /** Fehlertext unter den Antworten; leer/undefined = kein Fehler. Er wird einmal angesagt, kein eigenes `role="alert"` dazu. */
  error?: string;
  /** `BasedPicker` oder mehrere `BasedCheck`. */
  children: ReactNode;
}

/** Eine Frage mit Auswahl statt Textfeld; nimmt die volle Breite seines Containers. */
export function BasedFieldGroup({ label, required = false, disabled = false, error, children }: BasedFieldGroupProps) {
  const id = useId();
  const status = fieldStatus(error);
  return (
    <Field
      role="group"
      aria-labelledby={`${id}-label`}
      label={label}
      inputID={id}
      labelID={`${id}-label`}
      isGroupLabel
      isRequired={required}
      isDisabled={disabled}
      width="100%"
      statusVariant="detached"
      {...(status ? { status: { ...status, messageID: `${id}-status` }, "aria-describedby": `${id}-status` } : {})}
    >
      {children}
    </Field>
  );
}
