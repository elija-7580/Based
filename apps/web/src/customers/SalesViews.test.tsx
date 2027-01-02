// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { SalesViews } from "./SalesViews.js";

const KEY = "based.sales.views.v1";
const west = { team: "West", owner: "Jo", period: "month" };
const east = { name: "East", team: "East", owner: "", period: "" };
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "[]") as { name: string }[];
const store = (rows: unknown) => localStorage.setItem(KEY, JSON.stringify(rows));
const show = (current = west) => mountView(<SalesViews current={current} apply={vi.fn()} />);

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

it("keeps a view that another window saved in the meantime", () => {
  const view = show();
  try {
    view.press("Save view");
    view.type("View name", "West");
    store([east]);
    view.press("Save");
    expect(stored()).toEqual([east, { name: "West", ...west }]);
    store([east, { name: "West", ...west }, { ...east, name: "Later" }]);
    view.press("Remove view");
    expect(stored().map((v) => v.name)).toEqual(["East", "Later"]);
  } finally { view.close(); }
});

it("shows a view as soon as another window saves it", () => {
  const view = show();
  try {
    expect(view.maybeButton("Remove view")).toBeUndefined();
    store([{ name: "West", ...west }]);
    flushSync(() => { window.dispatchEvent(new StorageEvent("storage", { key: KEY })); });
    expect(view.maybeButton("Remove view")).toBeDefined();
  } finally { view.close(); }
});

it("refuses a name that only differs in case", () => {
  store([east]);
  const view = show();
  try {
    view.press("Save view");
    view.type("View name", " east ");
    view.press("Save");
    expect(view.host.querySelector("[role=alert]")?.textContent).toContain("Choose a different view name.");
    expect(stored()).toEqual([east]);
  } finally { view.close(); }
});

it("hides a view with a period this version does not know, but keeps it stored", () => {
  const newer = { name: "Newer", ...west, period: "fiscal-year" };
  store([newer, { broken: true }]);
  const view = show();
  try {
    expect(view.maybeButton(/Saved view/)).toBeUndefined();
    view.press("Save view");
    view.type("View name", "Mine");
    view.press("Save");
    expect(stored()[0]).toEqual(newer);
  } finally { view.close(); }
});

it("keeps a view that another window removed and saved again with other filters", () => {
  const replaced = { ...east, name: "west" };
  store([{ name: "West", ...west }, east]);
  const view = show();
  try {
    store([east, replaced]);
    view.press("Remove view");
    expect(stored()).toEqual([east, replaced]);
    expect(view.host.querySelector("[role=alert]")?.textContent).toContain("“west” was changed in another window, so it was kept.");
    // Die Anzeige folgt dem gespeicherten Stand: Zu den Filtern hier gehört keine Ansicht mehr.
    expect(view.maybeButton("Remove view")).toBeUndefined();
  } finally { view.close(); }
});

it("removes a view that another window has already removed without touching the others", () => {
  store([{ name: "West", ...west }, east]);
  const view = show();
  try {
    store([east]);
    view.press("Remove view");
    expect(stored()).toEqual([east]);
    expect(view.host.querySelector("[role=alert]")).toBeNull();
  } finally { view.close(); }
});
