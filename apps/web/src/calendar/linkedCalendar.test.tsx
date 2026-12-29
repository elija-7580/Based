// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { CalDavForm } from "./caldav.js";

const store = vi.hoisted(() => ({ url: "https://based.example", add: vi.fn() }));
vi.mock("./caldavStore.js", () => ({ caldavStore: () => ({ getState: () => ({ server: { url: store.url } }), add: store.add }) }));
const linked = { name: "iCloud", server: "https://caldav.icloud.com/", login: "alias@example.org" };
const done = vi.fn();
let form: ReturnType<typeof mountView>;
beforeEach(() => {
  store.url = "https://based.example";
  store.add.mockReset();
  done.mockReset();
  form = mountView(<CalDavForm preset="other" linked={linked} onDone={done} onCancel={() => undefined} />);
});
afterEach(() => form.close());

it("starts from the mail login but uses the edited Apple ID only for CalDAV and supports retry", async () => {
  expect(form.field("Apple ID").value).toBe(linked.login);
  expect(document.activeElement).toBe(form.field("App-specific password"));
  expect(form.maybeField("Server address")).toBeNull();
  store.add.mockRejectedValueOnce(new Error("Password rejected.")).mockResolvedValueOnce({ account: { name: "iCloud" }, calendars: 2 });
  form.type("Apple ID", "apple@example.org");
  form.type("App-specific password", "rejected");
  form.press("Connect calendar");
  await vi.waitFor(() => expect(form.host.textContent).toContain("Password rejected."));
  expect(done).not.toHaveBeenCalled();
  form.type("App-specific password", "fixture");
  form.press("Connect calendar");
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith("Connected iCloud with 2 calendars."));
  expect(store.add).toHaveBeenLastCalledWith({ name: linked.name, server: linked.server, user: "apple@example.org", password: "fixture" });
});

it("reports a successful connection with no calendars separately", async () => {
  store.add.mockResolvedValueOnce({ account: { name: "iCloud" }, calendars: 0 });
  form.type("App-specific password", "fixture");
  form.press("Connect calendar");
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(expect.stringContaining("No calendars found.")));
});

it("requires reopening after the Based server changes", () => {
  form.type("App-specific password", "fixture");
  store.url = "https://other.example";
  form.press("Connect calendar");
  expect(store.add).not.toHaveBeenCalled();
  expect(form.host.textContent).toContain("reopen");
});
