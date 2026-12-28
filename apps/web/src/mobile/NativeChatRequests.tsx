// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rückfragen eines Agenten unter seiner Antwort, in den Apps (im Web: chat/ChatRequests.tsx). Es gelten dieselben
// Regeln (chat/useChatRequests.ts): was gefragt ist, kommt aus dem Record, und eine Antwort gilt nur der Fassung, die in
// der Hülle zu lesen war. Welche das ist, sagt der Schlüssel, den ein Tipp mitbringt (RequestCards.swift).
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { approvalText, deletesForever } from "@based/brain/home";
import { feel } from "@based/ui/native";
import { placeOf, summaryOf, trashedPage, type Asked } from "../chat/requests.js";
import { ANSWERED, missedLine, OUTCOME, pagesHead, readOnlyLine, REFUSED, UNREAD, useChatRequests, useTrashChoice, waitingLine } from "../chat/useChatRequests.js";
import { askedPages, useApprovalDetails } from "../home/ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import { approvalSummary } from "../phone/approvalSummary.js";
import type { StoreClient } from "../worker/client.js";
import { useNativePart, type NativeApproval, type NativeAsked } from "./nativeScreens.js";

/** So viele einzelne stehen offen da, die übrigen nach einem Tipp. */
const CARDS = 3;
const openPage = (id: string) => { window.location.hash = `page-${id}`; };
const upper = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

interface Hands { answer(key: string, allow: boolean): void; open(key: string): void; tick(id: string, on: boolean): void; /** Antwortet, wenn alle beantwortet sind; `undefined`: Der Tipp gilt nicht. */ decide(key: string, allow: boolean): Promise<true> | undefined; showAll(): void; more(): void }

/** Meldet ein Modell nach oben, sobald es sich ändert, und nimmt es beim Gehen zurück. */
function useReport<T>(id: string, model: T | undefined, onModel: (id: string, model: T | undefined) => void) {
  const tell = useEffectEvent(onModel), next = model === undefined ? "" : JSON.stringify(model);
  useEffect(() => tell(id, next ? JSON.parse(next) as T : undefined), [id, next]);
  useEffect(() => () => onModel(id, undefined), [id, onModel]);
}
/** Modelle der Kinder nach Kennung; wer geht, fehlt. */
function useModels<T>() {
  const [models, setModels] = useState<Readonly<Record<string, T>>>({});
  const [put] = useState(() => (id: string, model: T | undefined) => setModels((now) => {
    if (model !== undefined) return { ...now, [id]: model };
    if (!(id in now)) return now;
    const { [id]: _, ...rest } = now;
    return rest;
  }));
  return [models, put] as const;
}

export interface TurnRequests { turn: string; ids: readonly string[]; /** Der Agent arbeitet noch. */ live: boolean }

export function NativeChatRequests({ client, page, chat, turns }: { client: StoreClient; page: string; chat: string; turns: readonly TurnRequests[] }) {
  const [models, put] = useModels<NativeAsked>(), hands = useRef(new Map<string, Hands>());
  const asked = turns.flatMap((t) => models[t.turn] ?? []), of = (turn: string) => hands.current.get(turn);
  useNativePart("asked", asked.length ? { page, chat, turns: asked } : undefined, {
    // Der Schlüssel einer Karte beginnt mit ihrer Antwort: „<Antwort>|<Rückfrage>|<Fassung>“.
    answer: (key: string, allow: boolean) => { for (const t of turns) if (key.startsWith(t.turn + "|")) of(t.turn)?.answer(key, allow); },
    open: (key: string) => { for (const t of turns) if (key.startsWith(t.turn + "|")) of(t.turn)?.open(key); },
    page: openPage, tick: (turn: string, id: string, on: boolean) => of(turn)?.tick(id, on), decide: (turn: string, key: string, allow: boolean) => of(turn)?.decide(key, allow),
    all: (turn: string) => of(turn)?.showAll(), more: (turn: string) => of(turn)?.more(),
  });
  return <>{turns.map((t) => <OneTurn key={chat + "|" + t.turn} client={client} {...t} onModel={put} hands={hands.current} />)}</>;
}

