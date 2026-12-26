// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Tests: Dienst mit Postfach im Arbeitsspeicher (FakeMailTransport), kurze Takte.
import type { MailAccountInput } from "@based/brain/mail";
import { openNodeDatabase } from "@based/sync/node";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { MailService, type MailServiceOptions } from "../src/mail/service.js";
import type { MailCredentials, MailSession } from "../src/mail/transport.js";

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

/** Schreibt jeden Schritt jeder Sitzung mit und kann ihn anhalten. */
export class Watched extends FakeMailTransport {
  readonly calls: { session: number; name: string; args: unknown[] }[] = [];
  hold: ((name: string, args: unknown[], session: number) => Promise<unknown> | undefined) | undefined;
  answer: ((name: string, args: unknown[], session: number) => { value: unknown } | undefined) | undefined;
  private opened = 0;
  override async connect(creds: MailCredentials): Promise<MailSession> {
    const session = await super.connect(creds), n = ++this.opened;
    return new Proxy(session, {
      get: (target, key) => {
        const f = Reflect.get(target, key) as unknown;
        if (typeof f !== "function") return f;
        if (key === "onClose" || key === "close" || key === "watch") return f.bind(target) as unknown;
        return async (...args: unknown[]) => {
          this.calls.push({ session: n, name: String(key), args });
          await this.hold?.(String(key), args, n);
          const planned = this.answer?.(String(key), args, n);
          return planned ? planned.value : (f as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  }
  names(from = 0) { return this.calls.slice(from).map((c) => c.name); }
}
export const gate = () => { let open!: () => void; const closed = new Promise<void>((r) => { open = r; }); return { closed, open }; };
