// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID } from "./records.js";
import type { AgentSnapshot, Assignee } from "./store.js";

const generic = new Set("the and for from with this that agent agents team squad assistant task tasks der die das und ein eine für mit von dem den auf aus zum des oder".split(" "));
function words(value: string) {
  return new Set((value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(w => w.length >= 3 && !generic.has(w)));
}

/** Preview and submit the same recipient. Use only the visible task and names/roles,
 * never source contents, prompts or mailbox data. delegateTask still checks grants
 * against the live tracker and rejects unavailable recipients atomically. */
export function routeAssignment(snap: Pick<AgentSnapshot, "agents" | "squads">, text: string): Assignee {
  const main = { agentID: MAIN_AGENT_ID };
  const task = words(text);
  if (!task.size) return main;
  let best = 0;
  let target: Assignee = main;
  const match = (to: Assignee, name: string, role?: string) => {
    const names = words(name);
    const matches = [...new Set([...names, ...words(role ?? "")])].filter(w => task.has(w));
    if (!matches.length) return;
    // A complete name breaks a tie between equally relevant roles.
    const score = matches.length * 2 + Number(names.size > 0 && [...names].every(w => task.has(w)));
    if (score > best) { best = score; target = to; }
    else if (score === best) target = main;
  };
  for (const a of snap.agents ?? []) {
    if (a.id !== MAIN_AGENT_ID) match({ agentID: a.id }, a.name, a.data.role);
  }
  for (const s of snap.squads ?? []) match({ squadID: s.id }, s.name);
  return target;
}
