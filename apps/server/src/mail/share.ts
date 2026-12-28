// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 28.12.2026: ein am Mac verbundenes Mailkonto soll überall verfügbar sein. Konten aus der Zeit vor dem eigenen
// Based-Server liegen nur im lokalen Server der Mac-App. Der legt sie hier selbst am anderen Server an: Das Passwort
// geht direkt dorthin und nie an die App. Danach ruht das Konto am Mac, damit nicht zwei Server dieselbe Mail
// bearbeiten; gelöscht wird nichts. Warten dort noch geplante Mails, läuft es weiter, bis sie draußen sind.
import { MailError } from "@based/brain/mail";
import type { MailService } from "./service.js";

export async function shareMailAccount(mail: MailService, id: string, target: { url: string; token: string }): Promise<{ pending: boolean }> {
  const { input, pending } = mail.shareable(id);
  let res: Response;
  try {
    res = await fetch(target.url.replace(/\/+$/, "") + "/mail/v1/accounts", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${target.token}`, "Content-Type": "application/json" }, body: JSON.stringify(input),
    });
  } catch {
    throw new MailError("Your Based server could not be reached. The account stays on this Mac.", 502);
  }
  // 409: dort schon verbunden, dann fehlt nichts mehr.
  if (!res.ok && res.status !== 409) {
    const why = ((await res.json().catch(() => undefined)) as { error?: unknown } | undefined)?.error;
    if (res.status === 401 || res.status === 403) throw new MailError("Your Based server did not allow adding accounts from this Mac. Sign in under Sync & server first.", 403);
    if (res.status === 404) throw new MailError("Your Based server is too old for mail. Update it and try again.", 502);
    throw new MailError(typeof why === "string" && why ? why : `Your Based server answered ${res.status}.`, res.status === 422 ? 422 : 502);
  }
  if (!pending) await mail.updateAccount(id, { paused: true });
  return { pending };
}
