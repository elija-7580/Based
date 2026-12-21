// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Offline only. The owner verifies public fingerprints before installing pin-<device>.pem.
import { createPrivateKey, X509Certificate } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";

const usage = `node scripts/peer-config.mjs --owner-only --home /absolute/path --device NAME
  --devices listener,client[,more...] --listener NAME --primary NAME
  [--host PRIVATE_IPV4] [--port 9443] [--discover] [--initialize]
See docs/peer-setup.md for certificate exchange and first startup.`;

class SetupError extends Error {}
function check(ok, message) {
  if (!ok) throw new SetupError(message);
}

function checkPath(path, directory = false, secret = false) {
  const stat = lstatSync(path);
  check(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1,
    "Use regular files and directories without links.");
  check(stat.uid === process.getuid() && !(stat.mode & (directory || secret ? 0o077 : 0o022)),
    "Check ownership and permissions. Use 700 for directories and 600 for files.");
  return stat.size;
}

function privateAddress(ip) {
  return isIPv4(ip) && /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(ip);
}

function configure() {
  const string = { type: "string" }, flag = { type: "boolean" };
  const { values: args, tokens } = parseArgs({ tokens: true, options: {
    home: string, device: string, devices: string, primary: string, listener: string,
    port: string, host: string, discover: flag, initialize: flag, "owner-only": flag, help: flag,
  } });
  if (args.help) return console.log(usage);
  check(tokens.length === Object.keys(args).length, "Specify each option once.");
  const { device, primary, listener, host, discover, initialize } = args;
  const devices = (args.devices ?? "").split(",").sort();
  check(args["owner-only"] && args.home && isAbsolute(args.home), usage);
  check(devices.length >= 2 && devices.length <= 8 && new Set(devices).size === devices.length &&
    devices.every(id => /^[a-z0-9_-]{1,48}$/.test(id) && id !== "asset" && !(id in Object.prototype)) &&
    [device, primary, listener].every(id => devices.includes(id)),
    "Choose 2–8 distinct device names and an explicit device, listener and primary from that list.");
  const listen = device === listener;
  const port = Number(args.port ?? 9443);
  check(/^[1-9][0-9]{0,4}$/.test(args.port ?? "9443") && port <= 65535, "Invalid port.");
  check(!listen && discover ? host === undefined : privateAddress(host),
    "Use a private IPv4 host. Omit host on a discovering connector.");
  check(!initialize || listen, "Only the listener can initialize a log.");

  checkPath(join(args.home, "."), true);
  const home = realpathSync(args.home);
  const file = name => join(home, name);
  const keyFile = file("workspace.key"), privateKey = file("tls.key"), cert = file("public.pem");
  check(checkPath(keyFile, false, true) === 32, "Invalid workspace key length.");
  checkPath(privateKey, false, true);
  checkPath(file("space"));
  const space = readFileSync(file("space"), "utf8").trim();
  check(/^[0-9a-f]{32}$/.test(space), "Invalid space.");
  const seen = new Set();
  function certificate(path) {
    checkPath(path);
    const pem = readFileSync(path, "utf8");
    const x = new X509Certificate(pem);
    check(x.toString().trim() === pem.trim() && x.verify(x.publicKey) &&
      Date.parse(x.validFrom) <= Date.now() && Date.now() < Date.parse(x.validTo),
      "Expected one current self-signed certificate per file.");
    check(!seen.has(x.fingerprint256), "Use distinct certificates.");
    seen.add(x.fingerprint256);
    return x;
  }
  check(certificate(cert).checkPrivateKey(createPrivateKey(readFileSync(privateKey))),
    "Local certificate and TLS key do not match.");
  const others = devices.filter(id => id !== device);
  const pins = Object.fromEntries((listen ? others : [listener]).map(id => {
    const path = file("pin-" + id + ".pem");
    certificate(path);
    return [id, path];
  }));
  const group = devices.length > 2;
  const config = {
    ownerOnly: true, device, primary, ...(group ? { devices } : { peer: others[0] }),
    space, keyFile, cert, privateKey, mode: listen ? "listen" : "connect", host, port, discover,
    ...(listen && group ? { peerCerts: pins } : { peerCert: Object.values(pins)[0] }),
  };
  if (listen) {
    config.dir = file("log");
    checkPath(config.dir, true);
    if (initialize) {
      check(!readdirSync(config.dir).length, "Initialize only an empty log.");
      config.initialize = true;
    } else {
      checkPath(join(config.dir, "manifest"));
    }
  }
  const output = initialize ? "peer-init.json" : "peer.json";
  writeFileSync(file(output), JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log("Created " + output + " in the identity directory.");
}

try {
  configure();
} catch (error) {
  // Never echo argument values, file contents or OpenSSL diagnostics.
  console.error(error instanceof SetupError ? error.message :
    error.code === "EEXIST" ? "Refusing to overwrite a configuration." :
    "Check options, keys, certificate pins and log directory. See docs/peer-setup.md.");
  process.exitCode = 1;
}
