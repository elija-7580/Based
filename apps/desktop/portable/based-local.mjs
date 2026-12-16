#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { checkPorts, control, data, filingCommand, folderCommand, root, serve, status, webURL, apiURL } from "./runtime.mjs";
import { configureService } from "./service.mjs";

process.umask(0o077);
const args = process.argv.slice(2);
const noOpen = args.includes("--no-open");
const command = args.find((arg) => arg !== "--no-open") ?? "start";
const help = [
  "sh Start-Based.sh                 Startet Web-App und Server nur auf diesem Computer",
  "sh Start-Based.sh pair            Neuen Browser mit Code koppeln",
  "sh Start-Based.sh status          Erreichbarkeit und Datenpfad prüfen",
  "sh Start-Based.sh install         Benutzer-Autostart einrichten und starten",
  "sh Start-Based.sh uninstall       Autostart entfernen und Dienst beenden, Daten behalten",
  "sh Start-Based.sh filing list     Automatische Ablageregeln anzeigen (standardmäßig aus)",
  "sh Start-Based.sh folder list     Freigegebene Projektordner auflisten",
  "sh Start-Based.sh cli config      Verbindung der mitgelieferten CLI prüfen",
  "sh Start-Based.sh --no-open       Ohne automatisches Browserfenster starten",
].join("\n");

function open(url) {
  console.log(url);
  if (noOpen) return;
  const child = spawn(process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", [url], { stdio: "ignore" });
  const manual = () => console.log("Bitte die Adresse oben im Browser öffnen.");
  child.on("error", manual);
  child.on("exit", (code) => { if (code) manual(); });
  child.unref();
}

async function pair() {
  const { ticket, expiresIn } = await control("start");
  if (!/^bdp_[A-Za-z0-9_-]+$/.test(ticket)) throw new Error("Ungültige Kopplungsantwort.");
  console.log("Nur den eigenen Browser koppeln. Der Link ist zwei Minuten gültig und darf nicht geteilt werden.");
  open(webURL + "/#pair?" + new URLSearchParams({ url: apiURL, token: ticket }));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), Math.min(expiresIn, 120) * 1000);
  rl.on("SIGINT", () => abort.abort());
  rl.on("close", () => abort.abort());
  let approved = false;
  try {
    while (!abort.signal.aborted) {
      const code = (await rl.question("Sechs Ziffern aus dem Browser eingeben (leer zum Abbrechen): ", { signal: abort.signal })).trim();
      if (!code) break;
      if (/^\d{6}$/.test(code)) {
        try {
          await control("approve", { ticket, code });
          approved = true;
          console.log("Bestätigt. Das Browserfenster geöffnet lassen, bis die Verbindung steht.");
          return;
        } catch { /* Typo or expired invitation. */ }
      }
      console.log("Bitte den angezeigten Code prüfen.");
    }
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally {
    clearTimeout(timeout);
    rl.close();
    if (!approved) {
      await control("cancel", { ticket }).catch(() => {});
      console.log("Nicht gekoppelt. Neuer Versuch mit sh Start-Based.sh pair");
    }
  }
}

async function main() {
  if (command === "filing") return filingCommand(args.slice(1));
  if (command === "folder") return folderCommand(args.slice(1));
  if (command === "cli") {
    const child = spawn(process.execPath, [join(root, "server/based-server.cjs"), "cli", "--local", ...args.slice(1)], {
      stdio: "inherit", env: { ...process.env, BASED_CHANNEL: "portable" },
    });
    child.on("exit", (code) => { process.exitCode = code ?? 1; });
    return;
  }
  if (["--help", "-h", "help"].includes(command)) return console.log(help);
  if (!["start", "serve", "pair", "status", "install", "uninstall"].includes(command) || args.some((arg) => arg !== command && arg !== "--no-open")) throw new Error(help);
  if (command === "uninstall") {
    configureService(false);
    console.log("Autostart deaktiviert. Daten und Laufzeit bleiben unter " + data);
    return;
  }
  let current = await status();
  if (command === "status") {
    if (!current) process.exitCode = 1;
    console.log(current ? "Bereit · " + webURL + " · " + apiURL + (current.paired ? " · Browser gekoppelt" : " · noch nicht gekoppelt") : "Lokaler Server ist aus.");
    console.log("Daten: " + data);
    return;
  }
  if (!current) await checkPorts();
  if (command === "install") {
    if (current) throw new Error("Bitte zuerst die laufende Sitzung mit Strg+C beenden. Ein eingerichteter Dienst bleibt unverändert.");
    configureService(true);
    for (let attempt = 0; attempt < 120 && !current; attempt++) {
      await delay(250);
      current = await status();
    }
    if (!current) throw new Error("Autostart eingerichtet, aber Server nicht bereit. Mit sh Start-Based.sh status prüfen.");
    console.log("Autostart für dieses Benutzerkonto eingerichtet.");
  } else if (!current) {
    await serve();
    if (command === "serve") return;
    console.log("Based läuft lokal. Terminal offen lassen, mit Strg+C beenden.");
    current = await control();
  } else if (command === "serve") {
    throw new Error("Es läuft bereits eine Based-Sitzung.");
  }
  if (command === "pair" || (!current.paired && process.stdin.isTTY && process.stdout.isTTY)) await pair();
  else {
    open(webURL + "/");
    if (!current.paired) console.log("Browser koppeln mit sh Start-Based.sh pair");
  }
}

main().catch((error) => {
  console.error("Based: " + error.message);
  process.exitCode = 1;
});
