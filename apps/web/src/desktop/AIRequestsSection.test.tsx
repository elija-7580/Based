// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { SettingsSectionProps } from "../screens/settings/registry.js";
import { later, mount, settle } from "../shell/testDom.js";
import { AIRequestsSection } from "./AIRequestsSection.js";

let ui: ReturnType<typeof mount> | undefined;
afterEach(() => { ui?.unmount(); ui = undefined; });

const request = (id: string, title: string) => ({ id, data: { kind: "request", status: "needsYou", agentID: "app", title, startedAt: 1, approval: { callID: "request", name: "trash_page", arguments: {} } } });
function show(answer: () => Promise<string>) {
  const agents = vi.fn(answer);
  const props = { client: { agents }, state: { ready: true, agents: { agents: [], runs: [request("r1", "Delete Alpha?"), request("r2", "Delete Beta?")] } } } as unknown as SettingsSectionProps;
  ui = mount(<AIRequestsSection {...props} />);
  return agents;
}

it("an answered request leaves the list and is answered once", async () => {
  const wait = later<string>();
  const agents = show(() => wait.promise);
  const allow = ui!.button("Allow: Delete Alpha?")!;
  allow.click();
  allow.click();
  await settle();
  expect(allow.disabled || allow.getAttribute("aria-disabled") === "true").toBe(true);
  wait.resolve("Allowed.");
  await vi.waitFor(() => expect(ui!.button("Allow: Delete Alpha?")).toBeUndefined());
  expect(ui!.button("Allow: Delete Beta?")).toBeDefined();
  expect(agents).toHaveBeenCalledExactlyOnceWith({ op: "answerRequest", id: "r1", ok: true });
});

it("a request whose answer could not be saved stays and can be answered again", async () => {
  const agents = show(() => Promise.reject(new Error("no")));
  ui!.press("Decline: Delete Alpha?");
  await vi.waitFor(() => expect(ui!.text()).toContain("Couldn't save the answer"));
  ui!.press("Decline: Delete Alpha?");
  expect(agents).toHaveBeenCalledTimes(2);
});
