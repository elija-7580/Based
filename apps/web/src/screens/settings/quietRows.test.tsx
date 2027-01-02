// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Kurze Zeilen verlieren nichts: Was einen Server braucht, führt hin; was abweicht oder schützt, steht da.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { brainSettings } from "../../brain/settings.js";
import { IdeaFiling } from "../../desktop/IdeaFiling.js";
import { NotifyDevice } from "../../inbox/NotificationOptions.js";
import { TriageSettings } from "../../inbox/TriageSettings.js";
import { TranscriptionSetup } from "../../meeting/TranscriptionSetup.js";
import { aiSetting } from "../../shell/ai.js";
import { diagnosticsLog } from "../../shell/diagnostics.js";
import { syncConfig } from "../../shell/storage.js";
import { mount, settle } from "../../shell/testDom.js";
import type { ShellState, StoreClient } from "../../worker/client.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { AccountGroup } from "./AccountGroup.js";
import { OverviewSection } from "./diagnostics.js";
import { settingsRegistry, type SettingsSectionProps } from "./registry.js";
import "../../brain/BrainSettings.js";

let ui: ReturnType<typeof mount> | undefined;
let server: SyncConfig | undefined;
beforeEach(() => {
  server = undefined;
  vi.spyOn(syncConfig, "get").mockImplementation(() => server);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
});
afterEach(() => { ui?.unmount(); ui = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); window.location.hash = ""; });

const state = { status: { state: "local", persistent: true } } as unknown as ShellState;
const client = { getState: () => state, subscribe: () => () => {} } as unknown as StoreClient;

it.each([
  ["filing", () => <IdeaFiling client={client} />],
  ["Inbox summaries", () => <TriageSettings client={client} state={state} />],
  ["transcription", () => <TranscriptionSetup />],
])("%s without a server leads to Sync & server", async (_, draw) => {
  ui = mount(draw());
  await vi.waitFor(() => expect(ui!.button("Open Sync & server")).toBeDefined());
  expect(ui.text()).toContain("Needs a Based server");
  ui.press("Open Sync & server");
  expect(window.location.hash).toBe("#prefs-sync");
});

it("with a server filing is set up in place", () => {
  server = { url: "https://a.example", token: "synthetic" };
  ui = mount(<IdeaFiling client={client} />);
  expect(ui.button("Set up filing")).toBeDefined();
  expect(ui.button("Open Sync & server")).toBeUndefined();
});

it("the mail row is named Mail and says what else it sets", () => {
  ui = mount(<NotifyDevice />);
  expect(ui.host.querySelector(".settings-row, li")?.textContent).toContain("Mail");
  expect(ui.text()).toContain("Also sets the number on the app icon.");
});

it("two-step sign-in that is on can be seen without opening the menu", async () => {
  server = { url: "https://a.example", token: "bdo_synthetic" };
  const on = { value: true };
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url.endsWith("/two-factor/v1") ? Response.json({ available: true, enabled: on.value, recoveryCodes: 9 })
      : url.includes("/account/v1") ? Response.json({ configured: true, manage: true, session: true, login: "owner@example.org", recoveryCodes: 8, tokenRemote: true })
      : Response.json({}, { status: 404 })));
  ui = mount(<AccountGroup server={server} onSession={async () => {}} onSignedOut={() => {}} />);
  await vi.waitFor(() => expect(ui!.text()).toContain("owner@example.org · two-step sign-in on"));
  ui.unmount();
  on.value = false;
  ui = mount(<AccountGroup server={{ ...server }} onSession={async () => {}} onSignedOut={() => {}} />);
  await vi.waitFor(() => expect(ui!.text()).toContain("owner@example.org"));
  await settle();
  expect(ui.text()).not.toContain("two-step sign-in on");
});

it("a layout note of the browser is no error to look at, a real one is", async () => {
  const at = Date.now();
  let log = [{ at, level: "error" as const, message: "ResizeObserver loop completed with undelivered notifications." }];
  vi.spyOn(diagnosticsLog, "getSnapshot").mockImplementation(() => log);
  const props = { client, state, navigate: () => {}, appearance: {} } as unknown as SettingsSectionProps;
  ui = mount(<OverviewSection {...props} />);
  expect(ui.host.querySelector("[data-testid=diagnostics-errors]")).toBeNull();
  ui.unmount();
  log = [...log, { at, level: "error", message: "Could not open the page" }];
  ui = mount(<OverviewSection {...props} />);
  expect(ui.host.querySelector("[data-testid=diagnostics-errors]")?.textContent).toBe("1");
});

it("corrections are offered only while there are some, and forgetting them says so", () => {
  vi.spyOn(aiSetting, "get").mockReturnValue(true);
  const Skills = settingsRegistry.sectionsFor("agent-skills").find((s) => s.id === "brain-skills")!.component;
  const props = { client: { ...client, request: async () => ({}) }, state, navigate: () => {}, appearance: {} } as unknown as SettingsSectionProps;
  ui = mount(<Skills {...props} />);
  expect(ui.button("Forget corrections")).toBeUndefined();
  ui.unmount();
  brainSettings().addCorrection({ at: 1, text: "hello", added: ["a"], removed: [] } as unknown as Parameters<ReturnType<typeof brainSettings>["addCorrection"]>[0]);
  ui = mount(<Skills {...props} />);
  ui.press("Forget corrections");
  expect(ui.text()).toContain("Corrections forgotten.");
  expect(ui.button("Forget corrections")).toBeUndefined();
  expect(brainSettings().corrections()).toEqual([]);
});
