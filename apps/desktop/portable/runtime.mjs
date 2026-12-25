// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, lstatSync, mkdirSync, realpathSync, unlinkSync, writeFileSync, readFileSync, renameSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portableServer } from "./serve-portable.mjs";

export const root = dirname(fileURLToPath(import.meta.url));
export const data = join(homedir(), process.platform === "darwin" ? "Library/Application Support/Based Portable" : ".local/share/based-portable");
export const webURL = "http://127.0.0.1:47824";
export const apiURL = "http://127.0.0.1:47825";
const keyPath = join(data, "session-key");

export function protect(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw new Error("This folder must be private (mode 700): " + dir);
  }
}

export function serverEnvironment(env, token) {
  // Never inherit another workspace's DB, token, published URL, tailnet or share port.
  const agentSetting = /^BASED_(PROJECT_MODEL|AGENT_(MODEL|LOW_MODEL|PROVIDER)|GITHUB_(TOKEN|PROJECTS|WEBHOOK_SECRET)|OLLAMA_URL|COMPATIBLE_URL|ANTHROPIC_BASE_URL|[A-Z][A-Z0-9_]*_API_KEY)$/;
  const inherited = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("BASED_") || agentSetting.test(key)));
  return {
    ...inherited, BASED_CHANNEL: "portable", BASED_ACTION: "local", BASED_LOCAL_OWNER: "Based Portable",
    BASED_TOKEN: token, BASED_PORT: "47825", BASED_APP_ORIGIN: webURL, BASED_WEB_URL: webURL,
    BASED_CLOUD_ROOTS_FILE: join(data, "connected-folders.json"),
    BASED_DB: join(data, "local-server.sqlite"), BASED_BACKUP_DIR: join(data, "backups"),
    BASED_CODING_ROOT: join(data, "projects"), BASED_LOG_LEVEL: "warning",
    // Node keeps the compiled bundle here, so later starts are faster.
    NODE_COMPILE_CACHE: join(data, "server-code"),
  };
}

// A new, narrowly scoped control key per run. Never accept a browser-originated request.
export async function control(action = "status", body = {}) {
  const info = lstatSync(keyPath);
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error("The session file isn't private. Restart Based.");
  const key = readFileSync(keyPath, "utf8");
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("Invalid session file. Restart Based.");
  const response = await fetch(webURL + "/__based-control/" + action, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(7000),
    headers: { "X-Based-Session": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(action === "filing" ?
    "Rule not saved. Check the local server, automatic summaries and the folder. Remove the current rule before you change it." :
    "Pairing isn't ready. Check the code and that the server is running.");
  return response.json();
}

export async function status() {
  try { return await control(); }
  catch (error) {
    if (error.code === "ENOENT" || error.cause?.code === "ECONNREFUSED") return undefined;
    throw error;
  }
}

function startChild(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The local server did not become ready in 30 seconds. Try starting it again.")), 30000);
    let buffer = "";
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", () => { clearTimeout(timer); reject(new Error("The local server stopped before it was ready.")); });
    child.stdout.setEncoding("utf8").on("data", (text) => {
      buffer += text;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const match = /^BASED_LOCAL_(FAILED|READY) (.+)$/.exec(line.trim());
        if (!match) continue;
        clearTimeout(timer);
        try {
          const message = JSON.parse(match[2]);
          if (match[1] === "FAILED") throw new Error(message.message);
          if (message.url !== apiURL || message.pid !== child.pid || message.tailnet) throw new Error("Unexpected server address.");
          resolve();
        } catch (error) { reject(error); }
      }
    });
  });
}

export async function checkPorts() {
  for (const port of [47824, 47825]) {
    const test = createServer((socket) => socket.destroy());
    try {
      test.listen(port, "127.0.0.1");
      await once(test, "listening");
    } catch {
      throw new Error("Port " + port + " is already in use. Stop the earlier preview with Ctrl+C in its terminal.");
    } finally {
      if (test.listening) await new Promise((resolve) => test.close(resolve));
    }
  }
}

