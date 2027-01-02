// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import type { DealItem } from "../worker/customers.js";
import { DealProject } from "./DealProject.js";

const deal = (over: Partial<DealItem> = {}): DealItem =>
  ({ rowID: "deal", pipelineID: "sales", pipelineName: "Sales", title: "Website", state: "won", probability: 1, ...over });

function open(over: Partial<DealItem> = {}, { readOnly = false, customers = vi.fn(async (): Promise<unknown> => "project") } = {}) {
  const onNavigate = vi.fn();
  const client = { customers } as unknown as StoreClient;
  return { customers, onNavigate, ...mountView(<DealProject client={client} deal={deal(over)} readOnly={readOnly} onNavigate={onNavigate} />) };
}

async function chooseKickoff(view: ReturnType<typeof open>) {
  view.press(/^Project template/);
  await vi.waitFor(() => {
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent?.includes("Client kickoff"));
    if (!item) throw new Error("No kickoff template");
    flushSync(() => item.click());
  });
}

it.each([false, true])("opens the project a deal already has (read-only: %s)", (readOnly) => {
  const view = open({ projectID: "p1" }, { readOnly });
  try {
    expect(view.maybeButton("Start project")).toBeUndefined();
    view.press("Open project");
    expect(view.onNavigate).toHaveBeenCalledExactlyOnceWith({ name: "project", id: "p1" });
    expect(view.customers).not.toHaveBeenCalled();
  } finally { view.close(); }
});

it("offers nothing to start in a read-only workspace", () => {
  const view = open({}, { readOnly: true });
  try { expect(view.host.textContent).toBe(""); } finally { view.close(); }
});

it("creates a blank project without a follow-up", async () => {
  const view = open();
  try {
    view.press("Start project");
    view.type("Project name", "Website relaunch");
    view.press("Create project");
    await vi.waitFor(() => expect(view.onNavigate).toHaveBeenCalledWith({ name: "project", id: "project" }));
    expect(view.customers).toHaveBeenCalledExactlyOnceWith({ op: "handoffDeal", rowID: "deal", name: "Website relaunch" });
  } finally { view.close(); }
});

it("names a date that does not exist before anything is created, then sends the calendar day", async () => {
  const view = open();
  try {
    view.press("Start project");
    await chooseKickoff(view);
    expect(view.maybeButton("Create project")?.disabled).toBe(true);
    view.type("Follow-up date", "2027-02-30");
    expect(view.host.textContent).toContain("Enter a valid date (YYYY-MM-DD).");
    expect(view.customers).not.toHaveBeenCalled();
    view.type("Follow-up date", "2027-02-28");
    expect(view.host.textContent).not.toContain("Enter a valid date");
    view.press("Create project");
    await vi.waitFor(() => expect(view.customers).toHaveBeenCalledExactlyOnceWith({ op: "handoffDeal", rowID: "deal", name: "Website", kickoffDay: "2027-02-28" }));
  } finally { view.close(); }
});

it("keeps the form and its text when the project could not be created", async () => {
  const view = open({}, { customers: vi.fn(async (): Promise<unknown> => { throw new Error("Restore the linked project first."); }) });
  try {
    view.press("Start project");
    view.type("Project name", "Relaunch");
    view.press("Create project");
    await vi.waitFor(() => expect(view.host.querySelector("[role=alert]")?.textContent).toContain("Restore the linked project first."));
    expect(view.field("Project name").value).toBe("Relaunch");
    expect(view.onNavigate).not.toHaveBeenCalled();
  } finally { view.close(); }
});
