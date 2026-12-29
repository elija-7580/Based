// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { HomeList } from "@based/brain/home";
import { dayStart } from "@based/brain/home";
import { resumePages, type RecentEntry } from "../shell/storage.js";

/** Only resume acknowledged edits. Search, page visits and failed saves don't count. */
export function continuingPages(history: readonly RecentEntry[], visibleTitle: (id: string) => string | undefined) {
  return resumePages(history).flatMap(({ id, editedAt }) => {
    if (!editedAt || !Number.isFinite(editedAt) || editedAt <= 0) return [];
    const title = visibleTitle(id)?.trim();
    return title && !/^untitled$/i.test(title) ? [{ id, editedAt, title }] : [];
  }).slice(0, 3);
}

/** Keep the greeting tied to today even while the calendar points to another day. */
export function dailySummary(list: HomeList, now: number): string {
  const count = (id: string) => list.groups.find(g => g.id === id)?.items.length ?? 0;
  const needs = count("needs");
  const start = dayStart(now), end = dayStart(now, 1);
  const due = list.items.filter(it => it.kind === "due" && it.due && !it.due.undated
    && it.due.dueMs >= start && it.due.dueMs < end).length;
  const late = count("overdue");
  const cut = (id: string) => list.groups.some(g => g.id === id && g.cut?.length) ? "+" : "";
  return [
    needs ? (needs === 1 ? "1 decision waiting" : needs + " decisions waiting") : "",
    due ? due + cut("today") + (due === 1 && !cut("today") ? " task" : " tasks") + " due today" : "",
    late ? late + cut("overdue") + " overdue" : "",
  ].filter(Boolean).join(" · ");
}
