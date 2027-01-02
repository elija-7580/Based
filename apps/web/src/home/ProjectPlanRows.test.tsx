// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { ProjectData, Rec } from "@based/brain";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import { ProjectPlanRows } from "./ProjectPlanRows.js";

const NOW = new Date(2027, 0, 2, 12).getTime();
const open = (data: Partial<ProjectData>, more: Partial<Parameters<typeof ProjectPlanRows>[0]> = {}) => {
  const update = vi.fn(async () => undefined);
  const project = { id: "p", name: "Website", data: { status: "active", ...data } } as unknown as Rec<ProjectData>;
  return { update, ...mount(<ProjectPlanRows project={project} now={NOW} writable choosingPriority={false} editingTarget={false} onEditTarget={vi.fn()} update={update} onError={vi.fn()} {...more} />) };
};

it("shows nothing until a priority or target date is set", () => {
  const page = open({});
  try { expect(page.host.textContent).toBe(""); } finally { page.unmount(); }
});

it("changes and removes the priority in place", () => {
  const page = open({ priority: "low" });
  try {
    page.press("Low");
    page.press("High");
    expect(page.update).toHaveBeenLastCalledWith({ priority: "high" });
    page.press("Low");
    page.press("Remove priority");
    expect(page.update).toHaveBeenLastCalledWith({ priority: null });
  } finally { page.unmount(); }
});

it("names a missed target and removes it", () => {
  const page = open({ targetDay: "2027-01-01" });
  try {
    expect(page.host.textContent).toContain("Overdue since Jan 1, 2027");
    page.press("Remove date");
    expect(page.update).toHaveBeenLastCalledWith({ targetDay: null });
  } finally { page.unmount(); }
});

it("keeps the field open on a date that does not exist, then saves the corrected one", async () => {
  const onEditTarget = vi.fn();
  const page = open({}, { editingTarget: true, onEditTarget });
  const enter = () => flushSync(() => { page.field("Target date")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  try {
    page.type("Target date", "2027-02-30");
    enter();
    await settle();
    expect(page.host.textContent).toContain("Enter a date like 2027-01-31.");
    expect(page.update).not.toHaveBeenCalled();
    page.type("Target date", "28.2.2027");
    enter();
    await settle();
    expect(page.update).toHaveBeenCalledExactlyOnceWith({ targetDay: "2027-02-28" });
    expect(onEditTarget).toHaveBeenLastCalledWith(false);
  } finally { page.unmount(); }
});

it("is plain text in a read-only workspace", () => {
  const page = open({ priority: "high", targetDay: "2027-01-31" }, { writable: false });
  try {
    expect(page.host.querySelector("button")).toBeNull();
    expect(page.host.textContent).toBe("PriorityHighTarget dateJan 31, 2027");
  } finally { page.unmount(); }
});
