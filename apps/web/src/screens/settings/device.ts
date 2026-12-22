// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isMobileShell, isTauri } from "../../desktop.js";

export function deviceIcon(host: object = globalThis) {
  if (isTauri(host)) return "computer";
  if (!isMobileShell(host)) return "browser";
  const ua = (host as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? "";
  return /iPad|Macintosh|Android(?!.*Mobile)/i.test(ua) ? "tablet" : "handset";
}
