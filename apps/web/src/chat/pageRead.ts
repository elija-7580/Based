// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { pageIDOfLink, parseObjectLink } from "@based/core";
import { companyCheck } from "@based/brain";
import type { ChatRules } from "./controller.js";
import { routeOfView } from "./viewContext.js";
import type { StoreClient } from "../worker/client.js";

// Check the destination as well as the wrapper, using the same paths as a direct read.
export function withPageReads(rules: ChatRules, paths: (id: string) => Promise<string[]>): ChatRules {
  return async call => {
    const verdict = await rules(call);
    const input = call.arguments;
    if (verdict === "deny" || call.name !== "open_link" || !input || typeof input !== "object" || Array.isArray(input) || typeof input.link !== "string") return verdict;
    const target = parseObjectLink(input.link);
    if (!target || (target.type !== "page" && target.type !== "task")) return verdict;
    const read = { ...call, name: "read_page", arguments: { id: target.id } };
    const effect = await rules(read);
    if (effect === "deny") return "deny";
    const company = await companyCheck(read.name, read.arguments, false, () => paths(target.id));
    if (company?.verdict?.effect === "deny") return "deny";
    if (company?.verdict || effect === "ask" || verdict === "ask") return "ask";
    return verdict;
  };
}

type Connection = Pick<StoreClient, "pendingLocal" | "syncNow"> & {
  getState(): { status: Pick<ReturnType<StoreClient["getState"]>["status"], "state" | "sync" | "serverChange"> };
};

export async function syncChatPages(client: Connection, key: string | undefined, text: string, signal: AbortSignal) {
  const view = key && routeOfView(key);
  const ids = new Set<string>();
  if (view && view.name === "page") ids.add(view.id);
  for (const [url] of text.matchAll(/(?:based:\/\/(?:page|block|task)\/|https?:\/\/[^\s<>]*?#\/?page-)[^\s<>()\]]+/gi)) {
    const link = url.replace(/[.,!?;:]+$/, "");
    const ref = parseObjectLink(link);
    const id = ref?.type === "task" ? ref.id : pageIDOfLink(link);
    if (id) ids.add(id);
  }
  if (!ids.size) return;
  const fail = () => { throw new Error("Based couldn't confirm that this page is synced. Check Sync & server, then try again."); };
  const pending = async () => {
    const { status } = client.getState();
    const state = status.sync ?? status.state;
    if (status.serverChange || state === "local" || state === "memory" || state === "readonly" || state === "starting") return fail();
    return (await Promise.all([...ids].map(id => client.pendingLocal(id)))).some(Boolean);
  };
  signal.throwIfAborted();
  const stop = AbortSignal.any([signal, AbortSignal.timeout(3500)]);
  await Promise.race([
    (async () => {
      if (!(await pending())) return;
      if (stop.aborted || !await client.syncNow() || stop.aborted || await pending()) fail();
    })(),
    new Promise<void>((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true })),
  ]).catch(() => { signal.throwIfAborted(); fail(); });
  signal.throwIfAborted();
}
