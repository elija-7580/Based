// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { serverAccess } from "../mail/store.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import type { KeptThread } from "./model.js";
import { beginRead, sessionEpoch } from "./session.js";

// One request about kept chats. It belongs to the connection and session it was asked for. A request that
// waited while the connection changed never reaches the new server, and a late answer changes nothing.

const READ_MS = 60_000;
export const SAVE_MS = 15_000;

interface Server { url: string; token: string }
export interface Answer {
  device: string;
  thread?: KeptThread;
  threads?: KeptThread[];
  kept?: number;
  problem?: string;
  unreadable?: boolean;
}
/** What the host said. Without a Based server there is nobody to ask, which is status 0. */
export class HostError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Taken before a job is queued, not when it starts. */
export interface Binding { readonly config: ReturnType<typeof syncConfig.get>; readonly epoch: number; readonly turn: number }
let turn = 0;
const running = new Set<AbortController>();
let last: { server: Server; bound: Binding } | undefined;

export const bind = (): Binding => ({ config: syncConfig.get(), epoch: sessionEpoch(), turn });
export const current = (bound: Binding): boolean =>
  !isGuest() && bound.turn === turn && bound.config === syncConfig.get() && bound.epoch === sessionEpoch();
const gone = (): Error => Object.assign(new Error("The connection changed."), { name: "AbortError" });
export const isGone = (e: unknown): boolean => e instanceof Error && e.name === "AbortError";
export function still(bound: Binding): void {
  if (!current(bound)) throw gone();
}

/** Ends running and waiting requests. Whatever was bound before is void from here on. */
export function unbind(): void {
  turn += 1;
  last = undefined;
  for (const controller of running) controller.abort();
  running.clear();
}

const post = (server: Server, body: object, more: RequestInit) => fetch(server.url.replace(/\/+$/, "") + "/beeper/v1/kept", {
  method: "POST", cache: "no-store", redirect: "error",
  headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" }, body: JSON.stringify(body), ...more,
});

export async function call(body: object, bound: Binding, timeout = READ_MS): Promise<Answer> {
  still(bound);
  const controller = new AbortController();
  const request = beginRead(controller);
  let late = false;
  const timer = setTimeout(() => { late = true; controller.abort(); }, timeout);
  running.add(controller);
  try {
    const server = await serverAccess();
    still(bound);
    if (!server) throw new HostError("Connect this device to your Based server first.", 0);
    if (!request.accepts(server)) throw gone();
    last = { server, bound };
    const response = await post(server, body, { signal: controller.signal });
    const answer = await response.json().catch(() => null) as (Partial<Answer> & { error?: unknown }) | null;
    still(bound);
    if (!request.accepts(server)) throw gone();
    if (!response.ok || !answer?.device) {
      throw new HostError(typeof answer?.error === "string" ? answer.error : "Check your Based connection and sign in as the owner.", response.status);
    }
    return answer as Answer;
  } catch (e) {
    // No answer in time is the same as no connection. The next run asks again.
    if (!current(bound)) throw gone();
    throw late ? new TypeError("The Based host did not answer in time.") : e;
  } finally {
    clearTimeout(timer);
    running.delete(controller);
    request.finish();
  }
}

/** The page is going away, so there is no answer to wait for. */
export function sendLast(body: object): void {
  if (last && current(last.bound)) void post(last.server, body, { keepalive: true }).catch(() => undefined);
}
