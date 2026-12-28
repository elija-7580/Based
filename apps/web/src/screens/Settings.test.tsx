// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Theme } from "@astryxdesign/core/theme";
import { astryxThemes } from "../astryxTheme.js";
import { DEFAULT_APPEARANCE } from "../appearance.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { registerSettingsSection } from "./settings/registry.js";
import { Settings } from "./Settings.js";

// Mount the real navigation with a minimal section registry, without opening any workspace services.
vi.mock("../components/Sidebar.js", () => ({ NARROW_WINDOW: "(max-width: 860px)" }));
vi.mock("./settings/AstryxKit.js", () => ({ AstryxKit: () => null }));
vi.mock("./settings/sections.js", () => ({ registerBuiltinSettings() {} }));
vi.mock("../brain/BrainSettings.js", () => ({}));
vi.mock("../connections/settingsSection.js", () => ({}));
vi.mock("../secrets/settingsSection.js", () => ({}));
vi.mock("../desktop/LocalServerSection.js", () => ({}));
vi.mock("../desktop/AIAppsSection.js", () => ({}));
vi.mock("../desktop/AIRequestsSection.js", () => ({}));
vi.mock("../tasks/AgentSettingsSection.js", () => ({}));

it("opens device status through sync on a phone and keeps developer controls opt-in", () => {
  const host = document.createElement("main");
  document.body.append(host);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 860px)", media: query, addEventListener() {}, removeEventListener() {},
  }));
  const root = createRoot(host);
  const go = vi.fn();
  const sections = ["appearance", "sync", "connections", "account", "notifications", "diagnostics"];
  const remove = sections.map((page) => registerSettingsSection({
    id: page === "diagnostics" ? "diagnostics-dev" : page,
    page, title: "Section", component: () => <span>{page + " controls"}</span>,
  }));
  const render = (page?: string) => flushSync(() => root.render(
    <Theme theme={astryxThemes.comfortable} mode="light">
      <Settings page={page} value={DEFAULT_APPEARANCE} onChange={vi.fn()} onClose={vi.fn()}
        client={{} as StoreClient} state={{ status: { state: "synced" } } as ShellState} onNavigate={go} />
    </Theme>,
  ));
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  try {
    render();
    expect(host.querySelector(".narrow-nav")).not.toBeNull();
    const first = host.querySelector<HTMLButtonElement>('[data-testid="settings-link-sync"] button')!;
    expect(first.textContent).toContain("Synced");
    expect(host.querySelector('[data-testid="settings-link-account"]')).toBeNull();
    expect(host.querySelector('[data-testid="settings-link-people"]')).toBeNull();
    expect(host.textContent).toContain("Mail & calendar");
    flushSync(() => first.click());
    expect(go).toHaveBeenCalledWith({ name: "settings", page: "sync" });
    render("sync");
    expect(host.querySelector(".narrow-page")).not.toBeNull();
    flushSync(() => host.querySelector<HTMLButtonElement>('[data-testid="settings-open-account"] button')!.click());
    expect(go).toHaveBeenCalledWith({ name: "settings", page: "account" });
    render("account");
    expect(host.textContent).toContain("account controls");
    // Eine Ebene tiefer führt der Weg zurück zur Seite darüber, von dort zur Liste.
    flushSync(() => button("Sync & server")!.click());
    expect(go).toHaveBeenLastCalledWith({ name: "settings", page: "sync" });
    render("sync");
    flushSync(() => button("Settings")!.click());
    expect(go).toHaveBeenLastCalledWith({ name: "settings" });
    render("diagnostics");
    expect(host.textContent).not.toContain("diagnostics controls");
    flushSync(() => button("Show developer tools")!.click());
    expect(host.textContent).toContain("diagnostics controls");
  } finally {
    root.unmount();
    host.remove();
    remove.forEach((off) => off());
    vi.unstubAllGlobals();
  }
});
