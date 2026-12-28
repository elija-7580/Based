// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { dayStart, type HomeGroup, type HomeItem, type HomeList } from "@based/brain/home";

export function onAgendaDay(item: HomeItem, day: number): boolean {
  const end = dayStart(day, 1);
  if (item.kind === "event") return item.atMs < end && ((item.endMs ?? item.event?.endMs ?? item.atMs + 1) > day || item.atMs >= day);
  return item.kind === "due" && !!item.due && item.group !== "open" && item.due.dueMs >= day && item.due.dueMs < end;
}

/** Gruppe mit weniger Einträgen: das „+“ bleibt nur, wenn vom gewählten Tag etwas fehlt (Überfälliges hat keinen Tag). */
export function narrowed({ cut, ...g }: HomeGroup, items: HomeItem[], day: number | undefined): HomeGroup {
  const left = g.id === "overdue" || day === undefined ? cut : cut?.filter((at) => at === day);
  return { ...g, items, ...(left?.length ? { cut: left } : {}) };
}

export function agendaWindow(source: HomeList, day: number | undefined): HomeList {
  if (day === undefined) return source;
  const groups = source.groups.flatMap((g) => {
    const items = g.items.filter((it) => it.group === "needs" || it.group === "review" || it.group === "overdue" || onAgendaDay(it, day));
    return items.length ? [narrowed(g, items, day)] : [];
  });
  const items = groups.flatMap((g) => g.items);
  return { groups, items, waiting: items.filter((it) => it.group === "needs" || it.group === "overdue").length };
}
