// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { LibraryType } from "@based/core";
import { BasedToken } from "@based/ui/astryx";
import "./libraryTypeBadge.css";

/** Gemeinsame Farbmarke für Seitenleiste, Seite, Suche und Library. */
export function LibraryTypeBadge({ type, onClick }: { type?: LibraryType | undefined; onClick?: (() => void) | undefined }) {
  return type ? <BasedToken data={{ "data-library-color": type.color }} color={type.color} label={type.name} {...(onClick ? { onClick } : {})} /> : null;
}
