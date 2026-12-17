// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { openNodeDatabase } from "@based/sync/node";
import { workspaceMode } from "./workspaceMode.js";

const url = "https://workspace.invalid/";
afterEach(() => { vi.unstubAllGlobals(); });

it.each(["records", "changes"])("opens existing %s without waiting for a network probe", async table => {
  const db = openNodeDatabase(":memory:");
  const probe = vi.fn();
  vi.stubGlobal("fetch", probe);
  try {
    db.exec(`CREATE TABLE ${table} (id INTEGER); INSERT INTO ${table} VALUES (1)`);
    expect(await workspaceMode(db, url)).toEqual({});
    expect(probe).not.toHaveBeenCalled();
  } finally { db.close(); }
});

it("honours explicit formats and checks protocol compatibility for empty files", async () => {
  const db = openNodeDatabase(":memory:");
  const probe = vi.fn().mockResolvedValueOnce(Response.json({ protocol: 2 })).mockResolvedValueOnce(Response.json({ protocol: 3 })).mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", probe);
  try {
    expect(await workspaceMode(db, url, false)).toEqual({ propertyRecords: false });
    expect(await workspaceMode(db, url, true)).toEqual({ propertyRecords: true });
    expect(await workspaceMode(db)).toEqual({});
    expect(probe).not.toHaveBeenCalled();
    expect(await workspaceMode(db, url)).toEqual({ propertyRecords: false });
    expect(await workspaceMode(db, url)).toEqual({});
    expect(await workspaceMode(db, url)).toEqual({});
    expect(probe).toHaveBeenCalledTimes(3);
    expect(probe).toHaveBeenCalledWith(url + "health", expect.objectContaining({ credentials: "omit", redirect: "error" }));
  } finally { db.close(); }
});
