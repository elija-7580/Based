// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { githubLink } from "./githubLink.js";
import { isAllowedExternal } from "../shell/support.js";

test("only canonical public GitHub links can leave the app", () => {
  const link = "https://github.com/example/my-app/pull/35";
  expect(githubLink("Read [this](" + link + "/files?token=private#id)")?.url).toBe(link);
  expect(githubLink("https://github.com/example/my-app/issues/25")?.pull).toBe(false);
  expect(isAllowedExternal(link)).toBe(true);
  for (const url of ["https://github.com/example/../pull/3", "https://github.com@fake.test/example/app/issues/1", "http://github.com/a/b/issues/1", link + "?key=x", link + "text"]) {
    expect(isAllowedExternal(url)).toBe(false);
  }
});
