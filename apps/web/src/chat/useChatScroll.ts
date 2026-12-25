// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useRef, useState } from "react";

/** Follow a stream only while the reader stays at the end. Search hits take precedence. */
export function useChatScroll(chat: string | undefined, visible: boolean, searching: boolean, items: readonly { kind: string }[], asking = false) {
  const messages = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const follow = useRef(true);
  const at = useRef(0); // Stand nach dem letzten eigenen Rollen
  const latest = () => {
    const el = messages.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    at.current = el.scrollTop;
    follow.current = true;
    setAway(false);
  };
  useLayoutEffect(() => {
    const el = messages.current;
    if (!visible || !el) return;
    const scroll = () => {
      // Das Ereignis kommt erst im nächsten Bild. Ist der Verlauf bis dahin gewachsen, ist das Ende weiter weg, ohne dass
      // jemand gerollt hat: weg vom Ende ist nur, wer nach oben gerollt ist.
      if (follow.current && el.scrollTop >= at.current - 1 && el.scrollHeight - el.scrollTop - el.clientHeight > 24) return latest();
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
  return { messages, away, latest };
}