function OneTurn({ client, turn, ids, live, onModel, hands }: TurnRequests & { client: StoreClient; onModel: (id: string, model: NativeAsked | undefined) => void; hands: Map<string, Hands> }) {
  useSyncExternalStore(client.subscribe, () => client.getState().outline);
  const asked = useChatRequests(client, ids), t = useTrashChoice(asked), { found, pages, single, answered, readOnly, hold, busy, refused } = asked;
  const [cards, put] = useModels<NativeApproval>(), [open, setOpen] = useState(false), presses = useRef(new Map<string, (key: string, allow: boolean) => void>());
  const n = pages.length + single.length, decides = !live && !readOnly, unread = asked.unread && !live;
  // Bleibt nur eine übrig, steht sie selbst da.
  const shown = open || single.length <= CARDS + 1 ? single : single.slice(0, CARDS), head = pagesHead(t.rows);
  /** Worüber die Knöpfe unter der Liste entscheiden: genau diese Seiten in genau diesen Fassungen. */
  const key = JSON.stringify(t.chosen.map((r) => [r.id, r.revision]));
  const line = !n ? undefined : live ? waitingLine(n) : readOnly ? readOnlyLine(n) : undefined;
  const asks = decides ? shown.flatMap((r) => cards[r.id] ?? []) : [], total = decides ? n : 0;
  // Zählt erst, wenn die Karten dazu dastehen: Der Verlauf rückt dann nach, und beim Aufklappen bleibt die Zahl gleich.
  const [waits, setWaits] = useState(0);
  if (waits !== total && (!decides || asks.length === shown.length)) setWaits(total);
  const model: NativeAsked | undefined = !found.length && !unread || (live && !n) ? undefined : {
    id: turn, ...(line ? { line } : {}),
    outcomes: live ? [] : summaryOf(answered).map((s) => ({ id: s.status, ...(OUTCOME[s.status] ?? ANSWERED), text: s.text, ...(s.status === "failed" && s.reason ? { reason: s.reason } : {}) })),
    ...(decides && pages.length ? { pages: {
      key, ...head, rows: t.shown.map((r) => {
        const id = trashedPage(r.input)!, title = r.page?.title || "Untitled", detail = placeOf(r.page, askedPages(id, [title])[0]!.inside);
        return { id: r.id, page: id, title, ...(detail ? { detail } : {}), on: t.ticked.has(r.id) };
      }),
      ...(t.hidden ? { all: `Show all ${t.rows.length} to decide` } : {}), allow: t.allow, deny: t.deny, ...(t.status ? { status: t.status } : {}), ...(t.missed ? { missed: missedLine(t.missed) } : {}),
      ...(t.busy ? { busy: true as const } : {}), ...(t.off ? { off: true as const } : {}),
    } } : {}),
    asks, ...(waits ? { waits } : {}),
    ...(unread ? { more: "Try again" } : decides && shown.length < single.length ? { more: `Show ${single.length - shown.length} more requests` } : {}),
    ...(unread ? { error: UNREAD } : decides && refused ? { error: REFUSED } : {}),
  };
  useReport(turn, model, onModel);
  useEffect(() => {
    hands.set(turn, {
      answer: (read, allow) => { for (const press of presses.current.values()) press(read, allow); },
      open: (read) => { const r = single.find((x) => read === cardKey(turn, x)), id = r && trashedPage(r.input); if (id) openPage(id); },
      tick: (id, on) => { if (!t.busy) t.toggle(id, on); },
      // `read`: was in der Hülle angehakt zu lesen war. Hat sich seither etwas geändert, gilt der Tipp nicht.
      decide: (read, allow) => {
        if (!decides || read !== key || t.off || t.hidden) return undefined;
        feel(allow ? "success" : "light");
        return t.decide(allow).then(() => true as const);
      },
      showAll: t.showAll, more: () => { if (unread) asked.retry(); else setOpen(true); },
    });
  });
  useEffect(() => () => { hands.delete(turn); }, [hands, turn]);
  return decides ? <>{shown.map((r) => <OneAsk key={r.id + r.revision} turn={turn} ask={r} hold={hold || busy} send={asked.answerOne} onModel={put} presses={presses.current} />)}</> : null;
}

const cardKey = (turn: string, r: Asked) => [turn, r.id, r.revision].join("|");

/** Eine Rückfrage als dieselbe Karte wie auf Home und im Eingang. */
function OneAsk({ turn, ask, hold, send, onModel, presses }: { turn: string; ask: Asked; hold: boolean; send: (r: Asked, ok: boolean) => Promise<unknown>; onModel: (id: string, model: NativeApproval | undefined) => void; presses: Map<string, (key: string, allow: boolean) => void> }) {
  const [busy, setBusy] = useState(false), locked = useRef(false), key = cardKey(turn, ask), page = trashedPage(ask.input), moves = ask.tool === "trash_page";
  const { needed, envelope, failed } = useMailEnvelope(ask.tool, ask.input), checked = !needed || !!envelope;
  const input = envelope ? { from: envelope.from, to: envelope.to, ...(envelope.cc ? { cc: envelope.cc } : {}), subject: envelope.subject, text: envelope.text } : ask.input;
  const all = useApprovalDetails(input), { fields, body } = approvalSummary(ask.input, envelope), text = envelope ? body : ask.preview || body;
  const place = moves ? placeOf(ask.page, page ? askedPages(page, [""])[0]!.inside : 0) : "";
  useReport<NativeApproval>(ask.id, {
    key, who: ask.app, action: approvalText(ask.tool, ask.input).replace(/^W/, "w"), title: ask.question, fields, ...(text ? { body: text } : {}), note: moves ? place : ask.effect,
    details: [...(all.memories ? [{ label: all.memories.length === 1 ? "Memory" : "Memories", value: all.memories.join("\n") }] : []), ...all.rows.map((r) => ({ label: upper(r.label), value: r.values.join("\n") }))],
    busy, checked, decide: true, ...(hold ? { hold: true as const } : {}), ...(deletesForever(ask.tool) ? { forever: true as const } : {}), ...(needed && failed ? { error: MAIL_UNCHECKED } : {}), ...(page && ask.page?.state === "open" ? { open: "Open page" } : {}),
  }, onModel);
  useEffect(() => {
    presses.set(ask.id, (read, allow) => {
      if (read !== key || hold || locked.current || (allow && !checked)) return;
      locked.current = true;
      setBusy(true);
      // Danach liest der Chat neu: Die Karte weicht der Zeile, was daraus wurde.
      void send(ask, allow).then(() => feel(allow ? "success" : "light"), () => { feel("error"); locked.current = false; setBusy(false); });
    });
  });
  useEffect(() => () => { presses.delete(ask.id); }, [presses, ask.id]);
  return null;
}
