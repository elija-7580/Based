// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { HomeItem, HomeList } from "@based/brain/home";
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

export function todayList(source: HomeList, notifications: AgentSnapshot["notifications"], replies: number,
  snoozed: ReadonlyMap<string, number>, now: number): HomeList {
  const ideas = new Map(notifications?.flatMap(n => n.data.captureIdea ? [[n.id, n.data.captureIdea] as const] : []));
  const needs: HomeItem[] = [], notes: HomeItem[] = [];
  const groups = source.groups.flatMap(group => {
    const items = group.items.filter(item => {
      if (item.canDone && (snoozed.get(item.key) ?? 0) > now) return false;
      if (item.group === "needs") { needs.push(item); return false; }
      if (item.kind !== "notification") return true;
      const idea = item.inboxIDs?.map(id => ideas.get(id)).find(Boolean);
      if (!idea || idea.status === "filed") return true;
      const status = idea.status === "failed" ? "Filing failed" : idea.status === "running" ? "Filing" : "Waiting";
      notes.push({ ...item, group: "needs", context: ["Idea", status, idea.status === "failed" && idea.reason].filter(Boolean).join(" · ") });
      return false;
    });
    return items.length ? [{ ...group, items }] : [];
  });
  if (replies) needs.push({ key: MAIL_REVIEW, kind: "notification", group: "needs", atMs: now,
    title: mailBriefLabel(replies), context: "Mail", canDone: false });
  needs.push(...notes);
  if (needs.length) groups.unshift({ id: "needs", label: "Needs you", items: needs });
  const items = groups.flatMap(g => g.items);
  return { groups, items, waiting: needs.length + items.filter(item => item.group === "overdue").length };
}

// The runner accepts subagents, routines and steps in a started plan.
export function retryableRun(snapshot: AgentSnapshot | undefined, id: string | undefined) {
  const run = id && snapshot?.runs.find(r => r.id === id)?.data;
  if (!run || (run.status !== "failed" && run.status !== "cancelled")) return false;
  if (run.planID) return snapshot?.plans?.some(p => p.id === run.planID && p.data.status === "started") === true;
  return run.kind === "subagent" || run.kind === "schedule";
}
