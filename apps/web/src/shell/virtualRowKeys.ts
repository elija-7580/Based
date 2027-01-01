// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { overlayOpen } from "./areaKeys.js";
import { ActivePane } from "./areaSidebar.js";
import { areaKeysApply, idleFocus } from "./idleFocus.js";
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
  const activePane = useContext(ActivePane);
  const [pending, setPending] = useState<{ index: number; id: string; origin: HTMLElement }>();
  const lastIndex = useRef(-1);
  const current = pending && pending.id === rows[pending.index]?.id ? pending : undefined;
  useLayoutEffect(() => {
    if (!pending) return;
    if (!current) { setPending(undefined); return; }
    const cancel = () => setPending(undefined);
    current.origin.addEventListener("blur", cancel);
    return () => current.origin.removeEventListener("blur", cancel);
  }, [pending, current]);
  // The area's heading sits in the shell's topbar, outside the list. Both share the panel, so the panel listens.
  const root = useRef<HTMLDivElement>(null);
  const focusRow = (targetIndex: number, list: HTMLElement, panel: HTMLElement) => {
    if (rows.length === 0) return false;
    const clamped = Math.max(0, Math.min(rows.length - 1, targetIndex));
    lastIndex.current = clamped;
    const row = list.querySelector<HTMLElement>(`[data-row-key-index="${clamped}"]`);
    if (row) { setPending(undefined); row.focus(); return true; }
    // A row about to leave the virtual window cannot retain focus. Park it on
    // the area's heading until the target mounts, unless the user moved away.
    const origin = panel.querySelector<HTMLElement>("[data-route-focus]");
    if (!origin) return false;
    origin.focus({ preventScroll: true });
    setPending({ index: clamped, id: rows[clamped]!.id, origin });
    return true;
  };
  const onKeyDown = (e: KeyboardEvent, list: HTMLElement, panel: HTMLElement) => {
    const target = e.target;
    if (e.isComposing || !(target instanceof HTMLElement)) return;
    if (target instanceof HTMLInputElement && target.type === "search" && panel.contains(target)) {
      if (e.key === "Escape" || e.key === "ArrowDown") {
        const at = lastIndex.current >= 0 ? Math.min(lastIndex.current, rows.length - 1) : 0;
        if (focusRow(at, list, panel)) { e.preventDefault(); e.stopPropagation(); }
        else if (e.key === "Escape") target.blur();
      }
      return;
    }
    if (e.defaultPrevented) return;
    const onRow = list.contains(target) && target.matches("[data-row-key-index]");
    const onRouteFocus = target.matches("[data-route-focus]");
    const onPanelAmbient = !onRow && !onRouteFocus && !overlayOpen() && !document.documentElement.dataset.chord
      && (idleFocus(target) || (panel.contains(target) && areaKeysApply(target) && !target.closest("[role=menu], [role=listbox], [role=tablist], [role=radiogroup]")));
    if (!onRow && !onRouteFocus && !onPanelAmbient) return;
    const index = onRow ? Number(target.dataset.rowKeyIndex ?? -1) : -1;
    const action = listKeyAction(e, index, rows.length);
    if (!action || action.kind === "done") return;
    if (action.kind === "open" && !action.beside) return; // The button owns Enter.
    e.preventDefault();
    e.stopPropagation();
    if (action.kind === "move") {
      const next = !onRow && lastIndex.current >= 0 && lastIndex.current < rows.length && (e.key === "j" || e.key === "ArrowDown" || e.key === "k" || e.key === "ArrowUp")
        ? lastIndex.current
        : action.index;
      focusRow(next, list, panel);
    } else if (action.kind === "open") asSplit(() => open(index));
    else if (action.kind === "toggle") select(index, e.shiftKey);
    else clear();
  };
  const handler = useRef(onKeyDown);
  useLayoutEffect(() => { handler.current = onKeyDown; });
  useEffect(() => {
    const list = root.current, panel = list?.closest<HTMLElement>(".panel") ?? list;
    if (!list || !panel) return;
    const remember = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && list.contains(t) && t.matches("[data-row-key-index]")) {
        lastIndex.current = Number(t.dataset.rowKeyIndex ?? -1);
      }
    };
    const listen = (e: KeyboardEvent) => handler.current(e, list, panel);
    const listenWin = (e: KeyboardEvent) => {
      if (!activePane || panel.contains(e.target as Node)) return;
      const otherPanel = e.target instanceof Element ? e.target.closest(".panel") : null;
      if (otherPanel && otherPanel !== panel) return;
      handler.current(e, list, panel);
    };
    list.addEventListener("focusin", remember);
    panel.addEventListener("keydown", listen);
    window.addEventListener("keydown", listenWin);
    return () => {
      list.removeEventListener("focusin", remember);
      panel.removeEventListener("keydown", listen);
      window.removeEventListener("keydown", listenWin);
    };
  }, [activePane]);
  return {
    root, revealIndex: current?.index ?? -1,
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
