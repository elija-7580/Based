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
import { registerConnectionSource, connectionSources, type ConnectionItem } from "../connections/sources.js";
import { registerSettingsSection } from "./settings/registry.js";
import { Settings } from "./Settings.js";

// Mount the real navigation with a minimal section registry, without opening any workspace services.
vi.mock("../components/Sidebar.js", () => ({ NARROW_WINDOW: "(max-width: 860px)" }));
vi.mock("./settings/AstryxKit.js", () => ({ AstryxKit: () => null }));
vi.mock("./settings/sections.js", () => ({ registerBuiltinSettings() {} }));
vi.mock("../brain/BrainSettings.js", () => ({}));
vi.mock("../connections/settingsSection.js", () => ({}));
const late = vi.hoisted(() => ({ loads: 0 }));
vi.mock("../connections/late.js", () => ({ loadConnections: async () => { late.loads += 1; } }));
vi.mock("../secrets/settingsSection.js", () => ({}));
vi.mock("../desktop/LocalServerSection.js", () => ({}));
vi.mock("../desktop/AIAppsSection.js", () => ({}));
vi.mock("../desktop/AIRequestsSection.js", () => ({}));
vi.mock("../tasks/settingsSection.js", () => ({}));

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
  let sync: "synced" | "offline" = "synced";
  const render = (page?: string) => flushSync(() => root.render(
    <Theme theme={astryxThemes.comfortable} mode="light">
      <Settings page={page} value={DEFAULT_APPEARANCE} onChange={vi.fn()} onClose={vi.fn()}
        client={{} as StoreClient} state={{ status: { state: sync } } as ShellState} onNavigate={go} />
    </Theme>,
  ));
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  try {
    render();
    expect(host.querySelector(".narrow-nav")).not.toBeNull();
    // Ruhe (elements.md v13, Punkt 15): die Liste nennt den Abgleich erst, wenn er abweicht.
    const first = host.querySelector<HTMLButtonElement>('[data-testid="settings-link-sync"] button')!;
    expect(first.textContent).not.toContain("Synced");
    sync = "offline";
    render();
    expect(first.textContent).toContain("Offline");
    sync = "synced";
    render();
    expect(host.querySelector('[data-testid="settings-link-account"]')).toBeNull();
    expect(host.querySelector('[data-testid="settings-link-people"]')).toBeNull();
    expect(host.textContent).not.toContain("Mail & calendar");
    flushSync(() => first.click());
    expect(go).toHaveBeenCalledWith({ name: "settings", page: "sync" });
    render("sync");
    expect(host.querySelector(".narrow-page")).not.toBeNull();
    // Kein erklärender Satz unter dem Titel (er bleibt nur für die Suche).
    expect(host.textContent).not.toContain("Connect a device, manage server access");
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

it("a connection that is restored later shows up in an open search without another key", async () => {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }));
  const rows: ConnectionItem[] = [], told = new Set<() => void>();
  let version = 0;
  const remove = [
    registerSettingsSection({ id: "connections", page: "connections", title: "Connections", component: () => null,
      items: () => connectionSources.items().map((i) => ({ id: i.id, label: i.name })) }),
    registerConnectionSource({ id: "test", subscribe: (fn) => { told.add(fn); return () => told.delete(fn); }, getVersion: () => version, items: () => rows, offers: () => [] }),
  ];
  try {
    flushSync(() => root.render(
      <Theme theme={astryxThemes.comfortable} mode="light">
        <Settings page="connections" value={DEFAULT_APPEARANCE} onChange={vi.fn()} onClose={vi.fn()}
          client={{} as StoreClient} state={{ status: { state: "synced" } } as unknown as ShellState} onNavigate={vi.fn()} />
      </Theme>,
    ));
    const search = host.querySelector<HTMLInputElement>("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "nextcloud");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="settings-no-results"]')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    rows.push({ id: "calendar:1", group: "calendars", name: "Nextcloud", icon: "calendar", state: "connected", actions: [] } as unknown as ConnectionItem);
    version++;
    told.forEach((fn) => fn());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="settings-results"]')?.textContent).toContain("Nextcloud"));
  } finally {
    root.unmount();
    host.remove();
    remove.forEach((off) => off());
    vi.unstubAllGlobals();
  }
});

it("#1013: when the network is back, Settings tries the connections that did not load again", () => {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }));
  const remove = registerSettingsSection({ id: "connections", page: "connections", title: "Connections", component: () => null });
  try {
    late.loads = 0;
    flushSync(() => root.render(
      <Theme theme={astryxThemes.comfortable} mode="light">
        <Settings page="connections" value={DEFAULT_APPEARANCE} onChange={vi.fn()} onClose={vi.fn()}
          client={{} as StoreClient} state={{ status: { state: "offline" } } as unknown as ShellState} onNavigate={vi.fn()} />
      </Theme>,
    ));
    expect(late.loads).toBe(1);
    dispatchEvent(new Event("online"));
    expect(late.loads).toBe(2);
    flushSync(() => root.unmount());
    dispatchEvent(new Event("online"));
    expect(late.loads).toBe(2);
  } finally {
    root.unmount();
    host.remove();
    remove();
    vi.unstubAllGlobals();
  }
});
