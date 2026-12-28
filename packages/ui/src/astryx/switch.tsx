// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Switch } from "@astryxdesign/core/Switch";

export interface BasedSwitchProps {
  /** Name für Screenreader; sichtbar steht er in der Zeile daneben. */
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}

/** An oder aus, gilt sofort. Immer am rechten Ende einer Zeile, die sagt, worum es geht. */
export function BasedSwitch({ label, on, disabled, onChange }: BasedSwitchProps) {
  return <Switch label={label} isLabelHidden value={on} isDisabled={disabled ?? false} onChange={onChange} />;
}
