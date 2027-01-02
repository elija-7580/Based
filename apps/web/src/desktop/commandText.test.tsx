// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// #608: Befehle stehen in den Einstellungen in Mono, nie mit Backticks aus Markdown.
import { afterEach, expect, it, vi } from "vitest";
import { settingsRegistry, type SettingsPageID, type SettingsSectionProps } from "../screens/settings/registry.js";
import { mount, settle } from "../shell/testDom.js";
import { ConnectAIAppsDialog } from "./AIAppsSection.js";
import "./LocalServerSection.js";
import { localServer, parseNodeProbe, PLACES } from "./localServer.js";

let ui: ReturnType<typeof mount> | undefined;
afterEach(() => { ui?.unmount(); ui = undefined; vi.restoreAllMocks(); });

const commands = () => [...document.querySelectorAll('[data-testid="command"]')].map((e) => e.textContent);

async function openSection(page: SettingsPageID, id: string) {
  const ls = localServer();
  vi.spyOn(ls, "cliStatus").mockResolvedValue();
  ls.testPatch({ status: "running", enabled: true, url: "http://127.0.0.1:47822", unsaved: false, cli: { installed: false, target: undefined, message: undefined, busy: false } });
  const Section = settingsRegistry.sectionsFor(page).find((s) => s.id === id)!.component!;
  ui = mount(<Section {...({ client: { request: async () => [] }, navigate: () => undefined } as unknown as SettingsSectionProps)} />);
  await settle();
}

it("„Terminal command“ nennt den Befehl ohne Sonderzeichen", async () => {
  await openSection("sync-advanced", "computer-tools");
  expect(ui!.text()).toContain(`${PLACES.cliName} searches, reads and writes pages from Terminal.`);
  expect(ui!.text()).not.toContain("`");
  expect(commands()).toEqual([PLACES.cliName]);
});

it("die Details der AI-Apps nennen den Befehl ohne Sonderzeichen", async () => {
  await openSection("sync", "local-server");
  ui!.press("Show details for AI apps (Based MCP)");
  await settle();
  expect(ui!.text()).toContain(`Apps start ${PLACES.cliName} mcp (MCP)`);
  expect(ui!.text()).not.toContain("`");
  expect(commands()).toEqual([`${PLACES.cliName} mcp`]);
});

it("„Command line tool“ beim Verbinden einer App nennt den Befehl ohne Sonderzeichen", async () => {
  const ls = localServer();
  vi.spyOn(ls, "cliStatus").mockResolvedValue();
  ls.testPatch({ status: "running", enabled: true, url: "http://127.0.0.1:47822", cli: { installed: false, target: undefined, message: undefined, busy: false } });
  ui = mount(<ConnectAIAppsDialog open initialTarget="mac" onClose={() => {}} onOpenSync={() => {}} />);
  await settle();
  const text = document.body.textContent ?? "";
  expect(text).toContain(`Apps start ${PLACES.cliName} mcp. Install it first.`);
  expect(text).not.toContain("`");
});

it("der Hinweis auf Node.js steht ohne Backticks da, auch wo er reiner Text ist", () => {
  for (const node of [parseNodeProbe("", 1), parseNodeProbe("/usr/bin/node\nv18.0.0", 0)]) {
    expect(node.message).toContain("brew install node");
    expect(node.message).not.toContain("`");
  }
});
