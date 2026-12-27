// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { NotifyAbout } from "./NotificationOptions.js";

it("zwei schnelle Änderungen gelten beide, und ein Fehler steht da", async () => {
  const answers: { ok: () => void; fail: () => void }[] = [];
  const agents = vi.fn((_: { categories: string[] }) => new Promise<void>((ok, no) => { answers.push({ ok, fail: () => no(new Error("offline")) }); }));
  const view = mountView(<NotifyAbout client={{ agents } as unknown as StoreClient} muted={[]} />);
  const click = (label: string) => flushSync(() => view.field(label).click());
  try {
    click("Due tasks");
    click("Calendar");
    expect(agents.mock.calls.map(([q]) => q.categories)).toEqual([["tasks"], ["tasks", "calendar"]]);
    expect([view.field("Due tasks").checked, view.field("Calendar").checked]).toEqual([false, false]);
    answers[0]!.ok();
    answers[1]!.fail();
    await vi.waitFor(() => expect(view.host.querySelector("[role=alert]")?.textContent).toContain("Try again"));
    expect(view.field("Calendar").checked).toBe(true);
  } finally { view.close(); }
});
