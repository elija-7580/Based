// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/** Das kleine Fenster „Capture idea“: die App darunter ist versteckt und darf dort keinen Dialog öffnen. */
export function isIdeaWindow(search = typeof location === "undefined" ? "" : location.search): boolean {
  const params = new URLSearchParams(search);
  return params.get("window") === "page" && params.get("capture") === "idea" && !params.has("guest");
}
