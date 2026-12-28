// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { plainText } from "@based/core";
import { BasedObjectLink } from "@based/ui/astryx";
import { ancestorsInOutline } from "../shell/sidebarModel.js";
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
/** Angaben, die auf Seiten zeigen (`id`, `parent`, `page_id`, `sourceID` …). Alles andere ist Inhalt und steht da, wie es ist. */
const PAGE_FIELD = /^(?:ids?|pages?|parent|after|before|source|target|(?:add|remove)_context)$|_ids?$|I[Dd]s?$/;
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

export interface DetailRow { key: string; label: string; values: string[]; /** Kennung, die `values` in Worten sagt. */ raw?: string; /** Seiten hinter `values`, mit ihrem Platz und dem, was in ihnen liegt. */ pages?: AskedPage[] }
interface AskedPage { id: string; title: string; /** Fehlt, wenn der Platz hier nicht bekannt ist (Zeile einer Datenbank, Papierkorb). */ path?: string; inside: number }

/** Wo die Seiten liegen und wie viele darunter hängen: „Trash“ nimmt sie alle mit. */
export function askedPages(value: unknown, titles: readonly string[]): AskedPage[] {
  const state = editorClient()?.getState(), outline = state?.outline;
  const count = (id: string, depth = 0): number => (depth > 50 ? 0 : (outline?.children[id] ?? []).reduce((n, c) => n + 1 + count(c, depth + 1), 0));
  return (Array.isArray(value) ? value : [value]).map((id: string, i) => ({
    id, title: titles[i] ?? id, inside: count(id),
    ...(outline?.nodes[id] ? { path: ancestorsInOutline(outline, id).map((p) => state?.titles.get(p)?.trim() || "Untitled").join(" / ") } : {}),
  }));
}

const EXCERPT_MAX = 180;
/** Der Anfang des Textes einer Seite, damit man sie vor der Antwort erkennt. */
function useExcerpt(id: string | undefined): string | undefined {
  const [found, setFound] = useState<{ id: string; text: string }>();
  useEffect(() => {
    const client = editorClient();
    if (!id || !client) return;
    let live = true;
    void client.openPage(id).then((page) => {
      const text: string[] = [];
      for (const child of page.store.children("b:" + id)) {
        const line = plainText(page.store.blocks.get(child)?.text).trim();
        if (line) text.push(line);
        if (text.join(" ").length > EXCERPT_MAX) break;
      }
      page.close();
      const all = text.join(" ");
      if (live) setFound({ id, text: all.length > EXCERPT_MAX ? all.slice(0, EXCERPT_MAX).trimEnd() + "…" : all });
    }, () => undefined);
    return () => { live = false; };
  }, [id]);
  return found && found.id === id ? found.text : undefined;
}

interface Details { newcomers?: string; memories?: string[]; rows: DetailRow[] }

