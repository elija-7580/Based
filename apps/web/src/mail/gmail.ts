// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { withOperation, type MailAccount } from "@based/brain/mail";
import { serverAccess } from "./store.js";

export function supportsGmailLabels(a: MailAccount): boolean {
  return /^(?:imap|imap4)\.(?:gmail|googlemail)\.com$/i.test(a.imap.host)
    && /^smtp\.(?:gmail|googlemail)\.com$/i.test(a.smtp.host);
}

export type GoogleMailServer = NonNullable<Awaited<ReturnType<typeof serverAccess>>>;

export async function gmailRequest<T>(server: GoogleMailServer, action: "config" | "start" | "finish" | "labels" | "workspace", body: object, signal?: AbortSignal): Promise<T> {
  const { url, token } = server;
  const checkSession = async () => {
    const active = await serverAccess();
    if (active?.url !== url || active.token !== token) throw new Error("Your Based server changed. Start again.");
    signal?.throwIfAborted();
  };
  await checkSession();
  const path = "/mail/v1/gmail/" + action, writes = action === "finish" || (action === "workspace" && (body as { message?: { method?: string } }).message?.method === "tools/call");
  const res = await fetch(url.replace(/\/+$/, "") + (writes ? withOperation(path) : path), {
    method: "POST", redirect: "error", cache: "no-store", credentials: "omit",
    headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
  }).catch((e: unknown) => { throw signal?.aborted || writes ? e : new Error("Your Based server could not be reached. Check the connection and try again."); });
  if (!res.ok) {
    const problem = await res.json().catch(() => null) as { error?: unknown } | null;
    await checkSession();
    throw new Error(typeof problem?.error === "string" ? problem.error : res.status === 404
      ? "Update your Based server to use Gmail." : "The Gmail request failed. Try again.");
  }
  const reply = await res.json() as T;
  await checkSession();
  return reply;
}

export type GmailLabel = { name: string; state: "all" | "some" | "none" };
export async function gmailLabels(messageIds: string[], change?: { label: string; add: boolean }): Promise<GmailLabel[]> {
  const server = await serverAccess();
  if (!server) throw new Error("Connect your Based server to use Gmail labels.");
  const result = await gmailRequest<{ labels: GmailLabel[] }>(server, "labels", { ids: messageIds, change });
  return result.labels;
}
