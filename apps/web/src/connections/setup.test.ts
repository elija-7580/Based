// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { setupStep, setupSteps } from "./setup.js";
import { routeFromHash, routeToHash } from "../shell/router.js";

it("keeps registry accounts and offers together without granting tools model access", () => {
  for (const id of ["mail", "mail:demo"]) expect(setupStep({ group: "accounts", id })).toBe("mail");
  for (const id of ["calendar:google", "caldav:icloud"]) expect(setupStep({ group: "accounts", id })).toBe("calendar");
  expect(setupStep({ group: "models", id: "server-agent:demo" })).toBe("models");
  expect(setupStep({ group: "tools", id: "calendar:google" })).toBeUndefined();
  expect(setupSteps(false)).toEqual(["mail", "calendar"]);
  expect(setupSteps(true)).toEqual(["mail", "calendar", "models"]);
});

it("retains the regular connections route and opens optional setup explicitly", () => {
  for (const hash of ["connections", "connections/setup", "connections/welcome"]) expect(routeToHash(routeFromHash("#" + hash))).toBe(hash);
});
