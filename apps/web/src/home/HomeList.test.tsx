// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HomeItem, HomeList as List } from "@based/brain/home";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { HomeList } from "./HomeList.js";

const drawn = vi.hoisted(() => ({ rows: 0 }));
vi.mock("@based/ui/astryx", async (original) => {
  const all = await original<typeof import("@based/ui/astryx")>();
  return { ...all, BasedListRow: (p: Parameters<typeof all.BasedListRow>[0]) => { drawn.rows += 1; return all.BasedListRow(p); } };
});

it("ein neuer Stand mit gleichem Inhalt zeichnet keine Zeile, sonst nur die geänderte; der Klick trifft den neuen Stand", () => {
  const at = Date.UTC(2026, 11, 26, 9);
  const items = Array.from({ length: 20 }, (_, i) => ({ key: "task:t" + i, kind: "due", title: "Bed " + i, context: "Garden", atMs: at, pageID: "p" + i })) as unknown as HomeItem[];
  const list = { items, groups: [{ id: "today", title: "Today", items }] } as unknown as List;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const draw = (next: List, onSelect = vi.fn()) => {
    drawn.rows = 0;
    flushSync(() => root.render(<HomeList list={next} nowMs={at + 1000} selected={undefined} desktop onSelect={onSelect} onOpen={vi.fn()} />));
    return onSelect;
  };
  try {
    draw(list);
    expect(drawn.rows).toBe(20);
    draw(structuredClone(list));
    expect(drawn.rows).toBe(0);
    const next = structuredClone(list);
    next.groups[0]!.items[3]!.title = "Bed three";
    const onSelect = draw(next);
    expect(drawn.rows).toBe(1);
    const rows = host.querySelectorAll<HTMLElement>("[data-testid=home-row]");
    expect(rows[3]!.textContent).toContain("Bed three");
    flushSync(() => rows[5]!.click());
    expect(onSelect).toHaveBeenCalledWith("task:t5");
  } finally { root.unmount(); host.remove(); }
});
