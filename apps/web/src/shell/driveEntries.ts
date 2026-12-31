// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { driveIndex, driveParent, drivePath, driveTrashed, type DriveItem, type DriveSnapshot } from "@based/core";
import type { ObjectEntry } from "./objectDirectory.js";

/** Wie in Drive selbst zählt der Papierkorb des übergeordneten Ordners. Der Pfad unterscheidet gleiche Namen. */
export function driveEntries(snapshot: DriveSnapshot) {
  const ix = driveIndex(snapshot);
  const places = new Map<string, string | undefined>();
  const list = (items: readonly DriveItem[]) => {
    const entries: ObjectEntry[] = [];
    for (const item of items) {
      if (item.trashedAt !== undefined) continue;
      const parent = driveParent(ix.byID, item);
      if (parent && !places.has(parent)) {
        places.set(parent, driveTrashed(ix, item) ? undefined : drivePath(ix, parent).map(f => f.name).join(" / "));
      }
      const detail = parent ? places.get(parent) : undefined;
      if (!parent || detail !== undefined) entries.push({ id: item.id, title: item.name, detail });
    }
    return entries;
  };
  return { files: list(snapshot.files), folders: list(snapshot.folders) };
}
