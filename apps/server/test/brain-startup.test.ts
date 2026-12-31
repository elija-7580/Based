// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

// A test runner can load cyclic dependencies in a different order than a cold Node process.
it("loads brain from the server with the original GitHub row ID in a fresh process", () => {
  const script = `
    import { derivedID } from "@based/core";
    import { PAGE_COMMENT_TYPE, githubIssueRowID } from "@based/brain";
    const stable = githubIssueRowID("work", "Studio/Site", 1) === derivedID("github-issue-row", "work", "studio/site", "1");
    console.log(PAGE_COMMENT_TYPE, stable);
  `;
  const result = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 30_000,
  });
  expect(result.trim()).toBe("pageComment true");
}, 35_000);