/** Was zu lesen ist, als Daten: Hier zeichnet es das Web, in der iPhone-App SwiftUI (mobile/nativeScreens.ts). */
export function useApprovalDetails(input: unknown, envelope?: MailEnvelope): Details {
  const fields = input == null ? [] : typeof input === "object" && !Array.isArray(input)
    ? Object.entries(input) : [["Request", input] as const];
  const reply = fields.find(([key, value]) => key === "reply_to" && typeof value === "string" && value.trim())?.[1] as string | undefined;
  // The input arrives as a new object with every snapshot; only its content decides whether to ask again.
  const asked = reply && !envelope ? JSON.stringify(input) : "";
  const [found, setFound] = useState<{ asked: string; sends: MailEnvelope }>();
  useEffect(() => {
    if (!asked) return;
    let live = true;
    void mailApi().then((mail) => mail && mailEnvelope(mail, JSON.parse(asked))).then((sends) => { if (live && sends) setFound({ asked, sends }); }, () => undefined);
    return () => { live = false; };
  }, [asked]);
  const sends = envelope ?? (found && found.asked === asked ? found.sends : undefined);
  const target = sends && targetOf(sends);
  // Gesammelte Merksätze eines Laufs: die Sätze selbst, einer je Zeile, statt des JSON.
  const facts = input != null && typeof input === "object" && Array.isArray((input as { facts?: unknown }).facts) ? memoryFacts(input) : [];
  // Nur wo es nichts anderes gibt: schickt ein Werkzeug weitere Angaben mit, steht alles da.
  if (facts.length && fields.length === 1) return { memories: facts, rows: [] };
  // Browser der Agenten: was hinausgeht, ohne die inneren Kennungen.
  const page = input != null && typeof input === "object" ? input as { site?: unknown; button?: unknown; sends?: unknown; reason?: unknown; agent?: unknown } : {};
  if (typeof page.agent === "string" && typeof page.site === "string") {
    const row = (key: string, label: string, value: unknown): DetailRow[] => (typeof value === "string" && value ? [{ key, label, values: [value] }] : []);
    return { rows: [...row("site", "website", page.site.replace(/^https:\/\//, "")), ...row("button", "button", page.button), ...row("sends", "sends", page.sends), ...row("reason", "for you to do", page.reason)] };
  }
  const known = editorClient()?.getState().titles;
  // Eine geprüfte Mail: der Umschlag, wie er hinausgeht, steht immer ganz da – auch das Konto und Empfänger, die der Agent
  // gar nicht genannt hat. Seine eigenen Angaben dazu zeigten nur, was er wollte.
  const checked: DetailRow[] = !sends ? [] : ([["from", sends.from], ["to", sends.to || "Nobody yet"], ["cc", sends.cc], ["subject", sends.subject]] as const)
    .flatMap(([key, value]) => (value ? [{ key, label: key, values: [value] }] : []));
  const said = new Set(sends ? ["account", "from", "to", "cc", "subject"] : []);
  return { ...(target?.newcomers ? { newcomers: target.newcomers } : {}), rows: [...checked, ...fields.filter(([key]) => !said.has(key)).map(([key, value]): DetailRow => {
    const pages = PAGE_FIELD.test(key) ? pageTitles(value, known) : undefined;
    if (pages) return { key, label: fieldName(key, pages), values: pages, pages: askedPages(value, pages) };
    const label = key === "ifVersion" ? "version" : key.replace(/_/g, " ");
    if (key === "reply_to" && reply && target) return { key, label, values: [target.line], raw: reply };
    if (key === "text" && target) return { key, label, values: [target.text] };
    return { key, label, values: [typeof value === "string" && value.trim() ? value : JSON.stringify(value, null, 2)] };
  })] };
}

/** Keep every input inspectable. Even a mail body or Markdown snippet is plain text here. `envelope`: the caller already checked this mail. */
export function ApprovalDetails({ input, envelope, mail }: { input: unknown; envelope?: MailEnvelope | undefined; /** Eine Mail: Angaben eng, damit der Text zu sehen ist. */ mail?: boolean }) {
  const { newcomers, memories, rows } = useApprovalDetails(input, envelope);
  const asked = rows.filter((r) => r.pages).flatMap((r) => r.pages!);
  const excerpt = useExcerpt(asked.length === 1 ? asked[0]!.id : undefined);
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
      {r.pages ? r.pages.map((p) => <dd key={p.id} className="t-ui" data-testid="approval-page">
        <BasedObjectLink href={`#page-${p.id}`} label={p.title} />
        <span className="t-desc approval-where">{[p.path ? `In ${p.path}` : p.path === "" ? "Top level" : "", p.inside ? `${p.inside} ${p.inside === 1 ? "page" : "pages"} inside` : ""].filter(Boolean).join(" · ")}</span>
        {excerpt ? <span className="t-desc approval-excerpt">{excerpt}</span> : null}
      </dd>) : r.values.map((value, i) => <dd key={i} className="t-ui" title={r.raw}>{value}</dd>)}
    </div>)}
  </dl>;
}
