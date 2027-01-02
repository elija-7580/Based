// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Home am Rechner, das Erste auf der Fläche (Designsprache v13, 22.12.2026): was auf dich wartet, mit der Antwort in
// derselben Zeile. Eine Freigabe zeigt Deny und Allow (D/A), alles andere einen Knopf, der dorthin führt. Der Titel
// öffnet die Einzelheiten in der Vorschau. Ohne Wartendes steht hier nichts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { approvalText, type HomeItem } from "@based/brain/home";
import { StatusCircle } from "@based/ui";
import { BasedApproval, BasedApprovalText, BasedButton } from "@based/ui/astryx";
import { markdownPlain } from "@based/core";
import { objectAttr } from "../shell/objects.js";
import { askedPage } from "./ApprovalDetails.js";
import { hasFailed, MAIL_REVIEW, questionKey } from "./today.js";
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
  /** Der aufgeklappte Eintrag und was in seiner Zeile steht (HomePreview). */
  openKey?: string | undefined;
  detail?: ReactNode;
  onSelect: (key: string) => void;
  onDismiss?: ((item: HomeItem) => void) | undefined;
  onOpen: (item: HomeItem) => void;
  onAnswer: (item: HomeItem, allow: boolean) => Promise<unknown>;
  /** Ein gescheiterter Lauf startet gleich in der Zeile neu; ohne Rückgabe geht das nicht, und „Open“ zeigt warum. */
  retryOf?: ((item: HomeItem) => (() => void) | undefined) | undefined;
  /** Fehlt noch immer das Modell, an dem der Lauf scheiterte, steht statt „Retry“ der Weg zur Einrichtung. */
  setupOf?: ((item: HomeItem) => (() => void) | undefined) | undefined;
  /** Lauf, der gerade neu startet. */
  retrying?: string | undefined;
  /** Eine Freigabe zeigt ihre Angaben gleich in der Zeile, mit Deny und Allow am Ende; „Review“ holt eine andere an ihre Stelle. */
  first?: ((item: HomeItem) => ReactNode) | undefined;
}

function actionLabel(item: HomeItem): string {
  if (item.key === MAIL_REVIEW) return "Review";
  const card = item.needs?.kind === "task" ? item.needs.card : undefined;
  if (card?.phase === "proposal" || card?.reviewSteps) return "Review";
  if (item.needs?.kind === "approval") return "Review";
  return card?.phase === "question" ? "Answer" : "Open";
}

/** Ab so vielen gleichen Anfragen einer KI-App steht eine Zeile für alle: 56-mal „In den Papierkorb“ war eine Wand (Elijá, 26.12.2026). */
const BUNDLE = 3;

/** Fasst Anfragen derselben App mit demselben Werkzeug zusammen; alles andere bleibt einzeln und in seiner Reihenfolge. */
export function bundleRequests(items: readonly HomeItem[], bundles: (item: HomeItem) => string | undefined): { item: HomeItem; count: number }[] {
  const keys = items.map(bundles), counts = new Map<string, number>();
  for (const k of keys) if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  const seen = new Set<string>();
  return items.flatMap((item, i) => {
    const key = keys[i], count = key ? counts.get(key)! : 1;
    if (!key || count < BUNDLE) return [{ item, count: 1 }];
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ item, count }];
  });
}

