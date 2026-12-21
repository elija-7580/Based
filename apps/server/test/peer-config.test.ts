// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { peerPinnedOnly } from "../src/peer-sync.js";

const scripts = fileURLToPath(new URL("../../../scripts/", import.meta.url));
const host = ["--host", "192.168.1.40"];
let base: string;
afterEach(() => rmSync(base, { recursive: true, force: true }));

function setup(ids = ["mac", "pc"]) {
  base = mkdtempSync(join(tmpdir(), "based-config-"));
  const path = (...parts: string[]) => join(base, ...parts);
  for (const id of ids) {
    execFileSync("bash", [join(scripts, "peer-identity.sh"), path(id), id === "mac" ? "new" : "join"], { stdio: "pipe" });
    if (id === "mac") continue;
    for (const f of ["space", "workspace.key"]) copyFileSync(path("mac", f), path(id, f));
    copyFileSync(path("mac", "public.pem"), path(id, "pin-mac.pem"));
    copyFileSync(path(id, "public.pem"), path("mac", "pin-" + id + ".pem"));
  }
  function run(id: string, ...args: string[]) {
    const result = spawnSync(process.execPath, [join(scripts, "peer-config.mjs"), "--home", path(id),
      "--device", id, "--devices", ids.join(","), "--listener", "mac", "--owner-only", ...args], { encoding: "utf8" });
    const output = result.stdout + result.stderr;
    expect(output).not.toContain("PRIVATE KEY");
    expect(output).not.toContain(readFileSync(path("mac", "workspace.key")).toString("hex"));
    return result;
  }
  return { path, run };
}

it("creates exclusive private pair configs and separates first startup from restart", () => {
  const { run, path } = setup();
  const args = ["--primary", "mac", ...host];
  for (const id of ["mac", "pc"]) {
    const start = id === "mac" ? ["--initialize"] : [];
    const file = path(id, start.length ? "peer-init.json" : "peer.json");
    const r = run(id, ...args, ...start);
    expect(r.status, r.stderr).toBe(0);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(peerPinnedOnly(file, id)).toBe(id !== "mac");
    const bytes = readFileSync(file, "utf8");
    expect(run(id, ...args, ...start).status).toBe(1);
    expect(readFileSync(file, "utf8")).toBe(bytes);
  }
  expect(run("mac", ...args).status).toBe(1);
  writeFileSync(path("mac", "log", "manifest"), "fixture");
  expect(run("mac", ...args).status).toBe(0);
  expect(JSON.parse(readFileSync(path("mac", "peer.json"), "utf8")).initialize).toBeUndefined();
});

it("pins the whole group on the listener and only the listener on discovering connectors", () => {
  const ids = ["mac", "pc", "nas"];
  const { run, path } = setup(ids);
  for (const id of ids) {
    const r = run(id, "--primary", "nas", "--discover", ...(id === "mac" ? [...host, "--initialize"] : []));
    expect(r.status, r.stderr).toBe(0);
    const file = path(id, id === "mac" ? "peer-init.json" : "peer.json");
    expect(peerPinnedOnly(file, id)).toBe(id !== "nas");
    const config = JSON.parse(readFileSync(file, "utf8"));
    expect(config.devices).toEqual([...ids].sort());
    expect(config.discover).toBe(true);
    if (id === "mac") expect(config.peerCerts).toEqual({ pc: path(id, "pin-pc.pem"), nas: path(id, "pin-nas.pem") });
    else {
      expect(config.host).toBeUndefined();
      expect(config.peerCert).toBe(path(id, "pin-mac.pem"));
    }
  }
});

it("rejects ambiguous routing, unsafe keys and reused pins without writing", () => {
  const { run, path } = setup();
  const args = ["--primary", "pc"];
  for (const options of [host, [...args, "--host", "0.0.0.0"], [...args, ...host, "--discover"],
    [...args, ...host, "--initialize"], [...args, ...args, ...host]]) {
    expect(run("pc", ...options).status).toBe(1);
  }
  chmodSync(path("pc", "workspace.key"), 0o644);
  expect(run("pc", ...args, ...host).status).toBe(1);
  chmodSync(path("pc", "workspace.key"), 0o600);
  const pin = path("pc", "pin-mac.pem");
  rmSync(pin);
  symlinkSync(path("mac", "public.pem"), pin);
  expect(run("pc", ...args, ...host).status).toBe(1);
  rmSync(pin);
  copyFileSync(path("pc", "public.pem"), pin);
  expect(run("pc", ...args, ...host).status).toBe(1);
  expect(existsSync(path("pc", "peer.json"))).toBe(false);
});
