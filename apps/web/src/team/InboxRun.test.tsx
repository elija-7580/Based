// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { InboxRun } from "./InboxRun.js";

const info = vi.hoisted(() => ({ id: "r1", attempt: 2, status: "failed", retry: true, trigger: "Manual", reason: "The model did not answer." }));
vi.mock("./runReview.js", () => ({ reviewRun: () => info }));

it("offers a retry for one failed run, sends it once and says when it did not work", async () => {
  const snapshot = { agents: { notifications: [{ id: "n1", data: { runID: "r1", kind: "runFailed" } }] } };
  const agents = vi.fn(async (_action: unknown): Promise<unknown> => { throw new Error("busy"); });
  const client = { agents, subscribe: () => () => undefined, getState: () => snapshot } as unknown as StoreClient;
  const view = mount(<InboxRun client={client} notificationID="n1" writable />);
  try {
    expect(view.text()).toContain("The model did not answer.");
    view.press("Retry run");
    await settle();
    expect(agents.mock.calls).toEqual([[{ op: "retryRun", id: "r1", attempt: 2 }]]);
    expect(view.text()).toContain("Could not retry.");
    view.render(<InboxRun client={client} notificationID="n1" writable={false} />);
    expect(view.button("Retry run")).toBeUndefined();
  } finally { view.unmount(); }
});
