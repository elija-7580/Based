// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton } from "@based/ui/astryx";
import { useRef, useState, useSyncExternalStore } from "react";
import { aiSetting } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import { linkOf } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";
import { SourceAssignment, type AssignmentSource } from "./PageAssignment.js";

export function AssignSource({ client, source, variant = "ghost", keys }: { client: StoreClient; source: AssignmentSource; variant?: "ghost" | "secondary"; /** Taste am Knopf, wenn der Bildschirm sie drückt (shell/screenKeys.ts). */ keys?: string }) {
  const enabled = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [open, setOpen] = useState<string>();
  const trigger = useRef<HTMLSpanElement>(null);
  if (!enabled || !state.ready || state.status.state === "readonly" || isGuest()) return null;
  if (open !== source.id) return <span ref={trigger}>
    <BasedButton label="Assign to agent…" variant={variant} {...(keys ? { keys } : {})} onClick={() => setOpen(source.id)} />
  </span>;
  return <SourceAssignment key={source.id} client={client} snap={state.agents} source={source}
    placeholder="What should the agent do?"
    context={source.type === "task" ? "The agent receives this task and your instructions."
      : source.type === "mail" ? "Only your instructions are sent to the agent. The email stays in Mail."
      : "Your instructions create a task linked to this " + source.type + "."}
    close={() => {
      setOpen(undefined);
      requestAnimationFrame(() => trigger.current?.querySelector("button")?.focus({ preventScroll: true }));
    }}
    onOpen={(type, id) => {
      setOpen(undefined);
      pushOpenLinks([linkOf({ type, id })]);
    }} />;
}
