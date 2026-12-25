// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// An Stelle der iPhone-Hülle ein Mitschreiber: was die Seite beschreibt (`part`, `bars`) und was ein Tipp dort bewirkt (`act`).
import { expect, type Page } from "@playwright/test";

export interface Row { id: string; title: string; detail?: string; end?: string; tone?: string; lead?: Record<string, unknown>; actions?: { id: string; label: string; edge?: string; day?: string; choices?: { id: string; label: string; on?: boolean }[] }[] }
export interface Part { title?: string; key?: string; fields?: { label: string; value: string }[]; body?: string; rows?: Row[]; sections?: { id: string; title?: string; count?: number; open?: boolean; rows: Row[] }[]; [key: string]: unknown }
export type Client = { command(c: unknown): Promise<string>; agents(c: unknown): Promise<{ id: string }> };
export type Shell = Window & { parts: Record<string, Part | null>; bars?: { tab: string; screen?: string; back?: string; covered: boolean; ask?: string; actions: { id: string; label: string }[] }; __based: { client: Client };
  basedBars?: Record<string, (...v: unknown[]) => unknown>; basedScreens?: { act(...v: unknown[]): unknown }; webkit?: unknown; basedShell?: unknown };

export async function openShell(page: Page) {
  await page.addInitScript(() => {
    const shell = window as unknown as Shell;
    shell.parts = {};
    shell.basedShell = { screens: true };
    shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { op: string; state?: Shell["bars"]; part?: string; model?: Part | null }) => {
      if (m.op === "bars" && m.state) shell.bars = m.state;
      if (m.op === "part") shell.parts[m.part!] = m.model ?? null;
      return m.op === "menu" ? -1 : true;
    } } } };
  });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
}

export const part = (page: Page, name: string) => page.evaluate((n) => (window as unknown as Shell).parts[n], name);
export const act = (page: Page, ...values: unknown[]) => page.evaluate((v) => { void (window as unknown as Shell).basedScreens!.act(...v); }, values);
export const bars = (page: Page) => page.evaluate(() => (window as unknown as Shell).bars);
export const tab = (page: Page, id: string) => page.evaluate((to) => { (window as unknown as Shell).basedBars!["tab"]!(to); }, id);
