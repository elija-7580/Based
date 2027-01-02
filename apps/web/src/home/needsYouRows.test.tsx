// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { HomeItem, HomeList } from "@based/brain/home";
import { flushSync } from "react-dom";
import { mount } from "../shell/testDom.js";
import { FinishedWork } from "./DailyLayout.js";
import { NeedsYou } from "./NeedsYou.js";
import { MAIL_REVIEW } from "./today.js";

const item = (key: string, more: object) => ({ key, group: "needs", atMs: 0, title: key, canDone: false, ...more }) as unknown as HomeItem;
const flush = (el: HTMLElement) => flushSync(() => el.click());
let view: ReturnType<typeof mount> | undefined;
afterEach(() => { view?.unmount(); view = undefined; });
const show = (items: HomeItem[], more: Partial<Parameters<typeof NeedsYou>[0]> = {}) => view = mount(<NeedsYou items={items} writable inInbox={() => false} agentName={() => "Writer"}
  onSelect={vi.fn()} onOpen={vi.fn()} onAnswer={async () => undefined} {...more} />);
const row = (key: string) => view!.host.querySelector<HTMLElement>(`[data-key="${key}"]`)!;

it("a failed run says so with its reason and starts again from its row", () => {
  const retry = vi.fn(), select = vi.fn();
  const failed = (key: string, context: string) => item(key, { kind: "finished", group: "finished", runID: key, context, card: { state: "failed" } });
  show([failed("Compare prices", "The model did not answer"), failed("Read the plan", "Failed")], { retryOf: (it) => it.runID === "Compare prices" ? retry : undefined, onSelect: select });
  expect(row("Compare prices").textContent).toContain("Writer · Failed · The model did not answer");
  expect(row("Read the plan").textContent).toContain("Writer · Failed");
  expect(row("Read the plan").textContent).not.toContain("Failed · Failed");
  view!.press("Retry: Compare prices");
  expect(retry).toHaveBeenCalledOnce();
  expect(select).not.toHaveBeenCalled();
  // Without a second attempt the row leads to the reason.
  view!.press("Open: Read the plan");
  expect(select).toHaveBeenCalledWith("Read the plan");
});

it("a run that failed without a model leads to the setup until there is one", () => {
  const retry = vi.fn(), setup = vi.fn(), select = vi.fn();
  const failed = item("Compare prices", { kind: "finished", group: "finished", runID: "r", context: "No model is set up.", card: { state: "failed" } });
  show([failed], { retryOf: () => retry, setupOf: () => setup, onSelect: select });
  expect(view!.button("Retry: Compare prices")).toBeUndefined();
  view!.press("Set up a model: Compare prices");
  expect(setup).toHaveBeenCalledOnce();
  expect(select).not.toHaveBeenCalled();
  view!.unmount();
  show([failed], { retryOf: () => retry, setupOf: () => undefined });
  view!.press("Retry: Compare prices");
  expect(retry).toHaveBeenCalledOnce();
});

it("mail drafts open their review", () => {
  const open = vi.fn(), mail = item(MAIL_REVIEW, { kind: "notification", group: "review", title: "2 replies ready", context: "Mail" });
  show([mail], { onOpen: open, agentName: () => undefined });
  view!.press("Review: 2 replies ready");
  expect(open).toHaveBeenCalledWith(mail);
});

it("a run that can no longer ask still names its request, never a raw tool name", () => {
  show([item("Tidy up", { kind: "stale", context: "Wants to move a page to the Trash", needs: { kind: "stale", id: "s", runID: "r", title: "Tidy up", tool: "trash_page", args: { id: "x" } } }),
    item("Plan", { kind: "stale", context: "Closed before you answered", needs: { kind: "stale", id: "t", runID: "q", title: "Plan" } })]);
  expect(row("Tidy up").textContent).toMatch(/Writer wants to move .* to the Trash/);
  expect(row("Plan").textContent).toContain("Closed before you answered");
  expect(view!.text()).not.toContain("trash_page");
});

it("only a row with a real choice puts its buttons below the text where space is tight", () => {
  const approval = item("Publish", { kind: "approval", needs: { kind: "approval", id: "a", runID: "r", callID: "c", title: "Publish", tool: "create_page" } });
  show([approval, item("Plan", { kind: "stale", context: "Closed before you answered", needs: { kind: "stale", id: "t", runID: "q", title: "Plan" } })]);
  expect(row("Publish").hasAttribute("data-one")).toBe(false);
  expect(row("Plan").hasAttribute("data-one")).toBe(true);
});

it("finished work is one row that opens in place and leads to everything completed", () => {
  const items = Array.from({ length: 10 }, (_, i) => item("Result " + i, { group: "finished", kind: "finished", context: "Draft saved" }));
  const list = { items, waiting: 0, groups: [{ id: "finished", label: "Finished", items }] } as HomeList;
  const select = vi.fn(), history = vi.fn();
  view = mount(<FinishedWork list={list} onSelect={select} onHistory={history} />);
  const rows = () => view!.host.querySelectorAll("button");
  expect(view.text()).toBe("10+ finished");
  flush(rows()[0]!);
  expect(rows()).toHaveLength(12);
  flush(rows()[1]!);
  expect(select).toHaveBeenCalledWith("Result 0");
  flush(rows()[11]!);
  expect(history).toHaveBeenCalledOnce();
  view.render(<FinishedWork list={{ items: [], waiting: 0, groups: [] }} onSelect={select} onHistory={history} />);
  expect(view.text()).toBe("");
});
