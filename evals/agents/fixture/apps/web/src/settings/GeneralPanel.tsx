// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton, BasedField } from "@based/ui/astryx";
import "./general-panel.css";

export interface General { weekStart: "monday" | "sunday"; compact: boolean }
export const DEFAULTS: General = { weekStart: "monday", compact: false };

export function GeneralPanel({ value, onChange }: { value: General; onChange: (next: General) => void }) {
  return (
    <section className="general-panel">
      <BasedField label="Start week on">
        <BasedButton
          label={value.weekStart === "monday" ? "Monday" : "Sunday"}
          onClick={() => onChange({ ...value, weekStart: value.weekStart === "monday" ? "sunday" : "monday" })}
        />
      </BasedField>
      <BasedField label="Compact lists" description="Show more rows at once">
        <BasedButton label={value.compact ? "On" : "Off"} onClick={() => onChange({ ...value, compact: !value.compact })} />
      </BasedField>
    </section>
  );
}