export function NeedsYou({ items, writable, inInbox, agentName, openKey, detail: opened, onSelect, onOpen, onAnswer, onDismiss, first, retryOf, setupOf, retrying }: NeedsYouProps) {
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const openRow = useRef<HTMLLIElement>(null);
  useEffect(() => { openRow.current?.scrollIntoView({ block: "nearest" }); }, [openKey]);
  if (!items.length) return null;
  const rows = bundleRequests(items, (item) => (item.key !== openKey && item.needs?.kind === "approval" && inInbox(item) ? `${agentName(item)}\n${item.needs.tool}` : undefined));
  // Eine einzelne verborgene Zeile spart nichts.
  const shown = all || rows.length <= SHOWN + 1 ? rows : rows.filter((r, i) => i < SHOWN || r.item.key === openKey), rest = rows.length - shown.length;
  const readable = (r: { item: HomeItem; count: number }) => !opened && r.count === 1 && r.item.needs?.kind === "approval" ? first?.(r.item) : undefined;
  const lead = shown.find((r) => r.item.key === chosen && !!readable(r)) ?? shown.find((r) => !!readable(r));
  return <section className="home-needs" aria-labelledby="home-group-needs" data-testid="home-group" data-group="needs">
    <h2 id="home-group-needs" className="t-heading">Needs you</h2>
    <ul>{shown.map((entry) => {
      const { item, count } = entry;
      if (opened && item.key === openKey) return <li key={item.key} ref={openRow} className="home-needs-open" data-testid="home-row" data-open="" data-kind={item.kind} data-key={item.key}>{opened}</li>;
      if (entry === lead) return <li key={item.key} className="home-needs-first" data-testid="home-row" data-kind={item.kind} data-key={item.key}
        onClick={(e) => { if (!(e.target as Element).closest("button")) onSelect(item.key); }}>{readable(entry)}</li>;
      const mail = item.key === MAIL_REVIEW, request = inInbox(item);
      const show = () => (mail ? onOpen(item) : onSelect(item.key));
      // Auch ein Lauf, der nicht mehr fragen kann, nennt seine Bitte wie der Eingang, samt der Seite.
      const wish = item.needs?.kind === "approval" || item.needs?.kind === "stale" ? item.needs : undefined;
      const ask = wish?.tool ? approvalText(wish.tool, wish.args, askedPage(wish.args)) : item.context;
      const who = agentName(item), detail = who && ask?.startsWith("Wants to ") ? `${who} w${ask.slice(1)}` : ask;
      // Bei einer Freigabe steht oben, was geschieht und womit; die Aufgabe, aus der sie kommt, darunter. Umgekehrt las man
      // „Water the plants“ und erlaubte das Löschen einer Seite (Astra, 26.12.2026, Befunde 6, 43 und 73).
      const asks = item.needs?.kind === "approval" && !!detail;
      if (count > 1) return <li key={item.key} data-testid="home-row" data-kind={item.kind} data-key={item.key} data-count={count} data-one="">
        <BasedApproval text={<BasedApprovalText title={`${who ?? "An AI app"} has ${count} similar requests`} detail={detail && `For example: ${detail}`} wrap onOpen={() => onOpen(item)} />} onAnswer={() => undefined}
          action={<BasedButton label="Review in Inbox" ariaLabel={`Review ${count} requests in Inbox`} onClick={() => onOpen(item)} />} />
      </li>;
      // Keep the full original and the approval payload intact when opening details.
      const title = item.needs?.kind === "task" ? markdownPlain(item.title).trim() || item.title : item.title;
      const text = asks
        ? <BasedApprovalText title={detail} detail={item.title && item.title !== detail ? `For “${item.title}”` : undefined} wrap onOpen={show} />
        : <BasedApprovalText title={title} detail={detail} onOpen={show} />;
      const answers = item.needs?.kind === "approval" && writable && !request && !opened && !MAIL_TOOLS.has(item.needs.tool);
      const dismiss = onDismiss && questionKey(item) ? () => onDismiss(item) : undefined;
      const retry = hasFailed(item) ? retryOf?.(item) : undefined, setup = retry && setupOf?.(item);
      return <li key={item.key} data-testid={mail ? "home-review-replies" : "home-row"} data-kind={item.kind} data-key={item.key}
        // Ein Knopf allein steht auch in der schmalen Mitte neben seiner Zeile (overview.css).
        data-one={answers || dismiss ? undefined : ""}
        data-object={item.runID ? objectAttr("run", item.runID) : undefined}
        // Die ganze Zeile öffnet die Einzelheiten, nicht nur der Titel; Deny und Allow antworten nur.
        onClick={(e) => { if (!(e.target as Element).closest("button")) show(); }}>
        {/* Die Zeile zeigt weder Empfänger noch Text: Eine Mail wird deshalb in der Vorschau freigegeben. */}
        {/* Ist eine aufgeklappt, führt jede andere nur dorthin: Y und D gelten der, die man gerade liest, nie der Zeile darüber. */}
        {hasFailed(item) ? <div className="based-approval" role="group" aria-label="Failed">
          <span className="based-approval-dot" aria-hidden="true"><StatusCircle state="failed" /></span>
          <span className="based-approval-text"><BasedApprovalText title={title} detail={[who, "Failed", item.context !== "Failed" && item.context].filter(Boolean).join(" · ")} onOpen={show} /></span>
          <span className="based-approval-actions">{setup
            ? <BasedButton label="Set up a model" ariaLabel={`Set up a model: ${title}`} onClick={setup} />
            : retry
            ? <BasedButton label="Retry" ariaLabel={`Retry: ${title}`} busy={retrying === item.runID} onClick={retry} />
            : <BasedButton label="Open" ariaLabel={`Open: ${title}`} onClick={show} />}</span>
        </div>
          : answers ? <BasedApproval always={false} text={text} onAnswer={(choice) => onAnswer(item, choice !== "deny")} />
          : <BasedApproval text={text} onAnswer={() => undefined}
              action={readable(entry) ? <BasedButton label="Review" ariaLabel={`Review: ${item.title}`} onClick={() => setChosen(item.key)} /> : <>
                {dismiss && <BasedButton label="Dismiss" variant="ghost" ariaLabel={`Dismiss from Home: ${title}`} onClick={dismiss} />}
                <BasedButton label={request ? "Review in Inbox" : actionLabel(item)} ariaLabel={`${request ? "Review in Inbox" : actionLabel(item)}: ${title}`} onClick={request || mail ? () => onOpen(item) : show} /></>} />}
      </li>;
    })}</ul>
    {rest > 0 ? <span className="home-needs-more"><BasedButton label={`${rest} more`} ariaLabel={`Show ${rest} more that need you`} variant="ghost" onClick={() => setAll(true)} /></span> : null}
  </section>;
}
