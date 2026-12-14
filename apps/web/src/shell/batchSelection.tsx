// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton } from "@based/ui/astryx";
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { listKeyAction } from "./listKeys.js";
import { pickRange } from "./sidebarModel.js";

export function toggleRows(order: string[], selected: Set<string>, id: string, anchor?: string) {
  const next = new Set(order.filter(x => selected.has(x)));
  const range = anchor && pickRange(order, anchor, id);
  if (range?.length) for (const x of range) next.add(x);
  else if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function useBatchSelection(order: string[]) {
  const [picked, setPicked] = useState(new Set<string>());
  const [anchor, setAnchor] = useState<string>();
  const ids = order.filter(id => picked.has(id));
  const clear = () => { setPicked(new Set()); setAnchor(undefined); };
  const all = () => setPicked(new Set(order));
  const toggle = (id: string, shift = false) => {
    setPicked(old => toggleRows(order, old, id, shift ? anchor : undefined));
    if (!shift || !anchor || !order.includes(anchor)) setAnchor(id);
  };
  function row(id: string) {
    return {
      "data-list-keys": "select",
      "data-batch-id": id,
      onKeyDown(e: KeyboardEvent<HTMLElement>) {
        if (e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof HTMLElement)
          || e.target.closest("textarea,select,[contenteditable=true],input:not([type=checkbox])")) return;
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
          e.preventDefault(); e.stopPropagation(); all(); return;
        }
        const action = listKeyAction(e, order.indexOf(id), order.length);
        if (action?.kind === "toggle") toggle(id, e.shiftKey);
        else if (action?.kind === "clear" && ids.length) clear();
        else if (action?.kind === "move") {
          const target = e.currentTarget.closest("[data-batch-list]")?.querySelector<HTMLElement>(
            '[data-batch-id="' + CSS.escape(order[action.index]!) + '"] [data-pick] :is(button,input,[tabindex])');
          if (!target) return;
          target.focus();
        } else return;
        e.preventDefault();
        e.stopPropagation();
      },
    };
  }
  function check(id: string, label: string) {
    const range = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      e.stopPropagation();
      e.preventDefault();
      toggle(id, true);
    };
    const action = picked.has(id) ? "Deselect" : "Select";
    return <span data-pick="" onClickCapture={range}>
      <BasedButton label={action} ariaLabel={action + " " + label} keys="X" variant={picked.has(id) ? "secondary" : "ghost"} onClick={() => toggle(id)} />
    </span>;
  }
  const controls = order.length > 0 && <span data-list-keys="select" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); clear(); }
    if (event.key.toLowerCase() === "a" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); all(); }
  }}>
    <BasedButton label="Select all" keys="Mod+A" variant="ghost" onClick={all} />
    {ids.length > 0 && <BasedButton label={"Clear (" + ids.length + ")"} keys="Escape" variant="ghost" onClick={clear} />}
  </span>;
  return { ids, row, check, controls, clear };
}

// Tab-local, so a filter in a second window never changes the active list.
export function useListPreference(key: string, initial = "") {
  const name = "based:list:" + key;
  const [value, setValue] = useState(() => {
    try { return sessionStorage.getItem(name) ?? initial; } catch { return initial; }
  });
  return [value, (next: string) => {
    setValue(next);
    try { sessionStorage.setItem(name, next); } catch { /* private window */ }
  }] as const;
}
