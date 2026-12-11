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

  it("Datei mit Seite: #drive-file-<id>@3 und zurück; Seite 1 steht nicht in der Adresse", () => {
    expect(driveRouteToHash({ name: "drive", file: "abc-1", page: 3 })).toBe("drive-file-abc-1@3");
    expect(driveRouteFromHash("drive-file-abc-1@3")).toEqual({ name: "drive", file: "abc-1", page: 3 });
    expect(driveRouteToHash({ name: "drive", file: "abc-1", page: 1 })).toBe("drive-file-abc-1");
    expect(driveRouteFromHash("drive-file-abc-1")).toEqual({ name: "drive", file: "abc-1" });
  });
});
