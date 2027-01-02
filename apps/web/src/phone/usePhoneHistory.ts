// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { History, Route } from "../shell/router.js";
import { useScrollPlaces } from "../shell/scrollPlaces.js";

// Ein Abbild, das gerade wegfährt (pageSlide.ts), ist kein Ort zum Rollen.
const elements = (selector: string) => [...document.querySelectorAll<HTMLElement>(".shell[data-phone] .main " + selector)].filter((el) => !el.closest("[data-slide]"));

export function usePhoneHistory(history: History, route: Route) {
  useScrollPlaces(history.subscribe, route, elements);
}
