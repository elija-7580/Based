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

/** This close to the end still counts as reading the newest line. */
const NEAR_END = 24;
const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_END;
/** The visible part of the log, as last seen: our own jump, a reported scroll or a new size at the end. */
type Edges = { top: number; bottom: number };
const edges = (el: HTMLElement): Edges => {
  // WebKit reports a place past the end while the log bounces back. That isn't scrolling up either.
  const top = Math.min(el.scrollTop, el.scrollHeight - el.clientHeight);
  return { top, bottom: top + el.clientHeight };
};
/**
 * Did the reader leave the end by scrolling up? Asks the log itself, because the scroll event only comes with the next
 * frame. New content moves neither edge and a box that changes its height just one of them. Less than 1 px is rounding.
 */
const scrolledUp = (el: HTMLElement, seen: Edges) => {
  const now = edges(el);
  return !atEnd(el) && now.top < seen.top - 1 && now.bottom < seen.bottom - 1;
};

/** Follow a stream only while the reader stays at the end. Search hits take precedence. */
export function useChatScroll(chat: string | undefined, visible: boolean, searching: boolean, items: readonly { kind: string }[], asking = false, owner?: object) {
  const key = chat ? "chat:" + chat : undefined;
  const messages = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const follow = useRef(true);
  const seen = useRef<Edges>({ top: 0, bottom: 0 });
  /** Go to the end and follow from there, wherever the reader is. Only for their own action or a conversation that opens. */
  const latest = () => {
    const el = messages.current;
    if (!el) return;
    if (owner && key) positions.get(owner)?.delete(key);
    el.scrollTop = el.scrollHeight;
    seen.current = edges(el);
    follow.current = true;
    setAway(false);
  };
  /**
   * Something arrived or changed its size: keep the end in view if that is where the reader is. They may have scrolled up
   * already while the event is still to come. Jumping now would take their place away, and the event would find the end (#1065).
   */
  const settle = () => {
    const el = messages.current;
    if (!el || !follow.current) return;
    if (!scrolledUp(el, seen.current)) return latest();
    follow.current = false;
    setAway(true);
  };
  useLayoutEffect(() => {
    const el = messages.current;
    if (!visible || !el) return;
    const scroll = () => {
      const end = atEnd(el);
      // The event for our own scroll can arrive after the log grew. Only scrolling up means the reader left the end.
      if (follow.current && !end && !scrolledUp(el, seen.current)) return latest();
      seen.current = edges(el);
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
      seen.current = edges(el);
      setAway(true);
    } else latest();
    const observer = new ResizeObserver(() => {
      if (follow.current) settle();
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
    if (visible && !searching) settle();
  }, [items, visible]);
  // Eine Freigabe wächst noch, wenn die Empfänger geprüft sind: Allow und Deny bleiben dabei im Bild.
  useLayoutEffect(() => {
    const el = messages.current;
    if (!visible || !el) return;
    const observer = new ResizeObserver(() => {
      if (asking) settle();
      // Shorter content takes the end up with it. Note that now: if it grows again before the scroll event, nobody scrolled.
      else if (follow.current && atEnd(el)) seen.current = edges(el);
    });
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [items, visible, asking]);
  // `settle`: Unter der letzten Antwort kam etwas dazu, das erst geladen wurde. Im Bild halten, wenn man ohnehin am Ende las.
  return { messages, away, latest, settle };
}
