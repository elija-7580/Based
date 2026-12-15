// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isGuest } from "./guest.js";

// Per tab. Never put a guest's prompts in the owner's session or sync unsent text.
export function composerDraft(scope: string | undefined) {
  const key = "based:unsent:" + scope;
  const enabled = !!scope && !isGuest();
  function read() {
    try { return enabled ? sessionStorage.getItem(key) ?? "" : ""; }
    catch { return ""; }
  }
  function write(text: string) {
    if (!enabled) return;
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch { /* The live field still works in private mode. */ }
  }
  function acknowledge(sent: string) {
    if (read() === sent) write("");
  }
  return { read, write, acknowledge };
}
