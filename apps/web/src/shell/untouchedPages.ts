// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „New page“ und gleich wieder weg: die leere „Untitled“ blieb für immer in der Library, in Recent und auf Home stehen
// (Durchsicht 25.12.2026). Wer sie verlässt, ohne etwas zu tun, räumt sie damit in den Papierkorb; wer zurückgeht
// (Zurück, Verlauf), bekommt sie wieder. Ob wirklich niemand etwas getan hat, prüft der Worker im selben Schritt
// (worker/untouchedPage.ts). Gemerkt nur für diesen Tab: Seiten von gestern oder einem anderen Gerät fasst das nie an.
import { workspaceKey } from "./localWorkspace.js";
import type { StoreClient } from "../worker/client.js";
import type { Route } from "./router.js";

const KEY = workspaceKey("based:new-pages");
/** So lange darf ein Titel noch gespeichert werden, der beim Verlassen gerade getippt war. */
export const LEAVE_MS = 1500;

/** `new`: angelegt und noch unberührt; `cleared`: beim Verlassen weggeräumt. */
type Kept = Record<string, "new" | "cleared">;
const read = (): Kept => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? v as Kept : {};
  } catch { return {}; }
};
const write = (k: Kept) => { try { sessionStorage.setItem(KEY, JSON.stringify(k)); } catch { /* privates Fenster */ } };
const mark = (id: string, state?: Kept[string]) => {
  const { [id]: _, ...rest } = read();
  write(state ? { ...rest, [id]: state } : rest);
};

export const noteNewPage = (id: string): void => mark(id, "new");

interface Tabs { subscribe(fn: () => void): () => void; readonly tabs: readonly { route: Route }[] }

/** Solange die App offen ist: verlassene, unberührte Anlagen wegräumen und beim Zurückkommen wiederholen. */
export function watchNewPages(client: Pick<StoreClient, "command" | "settled">, history: Tabs): () => void {
  const open = () => new Set(history.tabs.flatMap((t) => (t.route.name === "page" ? [t.route.id] : [])));
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  let busy = Promise.resolve();
  /** Der Reihe nach: ein schnelles Zurück holt erst zurück, wenn das Wegräumen fertig ist. */
  const inLine = (job: () => Promise<void>) => { busy = busy.then(job).catch(() => undefined); };
  const leave = async (id: string) => {
    await client.settled();
    if (open().has(id) || read()[id] !== "new") return;
    mark(id, await client.command<boolean>({ op: "trashUntouched", id }) === true ? "cleared" : undefined);
    look();
  };
  const back = async (id: string) => {
    if (read()[id] !== "cleared") return;
    await client.command({ op: "restoreUntouched", id });
    mark(id, "new");
    // Inzwischen wieder verlassen: Darüber meldet der Verlauf nichts mehr (Astra, E16-017).
    look();
  };
  const look = () => {
    const now = open();
    for (const [id, state] of Object.entries(read())) {
      if (now.has(id)) {
        clearTimeout(waiting.get(id));
        waiting.delete(id);
        if (state === "cleared") inLine(() => back(id));
      } else if (state === "new" && !waiting.has(id)) {
        waiting.set(id, setTimeout(() => { waiting.delete(id); inLine(() => leave(id)); }, LEAVE_MS));
      }
    }
  };
  const off = history.subscribe(look);
  look();
  return () => { off(); for (const t of waiting.values()) clearTimeout(t); };
}
