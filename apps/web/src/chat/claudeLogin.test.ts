// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { ownClaudeSignIn } from "./ClaudeLogin.js";

it("Based Notes never offers a Claude sign-in; Based Next offers it unless the server says no", () => {
  expect(ownClaudeSignIn(undefined, "stable")).toBe(true);
  expect(ownClaudeSignIn("terminal", "stable")).toBe(true);
  expect(ownClaudeSignIn("terminal", "dev")).toBe(true);
  expect(ownClaudeSignIn(undefined, "dev")).toBe(false);
  expect(ownClaudeSignIn(undefined, "beta")).toBe(false);
});
