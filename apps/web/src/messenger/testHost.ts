// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// For unit tests only: fictional chats and a Based host that keeps them. It answers through JSON like the real one.
import { vi } from "vitest";
import { applyPatch, packThread, threadKey, unpackThread, type Account, type Chat, type KeptPatch, type KeptThread, type Message } from "./model.js";

export const now = Date.parse("2026-12-30T12:30:00Z");
export const account: Account = { accountID: "work", network: "Example", status: "connected", user: { id: "me", fullName: "Alex" } };
export const chat = (id: string): Chat => ({ accountID: "work", network: "Example", id, title: "Sam", type: "single" });
export const message = (chatID: string, id: string, text: string): Message => ({
  accountID: "work", chatID, id, senderID: "sam", senderName: "Sam", isSender: false, text, timestamp: `2026-12-30T12:0${id}:00Z`,
});
export const kept = (id: string, text: string, more: Partial<KeptThread> = {}): KeptThread => ({
  chat: chat(id), userID: "me", at: now, cursor: null, changes: [], notes: [], decisions: [], messages: [message(id, "1", text)], ...more,
});

export type Ask = KeptPatch & { do: string; accountID?: string; chatID?: string; userID?: string; chat?: Chat };
type Failure = number | "offline" | undefined;
interface Host {
  threads: KeptThread[];
  /** Chat ids whose last refresh failed. Their content is not handed out. */
  paused: ReadonlySet<string>;
  problem: string | undefined;
  unreadable: boolean | undefined;
  fail: Failure | ((ask: Ask) => Failure);
  /** Holds back the answer to a request until the promise is done. */
  hold: ((ask: Ask) => Promise<unknown> | undefined) | undefined;
  asked: Ask[];
  /** The same requests with the server they went to. */
  reached: { url: string; what: string }[];
}
const fresh = (): Host => ({ threads: [], paused: new Set(), problem: undefined, unreadable: undefined, fail: undefined, hold: undefined, asked: [], reached: [] });
export const host: Host = fresh();
export const resetHost = (): void => { Object.assign(host, fresh()); };
export const asked = (what: string): Ask[] => host.asked.filter(a => a.do === what);

const nameOnly = ({ chat: source, userID, at }: KeptThread): KeptThread =>
  ({ chat: source, userID, at, messages: [], cursor: null, changes: [], notes: [], decisions: [], paused: true });
const listed = (t: KeptThread) => host.paused.has(t.chat.id) ? nameOnly(t) : t;

function answer(ask: Ask): object | undefined {
  const mine = (t: KeptThread) => t.chat.accountID === ask.accountID && t.chat.id === ask.chatID && t.userID === ask.userID;
  const { problem, unreadable } = host;
  switch (ask.do) {
    case "list": return { at: now, threads: host.threads.map(listed), problem, unreadable };
    case "inventory": return { at: now, threads: host.threads.map(nameOnly), problem, unreadable };
    case "keep": {
      const thread = kept(ask.chat!.id, "From the host", { localAccess: false, userID: ask.userID! });
      host.threads = [...host.threads.filter(t => threadKey(t.chat) !== threadKey(thread.chat)), thread];
      return { thread };
    }
    case "save":
      if (!host.threads.some(mine)) return undefined;
      host.threads = host.threads.map(t => mine(t) ? packThread(applyPatch(unpackThread(t), ask), t.userID) : t);
      return { kept: host.threads.length };
    case "drop": host.threads = host.threads.filter(t => !mine(t)); return { kept: host.threads.length, problem };
    case "dropAll": host.threads = []; return { kept: 0, problem };
    default: {
      const thread = host.threads.find(mine);
      return thread && { thread: listed(thread) };
    }
  }
}

const ended = (signal: AbortSignal | null | undefined): Promise<never> => new Promise((_, reject) => {
  signal?.addEventListener("abort", () => reject(new DOMException("The request was stopped.", "AbortError")));
});

export const hostFetch = vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
  const ask = JSON.parse(String(init.body)) as Ask;
  host.asked.push(ask);
  host.reached.push({ url, what: ask.do });
  const wait = host.hold?.(ask);
  if (wait) await Promise.race([wait, ended(init.signal)]);
  const fail = typeof host.fail === "function" ? host.fail(ask) : host.fail;
  if (fail === "offline") throw new TypeError("offline");
  if (fail) return Response.json({ error: "Denied" }, { status: fail });
  const body = answer(ask);
  return body ? Response.json({ device: "Test Mac", ...body }) : Response.json({ error: "This chat is not kept." }, { status: 404 });
});
