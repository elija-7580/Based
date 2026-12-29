// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { History, routeFromHash, routeToHash } from "../shell/router.js";
import { projectTaskPlace, projectTaskRoute } from "./projectIntent.js";

it("opens the requested project beside Tasks and retains both filters through Back and Forward", () => {
  const history = new History(window, { load: () => undefined, save: () => {} });
  const page = { name: "project", id: "atlas" } as const;
  const other = { name: "tasks", at: "project/other" } as const;
  history.navigate(page);
  history.openBeside(other);
  const target = projectTaskRoute("atlas-option");
  history.navigate(target);
  expect(history.split?.left.route).toEqual({ name: "tasks", at: "project/atlas-option" });
  expect(history.split?.right.route).toEqual(other);
  history.back();
  expect(history.route).toEqual(page);
  history.forward();
  expect(history.route).toEqual(target);
  expect(history.split?.right.route).toEqual(other);
});

it("keeps the option ID and optional Gantt request on the route, never on another tab", () => {
  const optionID = "a/b ~ #2";
  for (const view of ["timeline", undefined] as const) {
    const route = projectTaskRoute(optionID, view);
    expect(routeFromHash("#" + routeToHash(route))).toEqual(route);
    expect(projectTaskPlace(route.at)).toEqual({ optionID, view });
  }
  for (const other of [undefined, "project/", "timeline/", "requests", "issues"]) expect(projectTaskPlace(other)).toBeUndefined();
});
