// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { once } from "node:events";
import { expect, it } from "vitest";
import WebSocket from "ws";
import { allowUpgrade, httpDefaults } from "../src/http-policy.js";
import { auth, startApp } from "./helpers.js";

const web = "https://workspace.example";
it("uses exact origins for browser sockets and keeps native clients separate", () => {
  const permitted = (origin?: string) => allowUpgrade({ headers: origin === undefined ? {} : { origin } }, [web, "tauri://localhost", "http://127.0.0.1:54781"]);
  for (const origin of [undefined, web, "tauri://localhost", "http://127.0.0.1:54781"]) expect(permitted(origin)).toBe(true);
  for (const origin of ["", "null", "https://other.example", "http://workspace.example", web + ":8443"]) expect(permitted(origin)).toBe(false);
  expect(httpDefaults.insecureHTTPParser).toBe(false);
});

it("keeps the same policy for collaboration, terminal, additional listeners and shared pages", async () => {
  const app = await startApp({ allowedOrigin: web });
  try {
    const extra = await app.listenAlso(0, "127.0.0.1");
    const gate = await app.listenPublic(0);
    for (const port of [app.port, extra.port]) {
      const url = "ws://127.0.0.1:" + port;
      for (const path of ["/collab", "/coding/terminal/test"]) {
        const socket = new WebSocket(url + path, { origin: "https://other.example" });
        const status = await new Promise<number>((resolve, reject) => {
          socket.once("error", reject);
          socket.once("open", () => { socket.close(); reject(new Error("Unexpected upgrade")); });
          socket.once("unexpected-response", (_request, response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          });
        });
        expect(status).toBe(403);
      }
      const accepted = new WebSocket(url + "/collab", { origin: web });
      await once(accepted, "open");
      accepted.close();
      await once(accepted, "close");
    }
    for (const port of [app.port, extra.port, gate.port]) {
      const r = await fetch("http://127.0.0.1:" + port + "/devices", { headers: auth });
      expect(r.status).toBe(port === gate.port ? 404 : 200);
      expect(r.headers.get("cache-control")).toContain("no-store");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      await r.arrayBuffer();
    }
  } finally {
    await app.close();
  }
});
