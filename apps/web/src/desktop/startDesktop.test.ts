// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ order: [] as string[], answer: new Map<string, () => void>(), handlers: new Map<string, (e: { payload: unknown }) => void>(), autostart: 0 }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    label: "main",
    // Die Hülle antwortet erst, wenn der Test es sagt.
    listen: (event: string, fn: (e: { payload: unknown }) => void) => new Promise<() => void>((resolve) => {
      shell.order.push(event);
      shell.handlers.set(event, fn);
      shell.answer.set(event, () => resolve(() => {}));
    }),
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string) => { shell.order.push(cmd); return []; } }));
vi.mock("./localServer.js", () => ({ localServer: () => ({ autostart: async () => { shell.autostart += 1; } }) }));
import { startDesktop } from "../desktop.js";

afterEach(() => { vi.unstubAllGlobals(); });

it("meldet beim Start alle Ereignisse zugleich an und holt based://-Links erst, wenn zugehört wird", async () => {
  const events = new EventTarget();
  const strip = () => ({ setAttribute: () => {} });
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 });
  vi.stubGlobal("document", { documentElement: { dataset: {} }, createElement: strip, body: { appendChild: () => {} } });
  vi.stubGlobal("window", { innerHeight: 800, screen: { height: 1000 }, addEventListener: events.addEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events) });
  void startDesktop({ close: () => {}, count: () => 1 });

  // Keine einzige Anmeldung ist beantwortet, trotzdem sind alle unterwegs – und der lokale Server wartet nicht darauf.
  await vi.waitFor(() => expect(shell.autostart).toBe(1), { timeout: 15000 }); // die nachgeladenen Module brauchen beim ersten Mal
  expect([...shell.order].sort()).toEqual([
    "desktop://check-updates", "desktop://close-tab", "desktop://command", "desktop://install-cli", "desktop://open-link",
    "desktop://report-problem", "tauri://close-requested", "tauri://destroyed",
  ]);
  const commands: unknown[] = [];
  events.addEventListener("based:command", (e) => commands.push((e as CustomEvent).detail));
  shell.handlers.get("desktop://command")!({ payload: "newPage" });
  expect(commands).toEqual(["newPage"]);

  shell.answer.get("desktop://open-link")!();
  await vi.waitFor(() => expect(shell.order.at(-1)).toBe("take_open_links"));
}, 20000);
