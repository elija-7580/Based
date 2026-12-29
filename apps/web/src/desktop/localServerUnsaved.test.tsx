// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { settingsRegistry, type SettingsSectionProps } from "../screens/settings/registry.js";
import { mount, settle } from "../shell/testDom.js";
import "./LocalServerSection.js";
import { localServer } from "./localServer.js";

it("the settings say when a change of this Mac couldn't be saved, and that the server is still stopping", async () => {
  localServer().testPatch({ status: "stopping", enabled: false, error: "Still there.", unsaved: true });
  for (const [page, id] of [["sync", "local-server"], ["sync-advanced", "computer-tools"]] as const) {
    const Section = settingsRegistry.sectionsFor(page).find((s) => s.id === id)!.component!;
    const ui = mount(<Section {...({ client: { request: async () => [] }, navigate: () => undefined } as unknown as SettingsSectionProps)} />);
    await settle();
    expect(document.querySelector('[data-testid="local-server-unsaved"]')?.textContent).toContain("couldn't save your last change");
    if (id === "local-server") expect(ui.text()).toContain("Stopping…");
    ui.unmount();
  }
});

it("E9-032: „Install…“ und „Uninstall“ gelten immer dem Ort, der dasteht", async () => {
  const ls = localServer(), at = "/Users/e/tools/based";
  const cli = (installed: boolean) => ls.testPatch({ status: "running", unsaved: false, cli: { installed, target: at, message: undefined, busy: false } });
  const install = vi.spyOn(ls, "installCli").mockResolvedValue(), uninstall = vi.spyOn(ls, "uninstallCli").mockResolvedValue();
  vi.spyOn(ls, "cliStatus").mockResolvedValue();
  const Section = settingsRegistry.sectionsFor("sync-advanced").find((s) => s.id === "computer-tools")!.component!;
  cli(false);
  const ui = mount(<Section {...({ client: { request: async () => [] }, navigate: () => undefined } as unknown as SettingsSectionProps)} />);
  await settle();
  for (const installed of [false, true, false]) {
    cli(installed);
    await settle();
    ui.press(installed ? "Uninstall" : "Install…");
  }
  expect(install.mock.calls).toEqual([[at], [at]]);
  expect(uninstall.mock.calls).toEqual([[at]]);
  ui.unmount();
});
