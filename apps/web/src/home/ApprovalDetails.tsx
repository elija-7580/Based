// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { memoryFacts } from "@based/brain/home";
import { mailEnvelope, type MailApi, type MailEnvelope } from "@based/brain/mail";
import { editorClient } from "../editorSlot.js";
import { mailApi } from "../mail/store.js";
import "./approval.css";

interface ReplyTarget { line: string; text: string; newcomers?: string }

const targetOf = (sends: MailEnvelope): ReplyTarget => ({
  line: `${sends.to || "nobody yet"}${sends.cc ? `, cc ${sends.cc}` : ""} · “${sends.answers || "(no subject)"}”`, text: sends.text,
  ...(sends.newcomers ? { newcomers: sends.newcomers } : {}),
});

/**
 * Who a reply goes to (Abnahme Runde 2, A3). `mail_send` and `mail_draft` name the mail they answer only by its id;
 * whoever approves the send has to see every address, not the id. The answer comes from the same code that sends
 * (`mailEnvelope`), so an explicit `to` next to `reply_all` still shows the Cc of the old mail. `text` is the mail as it
 * leaves, with the quoted one below: that part goes out too, and nobody should find out afterwards.
 */
export async function replyTarget(input: unknown, api: () => Promise<MailApi | undefined> = mailApi): Promise<ReplyTarget | undefined> {
  const mail = await api().catch(() => undefined);
  const sends = mail && await mailEnvelope(mail, input);
  return sends ? targetOf(sends) : undefined;
}

/** Pages a call names by id: whoever approves has to see every title, not the ids (25.12.2026). */
export function pageTitles(value: unknown, titles: ReadonlyMap<string, string> | undefined): string[] | undefined {
  const ids = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  if (!titles || !ids.length || !ids.every((id): id is string => typeof id === "string") || !ids.some((id) => titles.has(id))) return undefined;
  return ids.map((id) => titles.get(id)?.trim() || (titles.has(id) ? "Untitled" : id));
}
/** So viel Titel passt in den Satz, ohne dass sein Ende („… to the Trash“) in einer Zeile abgeschnitten wird. */
const ASKED_MAX = 28;
/** Die Seite, um die eine Freigabe bittet, für den Satz darüber: „“Budget”“ oder „3 pages“. Der ganze Titel steht in den Einzelheiten. */
export function askedPage(input: unknown): string | undefined {
  if (input === null || typeof input !== "object") return undefined;
  const { id, ids } = input as { id?: unknown; ids?: unknown };
  const pages = pageTitles(id ?? ids, editorClient()?.getState().titles);
  if (!pages) return undefined;
  const [first] = pages as [string];
  return pages.length > 1 ? `${pages.length} pages` : `“${first.length > ASKED_MAX ? first.slice(0, ASKED_MAX - 1).trimEnd() + "…" : first}”`;
}
const fieldName = (key: string, pages: readonly string[] | undefined) =>
  pages && (key === "id" || key === "ids") ? (pages.length === 1 ? "page" : `${pages.length} pages`) : key.replace(/_/g, " ").replace(/ ids?$/, "");

export interface DetailRow { key: string; label: string; values: string[]; /** Kennung, die `values` in Worten sagt. */ raw?: string }
interface Details { newcomers?: string; memories?: string[]; rows: DetailRow[] }

/** Was zu lesen ist, als Daten: Hier zeichnet es das Web, in der iPhone-App SwiftUI (mobile/nativeScreens.ts). */
export function useApprovalDetails(input: unknown, envelope?: MailEnvelope): Details {
  const fields = input == null ? [] : typeof input === "object" && !Array.isArray(input)
    ? Object.entries(input) : [["Request", input] as const];
  const reply = fields.find(([key, value]) => key === "reply_to" && typeof value === "string" && value.trim())?.[1] as string | undefined;
  // The input arrives as a new object with every snapshot; only its content decides whether to ask again.
  const asked = reply && !envelope ? JSON.stringify(input) : "";
  const [found, setFound] = useState<ReplyTarget & { asked: string }>();
  useEffect(() => {
    if (!asked) return;
    let live = true;
    void replyTarget(JSON.parse(asked)).then((t) => { if (live && t) setFound({ asked, ...t }); });
    return () => { live = false; };
  }, [asked]);
  const target = envelope ? targetOf(envelope) : found && found.asked === asked ? found : undefined;
  // Gesammelte Merksätze eines Laufs: die Sätze selbst, einer je Zeile, statt des JSON.
  const facts = input != null && typeof input === "object" && Array.isArray((input as { facts?: unknown }).facts) ? memoryFacts(input) : [];
  if (facts.length) return { memories: facts, rows: [] };
  const known = editorClient()?.getState().titles;
  return { ...(target?.newcomers ? { newcomers: target.newcomers } : {}), rows: fields.map(([key, value]): DetailRow => {
    const pages = pageTitles(value, known);
    if (pages) return { key, label: fieldName(key, pages), values: pages };
    const label = key.replace(/_/g, " ");
    if (key === "reply_to" && reply && target) return { key, label, values: [target.line], raw: reply };
    if (key === "text" && target) return { key, label, values: [target.text] };
    return { key, label, values: [typeof value === "string" && value.trim() ? value : JSON.stringify(value, null, 2)] };
  }) };
}

/** Keep every input inspectable. Even a mail body or Markdown snippet is plain text here. `envelope`: the caller already checked this mail. */
export function ApprovalDetails({ input, envelope, mail }: { input: unknown; envelope?: MailEnvelope | undefined; /** Eine Mail: Angaben eng, damit der Text zu sehen ist. */ mail?: boolean }) {
  const { newcomers, memories, rows } = useApprovalDetails(input, envelope);
  if (memories) return <dl aria-label="Request details" data-testid="approval-details" className="approval-details">
    <div>
      <dt className="t-meta">{memories.length === 1 ? "Memory" : "Memories"}</dt>
      {memories.map((fact, i) => <dd key={i} className="t-ui">{fact}</dd>)}
    </div>
  </dl>;
  if (!rows.length) return null;
  return <dl aria-label="Request details" data-testid="approval-details" className="approval-details" data-mail={mail || undefined}>
    {/* Before the long text, where it is seen without scrolling. */}
    {newcomers ? <div><dt className="t-meta">New here</dt><dd className="t-ui">{newcomers} did not get the quoted mail</dd></div> : null}
    {rows.map((r) => <div key={r.key} data-field={r.key}>
      <dt className="t-meta">{r.label}</dt>
      {r.values.map((value, i) => <dd key={i} className="t-ui" title={r.raw}>{value}</dd>)}
    </div>)}
  </dl>;
}
