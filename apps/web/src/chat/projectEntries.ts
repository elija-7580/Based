// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "@based/brain";
import { showMenu, type MenuEntry } from "@based/ui/native";

/** Die Wahl aus `ChatScope` im Menü „+“ des schmalen Felds: „Project…“ öffnet die Liste an derselben Stelle. */
export function projectEntries(snap: AgentSnapshot | undefined, onChoose: (id: string) => void, at: Element): MenuEntry[] {
  const projects = snap?.projects.filter((p) => p.data.status === "active") ?? [];
  return projects.length ? [{ label: "Project…", icon: "folder", run: () => {
    showMenu([{ heading: "Project chats" }, ...projects.map((p) => ({ label: p.name, run: () => onChoose(p.id) }))], at, { label: "Project" });
  } }] : [];
}
