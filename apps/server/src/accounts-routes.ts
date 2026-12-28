// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 2 (12.12.2026): ein Konto je Anbieter. Mac-Test: das iCloud-App-Passwort
// musste für Mail und Kalender getrennt eingetragen werden, an zwei Stellen, die nichts voneinander wussten.
// `/accounts/v1` legt mit einer Anmeldung alles an, was derselbe Login öffnet (Mail über IMAP/SMTP, bei iCloud und
// Fastmail auch den Kalender über CalDAV), und meldet die Konten als eine Liste. Die Dienste bleiben dieselben
// (`MailService`, `CalDavAccounts`); nur der Weg hinein und die Sicht darauf sind eins. Nur für den Besitzer.
import { z } from "zod";
import { CalDavError } from "@based/brain/calendar";
import { accountPlan, linkAccounts, MailError } from "@based/brain/mail";
import type { CalDavAccounts } from "./caldav.js";
import type { MailService } from "./mail/service.js";
import { error, json, type Router } from "./router.js";

const addInput = z.object({
  email: z.string().trim().min(3).max(254).regex(/^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+$/, "is not an email address"),
  password: z.string().min(1).max(1024),
  name: z.string().trim().max(200).optional(),
  provider: z.enum(["icloud", "fastmail", "auto"]).optional(),
});

type Outcome = { ok: true; id: string } | { ok: false; error: string; field?: string | undefined };

export function registerAccountRoutes(router: Router, deps: { mail?: MailService | undefined; caldav?: CalDavAccounts | undefined }) {
  const list = async () => linkAccounts(deps.mail ? await deps.mail.accounts() : [], deps.caldav ? deps.caldav.accounts() : []);

  router.add("GET", "/accounts/v1", async () => json({ accounts: await list() }));

  router.add("POST", "/accounts/v1", async ({ body }) => {
    let raw: unknown;
    try { raw = JSON.parse(body.toString("utf8")); } catch { return error("body is not JSON", 400); }
    const parsed = addInput.safeParse(raw);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return json({ error: `${i?.path.join(".") || "body"}: ${i?.message ?? "invalid"}`, field: String(i?.path[0] ?? "") }, 400);
    }
    const input = parsed.data;
    const plan = accountPlan(input.email, input.provider ?? "auto");
    if (!plan) return json({ error: "That is not an email address.", field: "email" }, 400);
    const name = input.name || plan.provider;
    // Beide Dienste zugleich prüfen: wer zuerst scheitert, hält den anderen nicht auf. Gelingt nur einer, bleibt er
    // (der Mensch sieht, was fehlt, und kann es nachholen); scheitern beide, gibt es nur die Fehler.
    const mail: Promise<Outcome> | undefined = deps.mail
      ? deps.mail.addAccount({ name, email: plan.email, user: plan.user, password: input.password, imap: plan.mail.imap, smtp: plan.mail.smtp })
        .then((a): Outcome => ({ ok: true, id: a.id }), (e: unknown): Outcome => ({ ok: false, error: e instanceof MailError ? e.message : "The mail server could not be reached.", ...(e instanceof MailError && e.field ? { field: e.field } : {}) }))
      : undefined;
    const calendar: Promise<Outcome> | undefined = deps.caldav && plan.calendar
      ? deps.caldav.add({ name, server: plan.calendar.server, user: plan.user, password: input.password })
        .then((r): Outcome => ({ ok: true, id: r.account.id }), (e: unknown): Outcome => ({ ok: false, error: e instanceof CalDavError ? e.message : "The calendar server could not be reached." }))
      : undefined;
    const [m, c] = await Promise.all([mail, calendar]);
    const result = { provider: plan.provider, ...(m ? { mail: m } : {}), ...(c ? { calendar: c } : {}) };
    if (!m && !c) return { status: 503, json: { ...result, error: "Mail and calendar are turned off on this server." }, undone: true };
    const ok = [m, c].some((x) => x?.ok);
    // Schon verbunden (Mail meldet 409) zählt nicht als Fehler, wenn der Kalender dazukam.
    return json({ ...result, ...(ok ? { account: (await list()).find((a) => a.key === plan.user.toLowerCase()) } : { error: [m, c].flatMap((x) => (x && !x.ok ? [x.error] : []))[0] }) }, ok ? 201 : 422);
  }, { once: { unsure: "The account may already be connected. Check Connections before you try again.", again: true } });

  router.add("DELETE", "/accounts/v1/:key", async ({ params }) => {
    const hit = (await list()).find((a) => a.key === decodeURIComponent(params.key!).toLowerCase());
    if (!hit) return error("no such account", 404);
    if (hit.mail && deps.mail) await deps.mail.removeAccount(hit.mail.id);
    if (hit.calendar && deps.caldav) deps.caldav.remove(hit.calendar.id);
    return json({ ok: true });
  });
}
