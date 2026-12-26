// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import { localServer } from "./localServer.js";
import { TailnetGroup, WebDevices } from "./TailnetGroup.js";

const A = { url: "https://a.example", token: "bdo_a" }, B = { url: "https://b.example", token: "bdo_b" };
let ui: ReturnType<typeof mount> | undefined;
afterEach(() => { ui?.unmount(); ui = undefined; localServer().testPatch({ status: "off", url: undefined }); vi.unstubAllGlobals(); });

function serve(answer: (url: string, init: RequestInit) => Response | undefined) {
  const request = vi.fn(async (url: string, init: RequestInit = {}) => answer(url, init) ?? Response.json({ devices: [{ id: "phone", name: "Phone", createdAt: 1 }] }));
  vi.stubGlobal("fetch", request);
  return request;
}
const sent = (request: ReturnType<typeof serve>, method: string) => request.mock.calls.filter(([, init]) => init?.method === method).map(([url]) => url);

it("a revoke question belongs to the server it was asked for", async () => {
  const request = serve(() => undefined);
  ui = mount(<WebDevices server={A} />);
  await vi.waitFor(() => expect(ui!.button("Revoke Phone")).toBeDefined());
  ui.press("Revoke Phone");
  expect(document.querySelector("dialog[open]")?.textContent).toContain("Revoke device access?");
  ui.render(<WebDevices server={B} />);
  await vi.waitFor(() => expect(ui!.button("Revoke Phone")).toBeDefined());
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(sent(request, "DELETE")).toEqual([]);
});

it("a pairing link belongs to the server that issued it", async () => {
  const request = serve((url) => url.endsWith("/pairing/start") ? Response.json({ ticket: "bdp_a" }) : undefined);
  ui = mount(<WebDevices server={A} />);
  ui.press("Add device");
  await vi.waitFor(() => expect(ui!.button("Copy link")).toBeDefined());
  ui.render(<WebDevices server={B} />);
  await settle();
  expect(ui.button("Copy link")).toBeUndefined();
  expect(ui.button("Add device")).toBeDefined();
  expect(request.mock.calls.filter(([url, init]) => url.startsWith(B.url) && String(init?.body ?? "").includes("bdp_a"))).toEqual([]);
});

it("each paired phone has its own revoke button, and a refused revoke is reported while the phone stays listed", async () => {
  let refuse = true;
  const phones = [{ id: "p1", name: "Phone", createdAt: 1 }, { id: "p2", name: "Tablet", createdAt: 1 }];
  serve((url, init) => {
    if (init.method !== "DELETE") return Response.json({ devices: phones });
    if (refuse) return Response.json({ error: "no" }, { status: 403 });
    phones.splice(0, 1);
    return Response.json({ ok: true });
  });
  localServer().testPatch({ status: "running", url: "http://127.0.0.1:1", token: "t" });
  ui = mount(<TailnetGroup />);
  await vi.waitFor(() => expect(ui!.button("Revoke Tablet")).toBeDefined());
  ui.press("Revoke Phone");
  ui.press("Revoke");
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not revoke access"));
  expect(ui.button("Revoke Phone")).toBeDefined();
  refuse = false;
  ui.press("Revoke Phone");
  ui.press("Revoke");
  await vi.waitFor(() => expect(ui!.button("Revoke Phone")).toBeUndefined());
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(ui.button("Revoke Tablet")).toBeDefined();
});

it("says so when the paired devices cannot be loaded", async () => {
  serve(() => Response.json({}, { status: 500 }));
  localServer().testPatch({ status: "running", url: "http://127.0.0.1:1", token: "t" });
  ui = mount(<TailnetGroup />);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not load devices"));
});

it("the local server reports a failed revoke; an already missing device counts as removed", async () => {
  const ls = localServer();
  await expect(ls.removeDevice("x")).rejects.toThrow("isn't running");
  ls.testPatch({ status: "running", url: "http://127.0.0.1:1", token: "t" });
  for (const status of [403, 500]) {
    serve(() => Response.json({}, { status }));
    await expect(ls.removeDevice("x")).rejects.toThrow(String(status));
    await expect(ls.devices()).rejects.toThrow(String(status));
  }
  serve(() => Response.json({}, { status: 404 }));
  await expect(ls.removeDevice("x")).resolves.toBeUndefined();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  await expect(ls.removeDevice("x")).rejects.toThrow("offline");
});
