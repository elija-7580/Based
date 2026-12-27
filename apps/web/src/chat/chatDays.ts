// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Chat-Liste nach Tagen (Elijá 26.12.2026): Die Zeit steht einmal über der Gruppe statt unter jedem Titel.
import type { ChatInfo } from "@based/brain";

export interface ChatDay { label: string; chats: ChatInfo[] }

/** In der Reihenfolge der Liste; `now` in Millisekunden, Tagesgrenzen in Ortszeit. */
export function chatDays(chats: readonly ChatInfo[], now = Date.now()): ChatDay[] {
  const midnight = (back: number) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime(); };
  const bounds: readonly [string, number][] = [["Today", midnight(0)], ["Yesterday", midnight(1)], ["Last 7 days", midnight(7)]];
  const out: ChatDay[] = [];
  for (const c of chats) {
    const at = (c.updatedAt + 978_307_200) * 1000;
    const label = bounds.find(([, from]) => at >= from)?.[0] ?? "Earlier";
    const group = out.find((g) => g.label === label);
    if (group) group.chats.push(c); else out.push({ label, chats: [c] });
  }
  return out;
}
