// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Tests: Dienst mit Postfach im Arbeitsspeicher (FakeMailTransport), kurze Takte.
import type { MailAccountInput } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { MailService, type MailServiceOptions } from "../src/mail/service.js";

export const ME = "me@example.org";

export const accountInput = (email = ME, password = "secret", more: Partial<MailAccountInput> = {}): MailAccountInput => ({
  email, password, senderName: "Me Myself", imap: { host: "imap.example.org", port: 993, secure: true }, smtp: { host: "smtp.example.org", port: 465, secure: true }, ...more,
});

/** Warten, bis `check` etwas Wahres liefert (höchstens 3 s). */
export async function until<T>(check: () => T | Promise<T>, what = "condition"): Promise<NonNullable<T>> {
  const end = Date.now() + 3000;
  for (;;) {
    const v = await check();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

export function makeService(opts: Partial<MailServiceOptions> & { transport?: FakeMailTransport } = {}) {
  const transport = opts.transport ?? new FakeMailTransport();
  const service = new MailService({ db: openNodeDatabase(":memory:"), log: silentLogger, pollMs: 20, retryMs: 10, resyncMs: 60_000, ...opts, transport });
  service.start();
  return { service, transport };
}

/** Dienst mit einem verbundenen Konto, dessen Posteingang `mails` enthält. */
export async function connected(opts: Parameters<typeof makeService>[0] = {}, seed?: (box: ReturnType<FakeMailTransport["mailbox"]>) => Promise<void>) {
  const { service, transport } = makeService(opts);
  const box = transport.mailbox(ME);
  await seed?.(box);
  const account = await service.addAccount(accountInput());
  await until(async () => (await service.accounts())[0]?.state === "connected", "first sync");
  return { service, transport, box, account };
}
