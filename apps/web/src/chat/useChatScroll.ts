// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useRef, useState } from "react";

/** Follow a stream only while the reader stays at the end. Search hits take precedence. */
export function useChatScroll(chat: string | undefined, visible: boolean, searching: boolean, items: readonly unknown[]) {
  const messages = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const follow = useRef(true);
  const latest = () => {
    const el = messages.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    follow.current = true;
    setAway(false);
  };
  useLayoutEffect(() => {
    const el = messages.current;
    if (!visible || !el) return;
    const scroll = () => {
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
      setAway(!follow.current);
    };
    if (!searching) latest();
    else { follow.current = false; setAway(false); }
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
  }, [chat, visible]);
  // The empty log may be replaced when the first message arrives. Follow deltas even
  // when WebKit keeps the log box's size fixed and only scrollHeight changes.
  useLayoutEffect(() => {
    if (visible && !searching && follow.current) latest();
  }, [items, visible]);
  return { messages, away, latest };
}
