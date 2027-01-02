// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { AppsScreen } from "./AppsScreen.js";

vi.mock("../shell/areaSidebar.js", async (original) => ({ ...await original<object>(), useAreaSidebarShown: () => true }));

const app = (id: string, name: string) => ({ id, name, icon: "apps", pages: [{ id: id + "1", name: "Overview", blocks: [] }, { id: id + "2", name: "Numbers", blocks: [] }] });
let overview: { apps: unknown[]; deleted: unknown[] };
let view: ReturnType<typeof mountView>;
const asked = vi.fn(async (_: { op: string; id?: string }): Promise<unknown> => overview);
const show = async (state = "idle") => {
  view = mountView(<AppsScreen client={{ apps: asked } as unknown as StoreClient} state={{ ready: true, status: { state } } as unknown as ShellState} onNavigate={() => undefined} />);
  await vi.waitFor(() => expect(view.host.querySelector("[data-testid=apps]")?.hasAttribute("data-loaded")).toBe(true));
};
beforeEach(() => { localStorage.clear(); asked.mockClear(); vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it("ohne Apps: Titel und die Vorlagen, kein Werbesatz; nur lesend ohne Vorlagen", async () => {
  overview = { apps: [], deleted: [] };
  await show();
  const starters = () => [...view.host.querySelectorAll("[data-testid=apps-start] .backlink-title")].map((x) => x.textContent);
  expect(starters()).toEqual(["Sales", "Team", "Blank app"]);
  expect(view.host.textContent).not.toMatch(/Put your databases|Start empty|Start with/);
  view.close();
  await show("readonly");
  expect(view.host.textContent).toContain("No apps yet");
  expect(starters()).toEqual([]);
});

it("ohne Apps kein „New app“ neben den Vorlagen: N führt zur ersten; mit Apps steht es im Kopf", async () => {
  overview = { apps: [], deleted: [] };
  await show();
  expect(view.maybeButton(/^New app/)).toBeUndefined();
  view.key(document.body, { key: "n" });
  expect(document.activeElement?.textContent).toContain("Sales");
  view.close();
  overview = { apps: [app("a", "Sales")], deleted: [] };
  await show();
  expect(view.maybeButton(/^New app/)).toBeTruthy();
});

it("eine Zeile nennt nur die App; Gelöschtes sagt, was ein Klick tut", async () => {
  overview = { apps: [app("a", "Sales")], deleted: [app("b", "Old desk")] };
  await show();
  expect(view.host.querySelector("[data-testid=apps-list] .backlink")?.textContent).toBe("Sales");
  expect(view.host.textContent).not.toMatch(/1 app|Numbers/);
  expect(view.host.querySelector("[data-testid=apps-deleted] .backlink")?.textContent).toBe("Old deskRestore");
});
