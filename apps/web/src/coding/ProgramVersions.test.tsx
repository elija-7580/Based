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
  request.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(report("1.5.0")).mockRejectedValueOnce({ status: 403 });
  const view = mount(<VersionCheck target={local} />);
  try {
    expect(request).not.toHaveBeenCalled();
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
