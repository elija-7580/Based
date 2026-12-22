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
  "sh Start-Based.sh                 Start the web app and server on this computer only",
  "sh Start-Based.sh pair            Pair a new browser with a code",
  "sh Start-Based.sh status          Check the server and show the data folder",
  "sh Start-Based.sh install         Start now and whenever you sign in",
  "sh Start-Based.sh uninstall       Stop and remove the background service, keep your data",
  "sh Start-Based.sh filing list     Show automatic filing rules (off by default)",
  "sh Start-Based.sh folder list     List shared project folders",
  "sh Start-Based.sh cli config      Check the connection of the included CLI",
  "sh Start-Based.sh --no-open       Start without opening a browser window",
].join("\n");

function open(url) {
  console.log(url);
  if (noOpen) return;
  const child = spawn(process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", [url], { stdio: "ignore" });
  const manual = () => console.log("Open the address above in your browser.");
  child.on("error", manual);
  child.on("exit", (code) => { if (code) manual(); });
  child.unref();
}

async function pair() {
  const { ticket, expiresIn } = await control("start");
  if (!/^bdp_[A-Za-z0-9_-]+$/.test(ticket)) throw new Error("Invalid pairing response. Try again.");
  console.log("Only pair your own browser. The link is valid for two minutes. Don't share it.");
  open(webURL + "/#pair?" + new URLSearchParams({ url: apiURL, token: ticket }));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), Math.min(expiresIn, 120) * 1000);
  rl.on("SIGINT", () => abort.abort());
  rl.on("close", () => abort.abort());
  let approved = false;
  try {
    while (!abort.signal.aborted) {
      const code = (await rl.question("Enter the six digits from the browser (leave empty to cancel): ", { signal: abort.signal })).trim();
      if (!code) break;
      if (/^\d{6}$/.test(code)) {
        try {
          await control("approve", { ticket, code });
          approved = true;
          console.log("Confirmed. Keep the browser window open until it is connected.");
          return;
        } catch { /* Typo or expired invitation. */ }
      }
      console.log("Check the code shown in the browser.");
    }
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally {
    clearTimeout(timeout);
    rl.close();
    if (!approved) {
      await control("cancel", { ticket }).catch(() => {});
      console.log("Not paired. Try again with sh Start-Based.sh pair");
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
    console.log("Autostart is off. Data and runtime stay in " + data);
    return;
  }
  let current = await status();
  if (command === "status") {
    if (!current) process.exitCode = 1;
    console.log(current ? "Ready · " + webURL + " · " + apiURL + (current.paired ? " · browser paired" : " · not paired yet") : "The local server is off.");
    console.log("Data: " + data);
    return;
  }
  if (!current) await checkPorts();
  if (command === "install") {
    if (current) throw new Error("Stop the running session with Ctrl+C first. An installed service stays unchanged.");
    configureService(true);
    for (let attempt = 0; attempt < 120 && !current; attempt++) {
      await delay(250);
      current = await status();
    }
    if (!current) throw new Error("Autostart is on, but the server isn't ready. Check with sh Start-Based.sh status.");
    console.log("Autostart is on for this user account.");
  } else if (!current) {
    await serve();
    if (command === "serve") return;
    console.log("Based is running locally. Keep this terminal open and press Ctrl+C to stop.");
    current = await control();
  } else if (command === "serve") {
    throw new Error("Based is already running.");
  }
  if (command === "pair" || (!current.paired && process.stdin.isTTY && process.stdout.isTTY)) await pair();
  else {
    open(webURL + "/");
    if (!current.paired) console.log("Pair your browser with sh Start-Based.sh pair");
  }
}

main().catch((error) => {
  console.error("Based: " + error.message);
  process.exitCode = 1;
});
