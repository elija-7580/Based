// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Hat der Typ einen Editor (sonst: nur anzeigen bzw. Checkbox direkt umschalten)? */
export function isEditable(type: string): boolean {
  return ["title", "text", "number", "url", "email", "phone", "place", "select", "multiSelect", "status", "date", "person", "files", "relation"].includes(type);
}
