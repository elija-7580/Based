// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

// Scroll belongs to a conversation in one live workspace. Don't persist anything
// to the profile. A ratio survives the reflow between the panel and full page.
type Position = { top: number; width: number; ratio: number };
const positions = new WeakMap<object, Map<string, Position>>();
function remember(owner: object, key: string, el: HTMLElement) {
  const entries = positions.get(owner) ?? new Map<string, Position>();
  if (!positions.has(owner)) positions.set(owner, entries);
  const height = el.scrollHeight - el.clientHeight;
  if (height > 0) entries.set(key, { top: el.scrollTop, width: el.clientWidth, ratio: el.scrollTop / height });
}
function restore(owner: object, key: string, el: HTMLElement) {
  const saved = positions.get(owner)?.get(key);
  if (!saved) return false;
  // Replies append below the reader while Home is open. At the same width the
  // line they were reading hasn't moved, even if the log is now twice as long.
  el.scrollTop = key.startsWith("chat:") && saved.width === el.clientWidth
    ? saved.top : saved.ratio * (el.scrollHeight - el.clientHeight);
  return true;
}

/** Project requests are newest-first, so there is no follow-to-bottom. */
export function useProjectScroll(owner: object, projectID: string, thread: RefObject<HTMLDivElement | null>, visible: boolean) {
  useLayoutEffect(() => {
    const el = thread.current;
    if (!visible || !el) return;
    const key = "project:" + projectID;
    restore(owner, key, el);
    const save = () => remember(owner, key, el);
    el.addEventListener("scroll", save);
    return () => el.removeEventListener("scroll", save);
  }, [owner, projectID, thread, visible]);
}

/** Follow a stream only while the reader stays at the end. Search hits take precedence. */
export function useChatScroll(chat: string | undefined, visible: boolean, searching: boolean, items: readonly { kind: string }[], asking = false, owner?: object) {
  const key = chat ? "chat:" + chat : undefined;
  const messages = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const follow = useRef(true);
  const top = useRef(0);
  const latest = () => {
    const el = messages.current;
    if (!el) return;
    if (owner && key) positions.get(owner)?.delete(key);
    el.scrollTop = el.scrollHeight;
    top.current = el.scrollTop;
    follow.current = true;
    setAway(false);
  };
  useLayoutEffect(() => {
    const el = messages.current;
    if (!visible || !el) return;
    const scroll = () => {
      const up = el.scrollTop < top.current;
      top.current = el.scrollTop;
      const end = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
      // The event for our own scroll can arrive after the log grew. Only scrolling up means the reader left the end.
      if (follow.current && !end && !up) return latest();
      if (owner && key) {
        if (end) positions.get(owner)?.delete(key);
        else remember(owner, key, el);
      }
      follow.current = end;
      setAway(!follow.current);
    };
    if (searching) { follow.current = false; setAway(false); }
    else if (owner && key && restore(owner, key, el)) {
      follow.current = false;
      top.current = el.scrollTop;
      setAway(true);
    } else latest();
    const observer = new ResizeObserver(() => {
      if (follow.current) latest();
      else if (el.scrollHeight <= el.clientHeight) scroll();
    });
    observer.observe(el);

    el.addEventListener("scroll", scroll);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", scroll);
    };
  }, [key, visible, owner]);
  // Your own message is always in view, wherever you were reading. Opening another chat is not sending.
  const sent = useRef({ chat, count: Infinity });
  useLayoutEffect(() => {
    const count = items.filter(i => i.kind === "user").length;
    const mine = sent.current.chat === chat && count === sent.current.count + 1;
    sent.current = { chat, count };
    if (mine && visible) latest();
  }, [items, chat]);
  // The empty log may be replaced when the first message arrives. Follow deltas even
  // when WebKit keeps the log box's size fixed and only scrollHeight changes.
  useLayoutEffect(() => {
    if (visible && !searching && follow.current) latest();
  }, [items, visible]);
  // Eine Freigabe wächst noch, wenn die Empfänger geprüft sind: Allow und Deny bleiben dabei im Bild.
  useLayoutEffect(() => {
    const el = messages.current;
    if (!visible || !asking || !el) return;
    const observer = new ResizeObserver(() => { if (follow.current) latest(); });
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [items, visible, asking]);
  /** Unter der letzten Antwort kam etwas dazu, das erst geladen wurde: im Bild halten, wenn man ohnehin am Ende las. */
  const settle = () => { if (follow.current) latest(); };
  return { messages, away, latest, settle };
}
