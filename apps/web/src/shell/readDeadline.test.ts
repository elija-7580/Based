// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "vitest";
import { readDeadline } from "./readDeadline.js";

test("hung searches fail visibly and a new read is independent", async () => {
  await expect(readDeadline(new Promise(() => {}), 1)).rejects.toThrow("timed out");
  await expect(readDeadline(Promise.resolve(["recovered"]))).resolves.toEqual(["recovered"]);
  await expect(readDeadline(Promise.reject(new Error("offline")))).rejects.toThrow("offline");
});
