// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { later, mount, settle } from "../shell/testDom.js";
import { VersionCheck } from "./ProgramVersions.js";

const request = vi.hoisted(() => vi.fn());
vi.mock("./Accounts.js", () => ({ runtimeRequest: request }));

it("keeps version results bound to the requested computer, even when the first reply is late", async () => {
  const slow = later<unknown>();
  const local = { url: "local", token: "a", source: "local" as const };
  const server = { url: "remote", token: "b", source: "server" as const };
  const report = (installed: string) => ({ checkedAt: 1234, programs: [{ name: "Codex", installed, latest: "2.0.0", status: "available" }] });
  const manual = vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValueOnce(report("1.5.0")).mockRejectedValueOnce({ status: 403 });
  request.mockReset().mockImplementation((_, path) => path === "program-check" ? Promise.resolve({ enabled: false }) : manual());
  const view = mount(<VersionCheck target={local} />);
  try {
    expect(manual).not.toHaveBeenCalled();
    view.press("Check versions · This Mac");
    expect(request).toHaveBeenCalledWith(local, "program-versions", {});
    view.render(<VersionCheck target={server} />);
    view.press("Check versions · Sync server");
    await settle();
    slow.resolve(report("1.0.0"));
    await settle();
    expect(view.text()).toContain("1.5.0");
    expect(view.text()).not.toContain("1.0.0");
    view.render(<VersionCheck target={{ ...server, token: "c" }} />);
    expect(view.text()).not.toContain("1.5.0");
    view.press("Check versions · Sync server");
    await settle();
    expect(view.text()).toContain("Only the owner");
  } finally { view.unmount(); }
});

it("enables checks only for the chosen host and ignores stale opt-in responses", async () => {
  const local = { url: "local", token: "a", source: "local" as const };
  const server = { url: "remote", token: "b", source: "server" as const };
  const slow = later<unknown>();
  request.mockReset().mockResolvedValueOnce({ enabled: false })
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce({ enabled: false })
    .mockResolvedValueOnce({ enabled: true, next: 1234 })
    .mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce({ enabled: true, next: 1234 });
  const view = mount(<VersionCheck target={local} />);
  try {
    await settle();
    expect(request).toHaveBeenCalledWith(local, "program-check", undefined);
    view.press("Enable daily checks · This Mac");
    expect(request).toHaveBeenCalledWith(local, "program-check", { enabled: true });
    view.render(<VersionCheck target={server} />);
    await settle();
    slow.resolve({ enabled: true, next: 5678 });
    await settle();
    expect(view.text()).not.toContain("Next check");
    view.press("Enable daily checks · Sync server");
    await settle();
    expect(view.text()).toContain("Next check");
    view.press("Stop daily checks · Sync server");
    expect(request).toHaveBeenCalledWith(server, "program-check", { enabled: false });
    await settle();
    expect(view.text()).toContain("private program settings");
    view.press("Reload schedule · Sync server");
    await settle();
    expect(view.text()).toContain("Stop daily checks · Sync server");
  } finally { view.unmount(); }
});
