// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { data, protect, root } from "./runtime.mjs";

const label = "com.friedrich-ulrich.based.portable";
const unit = "based-portable.service";
const xml = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const quote = (value) => '"' + value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$") + '"';

export function serviceConfig(platform, home, executable, script, uid) {
  if ([home, executable, script].some((value) => /[\r\n\0]/.test(value))) throw new Error("Ungültiger Installationspfad.");
  const args = [executable, script, "serve", "--no-open"];
  if (platform === "darwin") {
    const path = join(home, "Library/LaunchAgents", label + ".plist");
    return {
      path,
      text: ['<?xml version="1.0" encoding="UTF-8"?>', '<plist version="1.0"><dict>',
        '<key>Label</key><string>' + label + '</string>', '<key>ProgramArguments</key><array>',
        ...args.map((value) => '<string>' + xml(value) + '</string>'), '</array>',
        '<key>RunAtLoad</key><true/>', '<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
        '<key>ThrottleInterval</key><integer>15</integer>', '</dict></plist>', ''].join("\n"),
      enable: [["/bin/launchctl", "bootstrap", "gui/" + uid, path]],
      disable: [["/bin/launchctl", "bootout", "gui/" + uid, path]],
    };
  }
  if (platform !== "linux") throw new Error("Autostart unterstützt macOS und Linux mit systemd.");
  return {
    path: join(home, ".config/systemd/user", unit),
    text: ["[Unit]", "Description=Based Portable (local only)", "", "[Service]", "Type=simple",
      "ExecStart=" + args.map(quote).join(" "), "UMask=0077", "Restart=on-failure", "RestartSec=15s",
      "", "[Install]", "WantedBy=default.target", ""].join("\n"),
    enable: [["systemctl", "--user", "daemon-reload"], ["systemctl", "--user", "enable", "--now", unit]],
    disable: [["systemctl", "--user", "disable", "--now", unit]],
  };
}

export function configureService(install, run = (file, args) => execFileSync(file, args, { stdio: "inherit" })) {
  const describe = (dir) => serviceConfig(process.platform, homedir(), process.execPath, join(dir, "based-local.mjs"), process.getuid());
  const { path } = describe(data);
  const exists = existsSync(path);
  const saved = exists ? readFileSync(path, "utf8") : "";
  const version = saved.match(/runtime-[a-zA-Z0-9]{6}\/based-local\.mjs/)?.[0].split("/")[0];
  if (exists && (!version || saved !== describe(join(data, version)).text)) {
    throw new Error("Andere Dienstkonfiguration gefunden. Sie bleibt unverändert: " + path);
  }
  if (!install) {
    if (!exists) return;
    const service = describe(join(data, version));
    for (const [file, ...args] of service.disable) run(file, args);
    unlinkSync(service.path);
    if (process.platform === "linux") run("systemctl", ["--user", "daemon-reload"]);
    return;
  }
  if (exists) {
    for (const [file, ...args] of describe(join(data, version)).enable) run(file, args);
    return;
  }
  protect(data);
  // Runtime lives outside Downloads and never shares a directory with SQLite or backups.
  const dest = mkdtempSync(join(data, "runtime-"));
  const service = describe(dest);
  for (const file of ["based-local.mjs", "runtime.mjs", "service.mjs", "serve-portable.mjs", "web", "server", "LICENSE", "LIESMICH.md", "Start-Based.sh"]) {
    cpSync(join(root, file), join(dest, file), { recursive: true, force: false, errorOnExist: true });
  }
  mkdirSync(dirname(service.path), { recursive: true });
  writeFileSync(service.path, service.text, { mode: 0o600, flag: "wx" });
  for (const [file, ...args] of service.enable) run(file, args);
}
