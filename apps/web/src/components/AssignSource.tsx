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

/** Kann hier jemand etwas an einen Agenten geben? */
export function useMayAssign(client: StoreClient | undefined): boolean {
  const enabled = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const state = useSyncExternalStore(client?.subscribe ?? none, () => client?.getState());
  return enabled && !!state?.ready && state.status.state !== "readonly" && !isGuest();
}
const none = () => () => undefined;

/** Der Auftrag selbst: wer, und was zu tun ist. */
export function AssignForm({ client, source, close }: { client: StoreClient; source: AssignmentSource; close: () => void }) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  return <SourceAssignment key={source.id} client={client} snap={state.agents} source={source}
    placeholder="What should the agent do?"
    context={source.type === "task" ? "The agent receives this task and your instructions."
      : source.type === "mail" ? "The agent gets your instructions and can read this conversation."
      : "Your instructions create a task linked to this " + source.type + "."}
    close={close}
    onOpen={(type, id) => { close(); pushOpenLinks([linkOf({ type, id })]); }} />;
}

export function AssignSource({ client, source, variant = "ghost", keys }: { client: StoreClient; source: AssignmentSource; variant?: "ghost" | "secondary"; /** Taste am Knopf, wenn der Bildschirm sie drückt (shell/screenKeys.ts). */ keys?: string }) {
  const may = useMayAssign(client);
  const [open, setOpen] = useState<string>();
  const trigger = useRef<HTMLSpanElement>(null);
  // Ein kurzer Schreibschutz nimmt eine angefangene Eingabe nicht mit: das Formular bleibt stehen und wartet.
  const waits = open === source.id && !!client.getState().ready && aiSetting.get() && !isGuest();
  if (!may && !waits) return null;
  if (open !== source.id) return <span ref={trigger}>
    <BasedButton label="Assign to agent…" variant={variant} {...(keys ? { keys } : {})} onClick={() => setOpen(source.id)} />
  </span>;
  return <AssignForm client={client} source={source} close={() => {
    setOpen(undefined);
    requestAnimationFrame(() => trigger.current?.querySelector("button")?.focus({ preventScroll: true }));
  }} />;
}
