// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// IPv4-Adressen in IPv6-Schreibweise (so normalisiert `new URL`) gehören zum eigenen Netz, für jeden Abruf.
import { expect, it } from "vitest";
import { fetchRemote, isPrivateAddress } from "../src/board-files.js";

it("eigenes Netz in IPv6-Schreibweise", async () => {
  for (const ip of ["::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:a00:1"]) expect(isPrivateAddress(ip), ip).toBe(true);
  await expect(fetchRemote("http://[::ffff:127.0.0.1]:9/", 1000)).rejects.toThrow(/not reachable/);
});