export async function serve() {
  protect(data);
  protect(join(data, "projects"));
  const key = randomBytes(32).toString("base64url");
  const token = randomBytes(32).toString("base64url");
  const api = async (route, body) => {
    const response = await fetch(apiURL + route, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { Origin: webURL, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!response.ok || response.headers.get("Access-Control-Allow-Origin") !== webURL) {
      throw new Error("Can't reach the local server (" + response.status + ").");
    }
    return response.json();
  };
  const front = portableServer(join(root, "web"), async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      if (req.method !== "POST" || req.headers.origin || req.headers["sec-fetch-site"] || req.headers["x-based-session"] !== key) return res.writeHead(403).end();
      const route = req.url.slice("/__based-control".length);
      let body = "";
      for await (const part of req) {
        body += part;
        if (body.length > 1024) return res.writeHead(413).end();
      }
      const { ticket, code, action, category, root: folder, confirmed } = JSON.parse(body);
      let result;
      if (route === "/status") {
        const { devices } = await api("/devices");
        result = { paired: devices.some((device) => !device.scope), webURL, apiURL };
      } else if (route === "/filing") {
        result = await api("/agents/v1/capture-filing", action === "list" ? undefined : { action, category, root: folder, confirmed });
      } else if (route === "/start") {
        result = await api("/pairing/start", { name: "Based · local browser" });
      } else if (route === "/approve" || route === "/cancel") {
        result = await api("/pairing" + route, { ticket, code });
      } else return res.writeHead(404).end();
      res.end(JSON.stringify(result));
    } catch { res.writeHead(400).end(); }
  });
  let child;
  let shuttingDown = false;
  const close = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (existsSync(keyPath) && lstatSync(keyPath).isFile() && readFileSync(keyPath, "utf8") === key) unlinkSync(keyPath);
    front.close();
    front.closeAllConnections();
    child?.stdin.end();
    child?.kill("SIGTERM");
    process.off("SIGINT", close);
    process.off("SIGTERM", close);
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  try {
    // Claim the fixed browser origin before starting a DB or touching discovery.
    front.listen(47824, "127.0.0.1");
    await once(front, "listening");

    child = spawn(process.execPath, [join(root, "server/based-server.cjs"), "desktop"], {
      env: serverEnvironment(process.env, token), cwd: data, stdio: ["pipe", "pipe", "inherit"],
    });
    child.stdin.on("error", () => {});
    await startChild(child);
    child.once("exit", () => {
      if (!shuttingDown) {
        console.error("The local server stopped.");
        process.exitCode = 1;
        close();
      }
    });
    await api("/mail/v1/accounts");
    if (shuttingDown) throw new Error("Start canceled.");
    const next = keyPath + "." + process.pid;
    writeFileSync(next, key, { mode: 0o600, flag: "wx" });
    renameSync(next, keyPath);
    return close;
  } catch (error) {
    close();
    if (error.code === "EADDRINUSE") throw new Error("Port 47824 is already in use. Check whether Based is already running.");
    throw error;
  }
}

// Only the local user's terminal may change these roots. The API cannot add or edit paths.
const file = join(data, "connected-folders.json");
const validate = (item) => typeof item?.path === "string" && item.path.startsWith("/") && ["icloud", "google", "kdrive", "other"].includes(item.provider);
function configuredRoots() {
  protect(data);
  let roots = [];
  if (existsSync(file)) {
    const meta = lstatSync(file);
    if (!meta.isFile() || meta.uid !== process.getuid() || (meta.mode & 0o077) || meta.size > 65536) {
      throw new Error("The folder list isn't private. The file stays unchanged.");
    }
    roots = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(roots) || !roots.every(validate)) throw new Error("Invalid folder list. The file stays unchanged.");
  }
  return roots;
}

export function folderCommand(args) {
  const [action, provider, value] = args;
  let roots = configuredRoots();
  if (action === "list" && args.length === 1) {
    for (const item of roots) console.log(item.provider + " · " + item.path);
    if (!roots.length) console.log("No folders connected.");
    return;
  }
  if (action === "add" && args.length === 3 && validate({ provider, path: value })) {
    if (!lstatSync(value).isDirectory()) throw new Error("Choose a folder that isn't a link.");
    const path = realpathSync(value);
    if (path === "/" || path === homedir() || path === data || path.startsWith(data + "/") || path.split("/").some((part) => part.startsWith("."))) throw new Error("Choose a visible project folder.");
    if (roots.some((item) => item.path === path)) throw new Error("This folder is already connected.");
    if (roots.length >= 24) throw new Error("A server can have up to 24 folders.");
    roots.push({ path, provider, approval: randomUUID() });
  } else if (action === "remove" && args.length === 2 && provider.startsWith("/")) {
    const path = existsSync(provider) ? realpathSync(provider) : provider;
    if (!roots.some((item) => item.path === path)) throw new Error("This folder isn't connected.");
    roots = roots.filter((item) => item.path !== path);
  } else throw new Error("folder list | folder add <icloud|google|kdrive|other> <absolute path> | folder remove <absolute path>");
  const next = file + "." + process.pid;
  writeFileSync(next, JSON.stringify(roots), { mode: 0o600, flag: "wx" });
  renameSync(next, file);
  console.log(action === "add" ? "The local server and paired devices can now read this folder." : "Access removed. The files stay where they are.");
}


// The service resolves a canonical approved root id again. No absolute path or model output is accepted over HTTP.
export async function filingCommand(args) {
  const [action, category, path] = args;
  const categories = ["Invoice", "Receipt", "Contract", "Document"];
  let request;
  if (action === "list" && args.length === 1) request = { action };
  if (action === "remove" && args.length === 2 && categories.includes(category)) request = { action, category };
  if (action === "add" && args.length === 3 && categories.includes(category) && path?.startsWith("/")) {
    const resolved = realpathSync(path);
    const item = configuredRoots().find((r) => r.path === resolved);
    if (!item) throw new Error("Share this folder with folder add first.");
    const dir = lstatSync(resolved);
    const identity = [resolved, item.provider, dir.dev, dir.ino, ...(item.approval ? [item.approval] : [])];
    const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 24);
    request = { action, category, root: id, confirmed: true };
  }
  if (!request) throw new Error("filing list | filing add <Invoice|Receipt|Contract|Document> <shared path> | filing remove <category>");
  if (!await status()) throw new Error("Start the local server before you change rules.");
  const { rules } = await control("filing", request);
  if (!rules.length) console.log("No automatic filing rules.");
  for (const rule of rules) console.log(rule.category + " → " + rule.folder + (rule.active ? " · active" : " · folder unavailable"));
}
