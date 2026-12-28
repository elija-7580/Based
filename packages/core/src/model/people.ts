// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Personen-Werte (Property „person“): `"me"` = Besitzer des Workspaces (docs/data-format.md), ein Name als Text,
// und seit 11.12.2026 Agenten und Squads als Zuständige: `agent:<Record-ID>` bzw. `squad:<Record-ID>`. Der Name
// dazu steht im Agenten-Record, nicht im Wert; wer anzeigt, meldet ein Verzeichnis an (die App aus dem Stand der
// Agenten). Ohne Verzeichnis oder nach dem Löschen steht „Agent“ bzw. „Squad“ da.
export const AGENT_PERSON = "agent:";
export const SQUAD_PERSON = "squad:";

export type PersonRef = { kind: "agent" | "squad"; id: string };

export const agentPerson = (agentID: string) => AGENT_PERSON + agentID;
export const squadPerson = (squadID: string) => SQUAD_PERSON + squadID;

/** Agent oder Squad hinter einem Personen-Wert; `undefined` bei Menschen. */
export function personRef(value: string): PersonRef | undefined {
  if (value.startsWith(AGENT_PERSON) && value.length > AGENT_PERSON.length) return { kind: "agent", id: value.slice(AGENT_PERSON.length) };
  if (value.startsWith(SQUAD_PERSON) && value.length > SQUAD_PERSON.length) return { kind: "squad", id: value.slice(SQUAD_PERSON.length) };
  return undefined;
}

let directory: ((value: string) => string | undefined) | undefined;

/** Namen für Agenten und Squads anmelden (ersetzt das vorige Verzeichnis; `undefined` meldet ab). */
export function setPersonDirectory(lookup: ((value: string) => string | undefined) | undefined) {
  directory = lookup;
}

/**
 * `createdBy` einer Zeile, die jemand über den öffentlichen Link eines Formulars geschickt hat: ein Gast ohne Konto
 * (Präfix `g-` wie jeder Gast, docs/data-format.md). Daran erkennen auch Agenten fremden Text (brain/foreignReads.ts).
 */
export const formGuest = "g-form";

/** Anzeigename eines Personen-Werts. */
export function personLabel(value: string): string {
  if (value === "me") return "Me";
  if (value === formGuest) return "Form response";
  const ref = personRef(value);
  if (!ref) return value;
  return directory?.(value) ?? (ref.kind === "agent" ? "Agent" : "Squad");
}
