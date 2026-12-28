// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mails mit einer Person oder Firma als eigene Liste (28.12.2026), auch als Baustein für andere Seiten. Gesucht wird beim
// Öffnen über die Adressen (conversations.ts, mailAdapter); nichts wird kopiert oder gespeichert.
import { BasedButton, useBasedShowMore } from "@based/ui/astryx";
import { parseObjectLink } from "@based/core";
import { useEffect, useMemo, useState } from "react";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { mailAdapter, type Conversation } from "./conversations.js";
import { dateLabel, fullDate } from "./model.js";
import { writeMailTo } from "./mailTo.js";
import { RowLink } from "./parts.js";

const threadOf = (c: Conversation): string | undefined => (c.link ? parseObjectLink(c.link)?.id : undefined);

/** Ist in Based ein Postfach verbunden? Ohne eines gibt es hier nichts zu suchen. */
async function hasMailbox(): Promise<boolean> {
  const { mailStore } = await import("../mail/store.js");
  await mailStore().ready();
  const s = mailStore().getState();
  return s.availability === "ready" && s.accounts.length > 0;
}

export function RecordEmails({ emails, name, now, max = 20, onNavigate }: { emails: readonly string[]; name: string; now: number; /** So viele stehen sofort da. */ max?: number; onNavigate: (r: Route) => void }) {
  const [found, setFound] = useState<{ key: string; mailbox: boolean; items: Conversation[] }>();
  const { failed, setFailed, retry, attempt } = useRetry();
  const key = emails.join(",");
  useEffect(() => {
    if (!key) return;
    let live = true;
    void (async () => {
      const mailbox = await hasMailbox();
      const items = mailbox ? await mailAdapter.load({ emails: key.split(","), names: [] }) : [];
      if (live) { setFailed(false); setFound({ key, mailbox, items }); }
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [key, attempt, setFailed]);
  const items = useMemo(() => (found?.key === key ? [...found.items].sort((a, b) => b.atMs - a.atMs) : []), [found, key]);
  const { shown, toggle } = useBasedShowMore(items, max, "conversations");
  if (!key) return <p className="t-desc">Add an email address under Overview to see the mail you have exchanged with {name}.</p>;
  if (failed) return <LoadProblem what="mail" retry={retry} />;
  if (found?.key !== key) return <p className="t-desc" aria-busy="true">Looking up mail…</p>;
  if (!found.mailbox) return (
    <div className="cust-empty">
      <p className="t-desc">Connect a mailbox to see every conversation with {name} here, also those from before you added them.</p>
      <BasedButton label="Open Mail" onClick={() => onNavigate({ name: "mail" })} />
    </div>
  );
  if (!items.length) return (
    <div className="cust-empty">
      <p className="t-desc">No mail with {emails.length === 1 ? emails[0] : "these addresses"} in your inbox, sent mail or archive.</p>
      <BasedButton label="Write an email" onClick={() => void writeMailTo(emails, () => onNavigate({ name: "mail" }))} />
    </div>
  );
  return (
    <>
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
    </>
  );
}
