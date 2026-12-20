// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { Block } from "../model/records.js";
import type { WorkspaceStore } from "./store.js";
import { trashedRoot } from "./synced.js";

export const LIBRARY_COLORS = ["blue", "purple", "teal", "orange", "green", "pink", "red", "yellow", "cyan", "gray"] as const;
export interface LibraryType {
  name: string;
  color: (typeof LIBRARY_COLORS)[number];
}

export const LIBRARY_PRESETS = {
  task: { name: "Task", color: "blue" },
  person: { name: "Person", color: "purple" },
  company: { name: "Company", color: "teal" },
  lead: { name: "Lead", color: "orange" },
  deal: { name: "Deal", color: "green" },
} as const satisfies Record<string, LibraryType>;

export function parseLibraryType(value: unknown): LibraryType | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { name, color } = value as Partial<LibraryType>;
  const label = typeof name === "string" ? name.trim() : "";
  return label && label.length <= 40 && !/[\r\n]/.test(label) && color && LIBRARY_COLORS.includes(color) ? { name: label, color } : undefined;
}

/** Ein Typ gehört genau zur Quelle, nie zur eingebetteten Kopie oder separat zu jeder Zeile.
 * Nur der originale Tracker bzw. die CRM-Spalten bestimmen die Vorgaben, nie ein Titel. */
export function libraryTypeFor(store: WorkspaceStore | undefined, block: Block | undefined): LibraryType | undefined {
  if (!store || !block) return;
  const dbID = block.parent.startsWith("d:") ? block.parent.slice(2) : block.props?.databaseID;
  if (!dbID) return;
  const db = store.databases.get(dbID);
  if (!db) return;
  const owner = store.blocks.get(db.blockID);
  if (!owner || owner.props?.libraryType === false) return;
  const custom = parseLibraryType(owner.props?.libraryType);
  if (custom) return custom;
  if (owner.props?.tracker === "tasks") return LIBRARY_PRESETS.task;
  if (!owner.parent.startsWith("b:") || store.blocks.get(owner.parent.slice(2))?.type !== "crm") return;
  if (db.properties.some(p => p.id === "crmEmail")) return LIBRARY_PRESETS.person;
  if (db.properties.some(p => p.id === "crmDomain")) return LIBRARY_PRESETS.company;
  if (db.properties.some(p => p.id === "crmRecord")) {
    // Erst die echte Stufe unterscheidet Leads von den übrigen Deals.
    const stage = block.values?.crmStage as { select?: { _0?: string } } | undefined;
    const id = stage?.select?._0;
    const choice = id && db.properties.find(p => p.id === "crmStage")?.options?.find(o => o.id === id);
    return choice && choice.name.trim().toLowerCase() === "lead" ? LIBRARY_PRESETS.lead : LIBRARY_PRESETS.deal;
  }
}

/** false: ausblenden, undefined: Vorgabe. Kein Eingriff in Kontakte, Relationen oder Schema. */
export function setLibraryType(store: WorkspaceStore, databaseID: string, value: LibraryType | false | undefined) {
  const db = store.databases.get(databaseID);
  const owner = db && store.blocks.get(db.blockID);
  if (!db || !owner || owner.props?.databaseID !== db.id || trashedRoot(store, owner.id)) throw new Error("Database unavailable.");
  if (store.isReadOnly || db.locked || owner.props.format?.locked) throw new Error("Unlock the database before changing its type.");
  const next = value === undefined || value === false ? value : parseLibraryType(value);
  if (value !== undefined && next === undefined) throw new Error("Choose a color and a name of up to 40 characters.");
  store.transact("Change library type", tx => tx.update(owner.id, block => {
    const props: NonNullable<Block["props"]> = { ...block.props };
    if (next === undefined) delete props.libraryType;
    else props.libraryType = next;
    block.props = props;
  }));
}
