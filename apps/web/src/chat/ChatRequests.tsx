// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen eines Agenten unter seiner Antwort (26.12.2026): Ein Agent am Server darf manches nicht allein und legt
// dafür eine Rückfrage ab (tools/requests.ts). Beantwortet wird sie hier, wo man gerade liest, nicht nur im Eingang.
// Was gefragt ist, kommt immer aus dem Record, nie aus dem Text des Agenten; antworten kann nur der Mensch, und seine
// Antwort gilt genau der Fassung, die er gesehen hat (`revision`).
import { useLayoutEffect, useSyncExternalStore } from "react";
import { approvalSentence } from "@based/brain/home";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedCheck, BasedIconButton, BasedInlineStatus, BasedShowMore } from "@based/ui/astryx";
import { ApprovalRequest } from "../home/ApprovalRequest.js";
import { ChangePreview } from "../components/ChangePreview.js";
import { askedPage, askedPages } from "../home/ApprovalDetails.js";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { placeOf, summaryOf, trashedPage, type Asked } from "./requests.js";
import { ANSWERED, missedLine, OUTCOME, pagesHead, readOnlyLine, REFUSED, UNREAD, useChatRequests, useTrashChoice, waitingLine, type ChatRequestsState } from "./useChatRequests.js";

/** Wo die Seite einer einzelnen Rückfrage liegt, wenn die Einzelheiten es nicht schon sagen. */
export const singlePlace = (r: Asked): string | undefined =>
  r.page && (r.page.state !== "open" || r.page.rows !== undefined || askedPages(trashedPage(r.input) ?? "", [])[0]!.path === undefined) ? placeOf(r.page) : undefined;

export function ChatRequests({ client, ids, live, onShown }: { client: StoreClient; /** Die Rückfragen stehen da (sie werden erst geladen). */ onShown?: (() => void) | undefined; ids: readonly string[]; /** Der Agent arbeitet noch: es können weitere dazukommen. */ live: boolean }) {
  const asked = useChatRequests(client, ids);
  const { found, pages, single, answered, readOnly, hold, busy, refused } = asked, n = pages.length + single.length;
  // Nur beim Erscheinen, nicht beim Aufklappen: sonst spränge die Liste unter der Maus weg.
  const shown = !!found.length;
  useLayoutEffect(() => { if (shown) onShown?.(); }, [shown, live]);
  const problem = asked.unread && !live ? <BasedInlineStatus message={UNREAD} action={<BasedButton variant="ghost" label="Try again" onClick={asked.retry} />} /> : null;
  if (!shown) return problem;
  if (live) return n ? <p className="t-desc chat-requests-wait">{waitingLine(n)}</p> : null;
  return <section className="chat-requests" aria-label="Requests from agents" data-testid="chat-requests" data-moving={asked.moving ? "" : undefined}>
    {problem}
    {summaryOf(answered).map((s) => {
      const outcome = OUTCOME[s.status] ?? ANSWERED;
      return <div key={s.status} role="status" data-testid="chat-request-outcome" data-status={s.status}>
        <div className="chat-step-row">
          <StatusCircle state={outcome.state} size={16} />
          <span className="chat-step-label">{outcome.label}</span>
          <span className="chat-step-target" title={s.text}>{s.text}</span>
        </div>
        {s.status === "failed" && s.reason ? <p className="t-desc chat-step-error">{s.reason}</p> : null}
      </div>;
    })}
    {readOnly && n ? <p className="t-desc">{readOnlyLine(n)}</p> : <>
      {pages.length ? <TrashRequests client={client} asked={asked} /> : null}
      <BasedShowMore items={single} limit={3} noun="requests">{(shown) => shown.map((r) => {
        const place = singlePlace(r);
        return <ApprovalRequest key={r.id} testID="chat-request" tool={r.tool} input={r.input} always={false} hold={hold || busy}
          text={r.tool === "trash_page" && askedPage(r.input) ? approvalSentence(r.app, r.tool, r.input, askedPage(r.input)) : `${r.app} asks: ${r.question}`}
          note={r.tool === "trash_page" ? place === undefined ? null : <p className="t-desc">{place}</p>
            : <><p className="t-desc">{r.effect}</p>{r.preview ? <ChangePreview text={r.preview} /> : null}</>}
          onAnswer={(c) => asked.answerOne(r, c !== "deny")} />;
      })}</BasedShowMore>
      {refused ? <p className="t-desc" role="alert">{REFUSED}</p> : null}
    </>}
  </section>;
}

/** Mehrere Seiten für den Papierkorb: eine Liste mit Haken. */
function TrashRequests({ client, asked }: { client: StoreClient; asked: ChatRequestsState }) {
  useSyncExternalStore(client.subscribe, () => client.getState().outline);
  const t = useTrashChoice(asked), head = pagesHead(t.rows);
  return <div className="chat-requests-pages" role="group" aria-label="Approval needed" data-testid="chat-requests-pages">
    <div className="chat-requests-head">
      <StatusCircle state="needs" size={16} />
      <div>
        <h3 className="t-label">{head.title}</h3>
        <p className="t-desc">{head.text}</p>
      </div>
    </div>
    <ul className="chat-requests-list">{t.shown.map((r) => {
      const id = trashedPage(r.input)!;
      const title = r.page?.title || "Untitled";
      return <li key={r.id}>
        <BasedCheck label={title} checked={t.ticked.has(r.id)} disabled={t.busy} onChange={(on) => t.toggle(r.id, on)}
          description={placeOf(r.page, askedPages(id, [title])[0]!.inside)} />
        <BasedIconButton label={`Open ${title}`} icon={<Icon name="forward" size={16} />} onClick={() => { window.location.hash = `page-${id}`; }} />
      </li>;
    })}</ul>
    {t.missed ? <p className="t-desc" role="alert">{missedLine(t.missed)}</p> : null}
    <div className="chat-requests-actions">
      <span className="t-desc" role="status">{t.status}</span>
      {t.hidden ? <BasedButton label={`Show all ${t.rows.length} to decide`} onClick={t.showAll} /> : <>
        <BasedButton label={t.deny} disabled={t.off} onClick={() => void t.decide(false)} />
        <BasedButton variant="primary" label={t.allow} busy={t.allowing} disabled={t.off} onClick={() => void t.decide(true)} />
      </>}
    </div>
  </div>;
}
