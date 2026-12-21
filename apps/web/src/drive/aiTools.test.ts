// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { driveToolHost } from "@based/brain/drive";
import { MemoryPersistence, WorkspaceStore, type DriveSnapshot } from "@based/core";
import { expect, it, vi } from "vitest";
import { DriveHost, type DriveAction } from "../worker/drive.js";
import type { StoreClient } from "../worker/client.js";
import { driveSource } from "./aiTools.js";

it("reads the just-written file and respects trash while the UI still has the previous snapshot", async () => {
  const worker = new DriveHost(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const driveSnapshot = async () => worker.handle({ op: "snapshot" }) as DriveSnapshot;
  let cache = await driveSnapshot();
  const bytes = new TextEncoder().encode("# Offer").buffer;
  const assetGet = vi.fn(async () => ({ ok: true, bytes }));
  const client = {
    getState: () => ({ drive: cache }),
    driveSnapshot,
    drive: async (action: DriveAction) => worker.handle(action),
    assetPut: async (name: string) => ({ id: "a".repeat(64), name, size: bytes.byteLength }),
    assetGet,
  } as unknown as StoreClient;
  const host = driveToolHost(driveSource(client));
  const made = await host.call("drive_write_text", { name: "Offer.md", content: "# Offer" });
  expect(made.isError, made.text).toBe(false);
  const current = await driveSnapshot();
  const id = current.files[0]!.id;
  expect(cache.files).toHaveLength(0);
  expect((await host.call("drive_read", { id })).text).toBe("# Offer.md\n\n# Offer");

  cache = current;
  worker.handle({ op: "trash", ids: [id] });
  expect((await host.call("drive_read", { id })).isError).toBe(true);
  expect(assetGet).toHaveBeenCalledOnce();
});
