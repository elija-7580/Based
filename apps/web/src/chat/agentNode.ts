// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { conversationEntries, isProjectTurn, isRunFinished, TALK_KEY, toMs, type ConversationEntry, type AgentSnapshot } from "@based/brain";
import type { AgentShape } from "@based/ui/astryx";

export const unreadTalk = (agents: AgentSnapshot | undefined): string[] =>
  (agents?.notifications ?? []).filter(n => n.data.key === TALK_KEY && n.data.state === "unseen").map(n => n.id);

/** A card keeps its dispatch position even when a later turn finishes first.
 * Only the display order changes. The model still receives results in arrival order. */
export function cardOrder(entries: readonly ConversationEntry[]) {
  const at = (e: ConversationEntry) => e.kind === "background" && e.run.data.kind !== "schedule"
    ? toMs(e.run.data.startedAt) : e.at;
  // A fast handoff can share its parent's timestamp. Keep the question before its cards on every device.
  return entries.slice().sort((a, b) => at(a) - at(b) || Number(b.kind === "turn") - Number(a.kind === "turn")
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function nodeRuns(runs: AgentSnapshot["runs"]) {
  // The same folding rules as the chat. A completed lead can still have a member waiting for approval.
  return conversationEntries(runs).flatMap(entry => {
    if (entry.kind === "request") return [];
    const team = entry.kind === "background" ? entry.team : undefined;
    const status = team?.status ?? entry.run.data.status;
    const members = [entry.run, ...team?.parts ?? []];
    // AgentStore.stopRun cancels a project team via its lead, even after dispatch.
    // For other teams, never pick one of several live members on the user's behalf.
    let stop: string | undefined;
    if ((status === "running" || status === "queued") && !members.some(r => r.data.pendingEffect)) {
      const open = members.filter(r => !isRunFinished(r.data.status));
      if (open.length && isProjectTurn(entry.run.data)) stop = entry.id;
      else if (open.length === 1) stop = open[0]?.id;
    }
    return [{ id: entry.id, status, stop, members: members.map(r => r.id), background: entry.kind === "background" }];
  });
}

export function nodeActivity(jobs: ReturnType<typeof nodeRuns>, unread: boolean) {
  const active = jobs.filter(j => !isRunFinished(j.status));
  const review = active.find(j => j.status === "needsYou");
  if (review) return { state: "needs", job: review } as const;
  if (unread) return { state: "new" } as const;
  const job = active.find(j => j.status === "running" && !j.background) ?? active.find(j => j.status === "running") ?? active[0];
  return job ? { state: "running", job } as const : undefined;
}

export function nodeShape(key: string | undefined): AgentShape {
  const area = key?.split(":")[0];
  if (area === "text") return "write";
  if (area === "page" || area === "mail" || area === "calendar" || area === "tasks") return area;
  return "home";
}

// Only fixed prompts. The actual selection stays in the revocable context, never in the user's message.
export function nodeOffer(key: string | undefined) {
  if (key?.startsWith("text:")) return { label: "Make a task", icon: "tasks", shape: "tasks", text: "Make one new task from the marked text. Leave the original unchanged." } as const;
  if (key?.startsWith("page:")) return { label: "Summarize", icon: "page", shape: "write", text: "Summarize this page here in the chat. Leave the page unchanged." } as const;
  if (key?.startsWith("mail:")) return { label: "Draft reply", icon: "reply", shape: "mail", text: "Draft a reply to this mail for me to review. Do not send it." } as const;
  if (key === "calendar") return { label: "Find a time", icon: "calendar", shape: "calendar", text: "Find open times this week across my calendars. Suggest a few here without booking anything." } as const;
  if (key === "tasks") return { label: "Plan my day", icon: "tasks", shape: "calendar", text: "Plan my day around my tasks and calendar. Show the plan here without changing anything." } as const;
  if (key?.startsWith("project:")) return { label: "Next step", icon: "tasks", shape: "tasks", text: "What is the next step here?" } as const;
  if (key?.startsWith("call:")) return { label: "Summarize", icon: "page", shape: "write", text: "Summarize this meeting and list the decisions here." } as const;
}

// Home and the chat load independently. Keep the conversation mounted when it takes over the draft.
function slot() {
  let target: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => target,
    subscribe(fn: () => void) { listeners.add(fn); return () => void listeners.delete(fn); },
    mount(el: HTMLElement | null) {
      target = el;
      listeners.forEach(fn => fn());
    },
  };
}

export const homeSlot = slot();
export const homeConversation = slot();
export const homeHint = slot();
