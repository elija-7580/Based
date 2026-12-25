// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";

const children = vi.hoisted(() => [] as { output?: (line: string) => void; close?: (event: { code: number }) => void; env: Record<string, string> }[]);
vi.mock("../desktop.js", () => ({ isTauri: () => true, DESKTOP_PREVIEW: true }));
vi.mock("../shell/pairing.js", () => ({ pairingLink: vi.fn(), parsePairingLink: vi.fn() }));
vi.mock("../shell/storage.js", () => ({ secretVault: () => ({ getSecret: async () => "stored-in-vault" }) }));
vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: async () => "/preview", homeDir: async () => "/home", documentDir: async () => "/documents", appCacheDir: async () => "/caches",
  resolveResource: async (resource: string) => "/app/" + resource, join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({
  Command: {
    create: (_cmd: string, _args: string[], options: { env: Record<string, string> }) => {
      const child: (typeof children)[number] = { env: options.env };
      return {
        execute: async () => ({ code: 0, stdout: "/app/node/bin/node\nv24.0.0" }),
        stdout: { on: (_event: string, fn: (line: string) => void) => { child.output = fn; } },
        stderr: { on: () => {} },
        on: (event: string, fn: NonNullable<typeof child.close>) => { if (event === "close") child.close = fn; },
        spawn: async () => { children.push(child); return { kill: async () => {} }; },
      };
    },
  },
}));
import { localServer } from "./localServer.js";

const readyLine = 'BASED_LOCAL_READY {"url":"http://127.0.0.1:47823","pid":123}';
afterEach(async () => { await localServer().stop(); children.length = 0; vi.unstubAllGlobals(); });

it("waits for authenticated readiness and ignores close events from a previous server", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  const server = localServer();
  const running = server.autostart();
  await vi.waitFor(() => expect(children).toHaveLength(1));
  expect(server.getState().status).toBe("starting");
  const credentials = server.syncConfig();
  const first = children[0]!;
  expect(first.env).toMatchObject({ BASED_PORT: "47823", BASED_DB: "/preview/local-server.sqlite", BASED_TOKEN: "stored-in-vault", BASED_TAILNET: "0", NODE_COMPILE_CACHE: "/caches/server-code" });
  first.output?.(readyLine);
  await running;
  expect(await credentials).toEqual({ url: "http://127.0.0.1:47823", token: "stored-in-vault" });
  const restart = server.setTailnet(true);
  await vi.waitFor(() => expect(children).toHaveLength(2));
  expect(children[1]!.env.BASED_TAILNET).toBe("1");
  first.close?.({ code: 1 });
  children[1]!.output?.(readyLine);
  await restart;
  expect(server.getState().status).toBe("running");
});

it("rejects an unreachable server instead of handing invalid credentials to Mail", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
  const server = localServer();
  const running = server.setEnabled(true);
  await vi.waitFor(() => expect(children).toHaveLength(1));
  children[0]!.output?.(readyLine);
  await running;
  expect(server.getState().status).toBe("failed");
  expect(await server.syncConfig()).toBeUndefined();
});
