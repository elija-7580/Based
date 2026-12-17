// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { commandVisible, type Channel } from "./beta.js";
import { KEYMAP } from "./keymap.js";
import { AI_NAV, type NavID } from "./sidebarNav.js";

/** A hidden rail shortcut remains searchable. A disabled feature stays out of the jump list. */
export function jumpAvailable(id: string, ai: boolean, channel?: Channel) {
  return (ai || !AI_NAV.has(id as NavID)) && commandVisible(id, channel);
}

export function workspaceKeys(ai: boolean, channel?: Channel) {
  return KEYMAP.filter(e => e.id.startsWith("go.")
    ? jumpAvailable(e.id.slice(3), ai, channel)
    : ai || !e.ai);
}
