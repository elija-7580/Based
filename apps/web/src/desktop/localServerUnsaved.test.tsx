// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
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
