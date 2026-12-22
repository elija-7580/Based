// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { memoryFacts } from "@based/brain/home";
import { formatAddress, type MailApi } from "@based/brain/mail";
import { mailApi } from "../mail/store.js";
import "./approval.css";

/**
 * Who a reply goes to (Abnahme Runde 2, A3). `mail_send` and `mail_draft` name the mail they answer only by its id;
 * the recipient is then the sender of that mail. Whoever approves the send has to see the address, not the id.
 * Same rule as the server (`replyDraft`): Reply-To wins over From.
 */
export async function replyTarget(id: string, all: boolean, api: () => Promise<MailApi | undefined> = mailApi): Promise<string | undefined> {
  const mail = await api().catch(() => undefined);
  if (!mail) return undefined;
  const thread = await mail.thread(id).catch(() => undefined);
  const original = thread?.messages.length ? thread.messages[thread.messages.length - 1] : await mail.message(id).catch(() => undefined);
  if (!original) return undefined;
  const to = original.replyTo.length ? original.replyTo : [original.from];
  return `${to.map(formatAddress).join(", ")}${all ? " and everyone else on it" : ""} · “${original.subject.replace(/\s+/g, " ").trim() || "(no subject)"}”`;
}

/** Keep every input inspectable. Even a mail body or Markdown snippet is plain text here. */
export function ApprovalDetails({ input }: { input: unknown }) {
  const fields = input == null ? [] : typeof input === "object" && !Array.isArray(input)
    ? Object.entries(input) : [["Request", input] as const];
  const reply = fields.find(([key, value]) => key === "reply_to" && typeof value === "string" && value.trim())?.[1] as string | undefined;
  const all = fields.some(([key, value]) => key === "reply_all" && value === true);
  const [target, setTarget] = useState<{ id: string; text: string }>();
  useEffect(() => {
    if (!reply) return;
    let live = true;
    void replyTarget(reply.trim(), all).then((text) => { if (live && text) setTarget({ id: reply, text }); });
    return () => { live = false; };
  }, [reply, all]);
  // Gesammelte Merksätze eines Laufs: die Sätze selbst, einer je Zeile, statt des JSON.
  const facts = input != null && typeof input === "object" && Array.isArray((input as { facts?: unknown }).facts) ? memoryFacts(input) : [];
  if (facts.length) return <dl aria-label="Request details" data-testid="approval-details" className="approval-details">
    <div>
      <dt className="t-meta">{facts.length === 1 ? "Memory" : "Memories"}</dt>
      {facts.map((fact, i) => <dd key={i} className="t-ui">{fact}</dd>)}
    </div>
  </dl>;
  if (!fields.length) return null;
  return <dl aria-label="Request details" data-testid="approval-details" className="approval-details">
    {fields.map(([key, value]) => (
      <div key={key}>
        <dt className="t-meta">{key.replace(/_/g, " ")}</dt>
        {key === "reply_to" && target && target.id === value
          ? <dd className="t-ui" title={target.id}>{target.text}</dd>
          : <dd className="t-ui">{typeof value === "string" && value.trim() ? value : JSON.stringify(value, null, 2)}</dd>}
      </div>
    ))}
  </dl>;
}
