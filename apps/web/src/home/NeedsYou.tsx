// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Home am Rechner, das Erste auf der Fläche (Designsprache v13, 22.12.2026): was auf dich wartet, mit der Antwort in
// derselben Zeile. Eine Freigabe zeigt Deny und Allow (D/A), alles andere einen Knopf, der dorthin führt. Der Titel
// öffnet die Einzelheiten in der Vorschau. Ohne Wartendes steht hier nichts.
import { useState } from "react";
import { approvalText, type HomeItem } from "@based/brain/home";
import { BasedApproval, BasedApprovalText, BasedButton } from "@based/ui/astryx";
import { objectAttr } from "../shell/objects.js";
import { askedPage } from "./ApprovalDetails.js";
import { MAIL_REVIEW } from "./today.js";
import { MAIL_TOOLS } from "./useMailEnvelope.js";

/** So viele stehen gleich da; der Rest ist einen Klick entfernt. */
const SHOWN = 3;

export interface NeedsYouProps {
  items: readonly HomeItem[];
  writable: boolean;
  /** Freigaben, die nur der Eingang beantworten kann (Anfragen von außen). */
  inInbox: (item: HomeItem) => boolean;
  /** Name des Agenten, der wartet („Writer wants to create a page“ statt „Wants to create a page“). */
  agentName: (item: HomeItem) => string | undefined;
  onSelect: (key: string) => void;
  onOpen: (item: HomeItem) => void;
  onAnswer: (item: HomeItem, allow: boolean) => Promise<unknown>;
}

function actionLabel(item: HomeItem): string {
  if (item.key === MAIL_REVIEW) return "Review";
  const card = item.needs?.kind === "task" ? item.needs.card : undefined;
  if (card?.phase === "proposal" || card?.reviewSteps) return "Review";
  if (item.needs?.kind === "approval") return "Review";
  return card?.phase === "question" ? "Answer" : "Open";
}

export function NeedsYou({ items, writable, inInbox, agentName, onSelect, onOpen, onAnswer }: NeedsYouProps) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, SHOWN), rest = items.length - shown.length;
  return <section className="home-needs" aria-labelledby="home-group-needs" data-testid="home-group" data-group="needs">
    <h2 id="home-group-needs" className="t-heading">Needs you</h2>
    <ul>{shown.map((item) => {
      const mail = item.key === MAIL_REVIEW, request = inInbox(item);
      const show = () => (mail ? onOpen(item) : onSelect(item.key));
      const ask = item.needs?.kind === "approval" ? approvalText(item.needs.tool, item.needs.args, askedPage(item.needs.args)) : item.context;
      const who = agentName(item), detail = who && ask?.startsWith("Wants to ") ? `${who} w${ask.slice(1)}` : ask;
      // Bei einer Freigabe steht oben, was geschieht und womit; die Aufgabe, aus der sie kommt, darunter. Umgekehrt las man
      // „Water the plants“ und erlaubte das Löschen einer Seite (Astra, 26.12.2026, Befunde 6, 43 und 73).
      const asks = item.needs?.kind === "approval" && !!detail;
      const text = asks
        ? <BasedApprovalText title={detail} detail={item.title && item.title !== detail ? `For “${item.title}”` : undefined} wrap onOpen={show} />
        : <BasedApprovalText title={item.title} detail={detail} onOpen={show} />;
      return <li key={item.key} data-testid={mail ? "home-review-replies" : "home-row"} data-kind={item.kind} data-key={item.key}
        data-object={item.runID ? objectAttr("run", item.runID) : undefined}
        // Die ganze Zeile öffnet die Einzelheiten, nicht nur der Titel; Deny und Allow antworten nur.
        onClick={(e) => { if (!(e.target as Element).closest("button")) show(); }}>
        {/* Die Zeile zeigt weder Empfänger noch Text: Eine Mail wird deshalb in der Vorschau freigegeben. */}
        {item.needs?.kind === "approval" && writable && !request && !MAIL_TOOLS.has(item.needs.tool)
          ? <BasedApproval always={false} text={text} onAnswer={(choice) => onAnswer(item, choice !== "deny")} />
          : <BasedApproval text={text} onAnswer={() => undefined}
              action={<BasedButton label={request ? "Review in Inbox" : actionLabel(item)} ariaLabel={`${request ? "Review in Inbox" : actionLabel(item)}: ${item.title}`} onClick={request || mail ? () => onOpen(item) : show} />} />}
      </li>;
    })}</ul>
    {rest > 0 ? <span className="home-needs-more"><BasedButton label={`${rest} more`} ariaLabel={`Show ${rest} more that need you`} variant="ghost" onClick={() => setAll(true)} /></span> : null}
  </section>;
}
