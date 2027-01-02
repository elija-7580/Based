// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID } from "@based/core";
import { HOME_GROUP_LABEL, type HomeItem, type HomeList } from "@based/brain/home";
import type { AgentSnapshot } from "@based/brain";
import { mailBriefLabel } from "./mailBrief.js";

export const MAIL_REVIEW = "mail:review";

// Home only. No completion or rescheduling in the underlying database.
const storageKey = "based.home.snoozed";
export function readSnoozed(): Map<string, number> {
  try {
    const values: [string, number][] = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    return new Map(values.filter(([key, until]) => typeof key === "string" && Number.isFinite(until) && until > Date.now()));
  } catch { return new Map(); }
}

export function setSnoozed(current: ReadonlyMap<string, number>, key: string, until?: number) {
  const next = new Map([...current].filter(([, expiry]) => expiry > Date.now()));
  if (until) next.set(key, until);
  else next.delete(key);
  try { sessionStorage.setItem(storageKey, JSON.stringify([...next])); } catch { /* Current view only. */ }
  return next;
}

// Hide only this version of a question. Never store its text in preferences.
export function questionKey(item: HomeItem) {
  const task = item.needs;
  if (task?.kind !== "task" || task.card.phase !== "question" || task.card.reviewSteps) return undefined;
  return "question:" + derivedID(item.key, task.taskID, JSON.stringify(task.card.question ?? item.title));
}

export function todayList(source: HomeList, notifications: AgentSnapshot["notifications"], replies: number,
  snoozed: ReadonlyMap<string, number>, now: number, hidden?: ReadonlySet<string>): HomeList {
  const ideas = new Map(notifications?.flatMap(n => n.data.captureIdea ? [[n.id, n.data.captureIdea] as const] : []));
  const review: HomeItem[] = [];
  let needs: HomeList["groups"][number] | undefined;
  const groups = source.groups.flatMap(group => {
    const items = group.items.filter(item => {
      const key = questionKey(item);
      if (key && (hidden?.has(key) || (snoozed.get(key) ?? 0) > now)) return false;
      if (item.canDone && (snoozed.get(item.key) ?? 0) > now) return false;
      if (item.kind !== "notification") return true;
      const idea = item.inboxIDs?.map(id => ideas.get(id)).find(Boolean);
      if (!idea || idea.status === "filed") return true;
      const status = idea.status === "failed" ? "Filing failed" : idea.status === "running" ? "Filing" : "Waiting";
      review.push({ ...item, group: "review", context: ["Idea", status, idea.status === "failed" && idea.reason].filter(Boolean).join(" · ") });
      return false;
    });
    if (group.id === "needs") { needs = items.length ? { ...group, items } : undefined; return []; }
    return items.length ? [{ ...group, items }] : [];
  });
  if (replies) review.unshift({ key: MAIL_REVIEW, kind: "notification", group: "review", atMs: now,
    title: mailBriefLabel(replies), context: "Mail", canDone: false });
  // Mail und Ideen warten nicht auf eine Entscheidung: „Needs you“ zählt hier wie im Eingang (25.12.2026).
  if (review.length) groups.unshift({ id: "review", label: HOME_GROUP_LABEL.review, items: review });
  if (needs) groups.unshift(needs);
  const items = groups.flatMap(g => g.items);
  return { groups, items, waiting: items.filter(item => item.group === "needs" || item.group === "overdue").length };
}

export const hasFailed = (item: HomeItem) => item.card?.state === "failed";

/**
 * Daily Home shows only the schedule on the right. Mail drafts and failed runs need an action too, so they follow the
 * decisions in "Needs you" instead of leaving the page with their groups. Every item keeps its own `group`.
 */
export function dailyNeeds(list: HomeList): HomeList {
  const waits = (item: HomeItem) => item.key === MAIL_REVIEW || hasFailed(item);
  const moved = list.items.filter((item) => item.group !== "needs" && waits(item))
    .sort((a, b) => Number(b.key === MAIL_REVIEW) - Number(a.key === MAIL_REVIEW));
  if (!moved.length) return list;
  const asks = list.groups.find((g) => g.id === "needs");
  const rest = list.groups.flatMap((g) => {
    if (g === asks) return [];
    const items = g.items.filter((item) => !moved.includes(item));
    return items.length ? [{ ...g, items }] : [];
  });
  const groups = [{ id: "needs" as const, label: HOME_GROUP_LABEL.needs, ...asks, items: [...asks?.items ?? [], ...moved] }, ...rest];
  return { groups, items: groups.flatMap((g) => g.items), waiting: list.waiting + moved.length };
}
