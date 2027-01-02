// Start: ohne Token kein HTTP-Server (Exit 2), mit Token lauscht er; Optionen aus Argumenten und Umgebung.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { allowedOrigin, localAppOrigin, parseOptions, serverOrigins } from "../src/main.js";
import { health } from "../src/index.js";

const root = fileURLToPath(new URL("..", import.meta.url));
/** Die Startmeldung im Log mit dem Port, auf dem der Server wirklich lauscht. */
const LISTENING = /"message":"based-server listening".*?"port":(\d+)\D/;

function run(args: string[], env: Record<string, string> = {}) {
  const { BASED_TOKEN: _drop, ...rest } = process.env;
  void _drop;
  // Direkt node mit tsx als Loader (nicht über den tsx-Wrapper): SIGTERM erreicht so den Server selbst. Über den Wrapper
  // endete der Test unter Last gelegentlich mit 143 (Signal-Weitergabe des Wrappers), obwohl der Server sauber stoppt.
  return spawn(process.execPath, ["--import", "tsx", join(root, "src/main.ts"), ...args], {
    cwd: root,
    // altes Format, auch wenn die Suite mit BASED_PROPERTY_RECORDS=1 läuft (BSD-30; eigener Test unten)
    env: { ...rest, BASED_LOG_LEVEL: "info", BASED_PROPERTY_RECORDS: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

describe("Start", () => {
  it("meldet Sync v2", () => expect(health()).toEqual({ ok: true, protocol: 2 }));

  it("Optionen", () => {
    expect(parseOptions(["--port", "18150", "--token", "t", "--db", "x.sqlite"], { BASED_NODE: "srv2" })).toMatchObject({
      port: 18150, token: "t", db: "x.sqlite", node: "srv2", stdio: false,
    });
    expect(parseOptions([], { BASED_TOKEN: "env", BASED_PORT: "9000" })).toMatchObject({ token: "env", port: 9000 });
    expect(() => parseOptions(["--bogus"], {})).toThrow(/unknown option/);
    expect(() => parseOptions(["--port", "x"], {})).toThrow(/port/);
    expect(allowedOrigin("https://based.example.com/app")).toBe("https://based.example.com");
    expect(allowedOrigin("ftp://x")).toBeUndefined();
    // Ein Server im Netz lässt die Based-Apps zu (Mac und iPhone: tauri://localhost), dazu die eigene Adresse und
    // was BASED_ALLOWED_ORIGINS nennt – sonst nichts.
    expect(serverOrigins("https://based.example.com/x", undefined)).toEqual(["https://based.example.com", "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://127.0.0.1:54781"]);
    expect(serverOrigins(undefined, " https://web.example/ , ftp://x,,http://localhost:5173")).toEqual(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://127.0.0.1:54781", "https://web.example", "http://localhost:5173"]);
    // Die Web-App aus --web-url darf den Server ansprechen (Gäste öffnen geteilte Seiten dort); doppelt zählt einmal.
    expect(serverOrigins("https://based.example.com", "https://app.example.com", "https://app.example.com/")).toEqual(["https://based.example.com", "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://127.0.0.1:54781", "https://app.example.com"]);
    expect(serverOrigins(undefined, undefined, "https://guests.example.com/app")).toContain("https://guests.example.com");
    expect(serverOrigins(undefined, undefined, "ftp://x")).not.toContain("ftp://x");
    // BSD-251: der lokale Server lässt nur das Fenster der Desktop-App zu, nie eine fremde Website
    expect(localAppOrigin("tauri://localhost")).toBe("tauri://localhost");
    expect(localAppOrigin("http://tauri.localhost")).toBe("http://tauri.localhost");
    expect(localAppOrigin("http://localhost:1420")).toBe("http://localhost:1420");
    for (const bad of [undefined, "", "https://evil.example", "tauri://evil", "http://localhost:1420/path", "file://", "null"]) expect(localAppOrigin(bad)).toBeUndefined();
  });

  it("ohne Token: Exit-Code 2, kein Lauschen", async () => {
    const p = run(["--port", "18199"]);
    let err = "";
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    const code = await new Promise<number | null>((r) => p.on("exit", r));
    expect(code).toBe(2);
    expect(err).toContain("no token");
  }, 30_000);

  it("mit Token: lauscht, antwortet mit Auth, beendet sich auf SIGTERM", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-main-"));
    // Port 0: Das System vergibt einen freien. Ein geratener war im CI gelegentlich belegt.
    const p = run(["--port", "0", "--host", "127.0.0.1", "--db", join(dir, "based.sqlite")], { BASED_TOKEN: "main-test-token-123456" });
    // Sofort zuhören: Endet der Server schon beim Start, käme das Ereignis sonst vor dem Warten unten und der Test hinge.
    const ended = new Promise<number | null>((r) => p.on("exit", r));
    let out = "";
    p.stderr.on("data", (d: Buffer) => (out += d.toString()));
    try {
      await expect.poll(() => out, { timeout: 15_000 }).toMatch(LISTENING);
      const port = LISTENING.exec(out)![1];
      const r = await fetch(`http://127.0.0.1:${port}/sync/v2/info`, { headers: { Authorization: "Bearer main-test-token-123456" } });
      // BSD-569: eine neue Datei beginnt im neuen Format (Protokoll 3)
      expect(await r.json()).toMatchObject({ protocol: 3, seq: 0, oldestSeq: 0 });
      expect((await fetch(`http://127.0.0.1:${port}/sync/v2/info`)).status).toBe(401);
      // Logs ohne Token und ohne Inhalte.
      expect(out).not.toContain("main-test-token");
    } finally {
      p.kill("SIGTERM");
      expect(await ended, out).toBe(0);
    }
  }, 30_000);
});
