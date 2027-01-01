// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Locator } from "@playwright/test";

// WebKit meldet am Kind „auto“, auch wenn „none“ oder „text“ vom Vorfahren gilt.
export function userSelect(locator: Locator) {
  return locator.evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const style = getComputedStyle(e), value = style.userSelect || style.webkitUserSelect;
      if (value !== "auto") return value;
    }
    return "auto";
  });
}
