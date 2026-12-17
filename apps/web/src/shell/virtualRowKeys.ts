// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useState, type KeyboardEvent } from "react";
import { listKeyAction } from "./listKeys.js";
import { asSplit } from "./newTabIntent.js";

interface Options {
  rows: readonly { id: string }[];
  open(index: number): void;
  select(index: number, range: boolean): void;
  clear(): void;
}

/** Move real focus, including when Home or End must first bring a virtual row into the DOM. */
export function useVirtualRowKeys({ rows, open, select, clear }: Options) {
  const [pending, setPending] = useState<{ index: number; id: string; origin: HTMLElement }>();
  const current = pending && pending.id === rows[pending.index]?.id ? pending : undefined;
  useLayoutEffect(() => {
    if (!pending) return;
    if (!current) { setPending(undefined); return; }
    const cancel = () => setPending(undefined);
    current.origin.addEventListener("blur", cancel);
    return () => current.origin.removeEventListener("blur", cancel);
  }, [pending, current]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target;
    if (e.defaultPrevented || e.nativeEvent.isComposing || !(target instanceof HTMLElement)
      || !target.matches("[data-route-focus], [data-row-key-index]") || !e.currentTarget.contains(target)) return;
    const index = Number(target.dataset.rowKeyIndex ?? -1);
    const action = listKeyAction(e, index, rows.length);
    if (!action || action.kind === "done") return;
    if (action.kind === "open" && !action.beside) return; // The button owns Enter.
    e.preventDefault();
    e.stopPropagation();
    if (action.kind === "move") {
      const row = e.currentTarget.querySelector<HTMLElement>(`[data-row-key-index="${action.index}"]`);
      if (row) { setPending(undefined); row.focus(); }
      else {
        // A row about to leave the virtual window cannot retain focus. Park it on
        // this list's heading until the target mounts, unless the user moved away.
        const origin = e.currentTarget.querySelector<HTMLElement>("[data-route-focus]");
        if (!origin) return;
        origin.focus({ preventScroll: true });
        setPending({ index: action.index, id: rows[action.index]!.id, origin });
      }
    } else if (action.kind === "open") asSplit(() => open(index));
    else if (action.kind === "toggle") select(index, e.shiftKey);
    else clear();
  };
  return {
    onKeyDown, revealIndex: current?.index ?? -1,
    titleProps: (i: number) => ({
      "data-row-key-index": i, "data-list-keys": "open beside select",
      ref: current && i === current.index ? (el: HTMLButtonElement | null) => {
        if (!el) return;
        if (document.activeElement === current.origin) el.focus({ preventScroll: true });
        setPending(undefined);
      } : undefined,
    }),
  };
}
