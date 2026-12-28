// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { composerDraft } from "../shell/composerDraft.js";
import { keepWaiting, returnWaiting } from "./waitingDraft.js";

const field = composerDraft(JSON.stringify(["chat", "c1"]));
beforeEach(() => sessionStorage.clear());

it("puts waiting messages into the field of their chat, before what was begun there, and only once", () => {
  keepWaiting("c1", ["first", "second"]);
  field.write("begun");
  returnWaiting(false);
  expect(field.read()).toBe("first\n\nsecond\n\nbegun");
  returnWaiting(false);
  expect(field.read()).toBe("first\n\nsecond\n\nbegun");
});

it("brings nothing back that was sent or withdrawn, or that still waits in the tab this one was copied from", () => {
  keepWaiting("c1", ["first"]);
  keepWaiting("c1", []);
  returnWaiting(false);
  expect(field.read()).toBe("");
  keepWaiting("c1", ["first"]);
  returnWaiting(true);
  expect(field.read()).toBe("");
  returnWaiting(false);
  expect(field.read()).toBe("");
});
