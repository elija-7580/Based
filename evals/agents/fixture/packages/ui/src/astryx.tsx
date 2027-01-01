// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ReactNode } from "react";

/** Knopf der Oberfläche in der Standardgröße. */
export function BasedButton(props: { label: string; variant?: "primary" | "secondary" | "ghost"; onClick: () => void }) {
  return <button className={`based-button ${props.variant ?? "secondary"}`} onClick={props.onClick}>{props.label}</button>;
}

/** Zeile mit Beschriftung links und Bedienelement rechts. */
export function BasedField(props: { label: string; description?: string; children: ReactNode }) {
  return <div className="based-field"><div>{props.label}{props.description && <p>{props.description}</p>}</div>{props.children}</div>;
}
