// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mails mit einer Person oder Firma als eigene Liste (28.12.2026), auch als Baustein für andere Seiten. Gesucht wird beim
// Öffnen über die Adressen (conversations.ts, mailAdapter); nichts wird kopiert oder gespeichert. Ohne Adresse, Postfach
// oder Mail fehlt der Abschnitt (elements.md, „Eigenschaften einer Seite“); schreiben kann man über „Email“ oben.
import { useBasedShowMore } from "@based/ui/astryx";
import { parseObjectLink } from "@based/core";
import { useEffect, useMemo, useState } from "react";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { mailAdapter, type Conversation } from "./conversations.js";
import { dateLabel, fullDate } from "./model.js";
import { RowLink } from "./parts.js";

const threadOf = (c: Conversation): string | undefined => (c.link ? parseObjectLink(c.link)?.id : undefined);

/** Ist in Based ein Postfach verbunden? Ohne eines gibt es hier nichts zu suchen. */
async function hasMailbox(): Promise<boolean> {
  const { mailStore } = await import("../mail/store.js");
  await mailStore().ready();
  const s = mailStore().getState();
  return s.availability === "ready" && s.accounts.length > 0;
}

export function RecordEmails({ emails, now, max = 20, onNavigate, onUse }: { emails: readonly string[]; now: number; /** So viele stehen sofort da. */ max?: number; onNavigate: (r: Route) => void; /** Etwas darin wurde angeklickt. */ onUse?: () => void }) {
  const [found, setFound] = useState<{ key: string; items: Conversation[] }>();
  const { failed, setFailed, retry, attempt } = useRetry();
  const key = emails.join(",");
  useEffect(() => {
    if (!key) return;
    let live = true;
    void (async () => {
      const items = await hasMailbox() ? await mailAdapter.load({ emails: key.split(","), names: [] }) : [];
      if (live) { setFailed(false); setFound({ key, items }); }
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [key, attempt, setFailed]);
  const items = useMemo(() => (found?.key === key ? [...found.items].sort((a, b) => b.atMs - a.atMs) : []), [found, key]);
  const { shown, toggle } = useBasedShowMore(items, max, "conversations");
  if (failed) return <LoadProblem what="mail" retry={retry} />;
  if (!items.length) return null;
  return (
    <section className="cust-section cust-list" aria-label="Emails" data-testid="customer-emails" data-part="emails" onClickCapture={onUse}>
      <h2 className="t-section">Emails</h2>
      <ul className="group" data-testid="customer-emails-list">
        {shown.map((c) => {
          const thread = threadOf(c);
          return (
            <li key={c.link ?? c.atMs}>
              <RowLink to={{ name: "mail", ...(thread ? { thread } : {}) }} onNavigate={onNavigate} label={c.title}>
                <span className="tile"><Icon name={c.sent ? "send" : "mail"} /></span>
                <span className="grow cust-text">
                  <strong>{c.title}</strong>
                  <span className="t-desc">{[c.sent ? "Sent" : undefined, c.unread ? "Unread" : undefined, c.detail].filter(Boolean).join(" · ")}</span>
                </span>
                <time className="t-meta cust-col-time" dateTime={new Date(c.atMs).toISOString()} title={fullDate(c.atMs)}>{dateLabel(c.atMs, now)}</time>
              </RowLink>
            </li>
          );
        })}
      </ul>
      {toggle}
    </section>
  );
}
