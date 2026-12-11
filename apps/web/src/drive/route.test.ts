// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { driveRouteFromHash, driveRouteToHash, type DriveRoute } from "./route.js";

describe("Drive-Adressen", () => {
  it("hin und zurück", () => {
    const routes: DriveRoute[] = [{ name: "drive" }, { name: "drive", view: "trash" }, { name: "drive", view: "recent" }, { name: "drive", folder: "f-1" }, { name: "drive", file: "x-2" }];
    for (const r of routes) expect(driveRouteFromHash(driveRouteToHash(r))).toEqual(r);
    expect(driveRouteToHash({ name: "drive", folder: "a" })).toBe("drive-folder-a");
  });
  it("fremde Namen gehören nicht dazu", () => {
    expect(driveRouteFromHash("drive-")).toBeUndefined();
    expect(driveRouteFromHash("drive-file-")).toBeUndefined();
    expect(driveRouteFromHash("driveway")).toBeUndefined();
    expect(driveRouteFromHash("home")).toBeUndefined();
  });
});
