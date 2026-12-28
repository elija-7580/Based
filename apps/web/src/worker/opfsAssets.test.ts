// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, expect, it, vi } from "vitest";
import { sha256Hex } from "@based/sync";
import { openOpfsAssets } from "./opfsAssets.js";

afterEach(() => vi.unstubAllGlobals());
const source = Uint8Array.from([1, 2, 3, 4, 5]);

async function setup(limit = 2) {
  let disk = Uint8Array.of(1, 2);
  const close = vi.fn();
  const sync = {
    close, flush: vi.fn(),
    truncate: () => { disk = new Uint8Array(); },
    write: vi.fn((bytes: Uint8Array, { at }: { at: number }) => {
      if (at !== disk.length) throw new Error("non-contiguous write");
      const n = Math.min(limit, bytes.length);
      disk = Uint8Array.from([...disk, ...bytes.subarray(0, n)]);
      return n;
    }),
  };
  const handle = {
    getFile: async () => new File([disk], "asset"),
    createSyncAccessHandle: async () => sync,
  };
  const removeEntry = vi.fn(async () => { expect(close).toHaveBeenCalled(); });
  const root = { getDirectoryHandle: async () => ({ getFileHandle: async () => handle, removeEntry }) };
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => root } });
  return { store: await openOpfsAssets(), id: await sha256Hex(source), sync, removeEntry, size: () => disk.length };
}

it("re-fetches a truncated blob and finishes all partial writes", async () => {
  const { store, id, sync } = await setup();
  expect(await store.has(id)).toBe(false);
  expect(await store.get(id)).toBeUndefined();
  await store.put(id, source);
  expect(sync.write).toHaveBeenCalledTimes(3);
  expect(sync.close).toHaveBeenCalledOnce();
  expect(await store.get(id)).toEqual(source);
  expect(await store.has(id)).toBe(true);
  await expect(store.put(id, Uint8Array.of(8))).rejects.toThrow("checksum");
  expect(await store.get(id)).toEqual(source);
});

it("closes the file and never advertises a failed write as complete", async () => {
  const { store, id, sync } = await setup(0);
  await expect(store.put(id, source)).rejects.toThrow("Incomplete");
  expect(sync.close).toHaveBeenCalledOnce();
  expect(await store.has(id)).toBe(false);
});

it("gives the room back when the disk fills up halfway", async () => {
  const { store, id, sync, removeEntry, size } = await setup();
  const write = sync.write.getMockImplementation()!;
  sync.write.mockImplementationOnce(write).mockImplementation(() => { throw new Error("No space available for this operation"); });
  await expect(store.put(id, source)).rejects.toThrow("No space available");
  expect(size()).toBe(0);
  expect(removeEntry).toHaveBeenCalledWith(id);
});

it("makes its folder again when the browser deleted it", async () => {
  const { id } = await setup(9);
  const { getDirectory } = navigator.storage;
  const root = await getDirectory() as unknown as { getDirectoryHandle(): Promise<object> };
  let gone = false;
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => {
    const dir = await root.getDirectoryHandle() as { getFileHandle(): unknown }, made = !gone;
    return { ...dir, getFileHandle: () => { if (made && gone) throw new DOMException("gone", "NotFoundError"); return dir.getFileHandle(); } };
  } }) } });
  const store = await openOpfsAssets();
  gone = true;
  await store.put(id, source);
  expect(await store.get(id)).toEqual(source);
});
