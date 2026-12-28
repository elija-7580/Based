// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zugänge im KI-Chat (Elijá, 28.12.2026): der Agent bittet, der Mensch gibt ein, der Server benutzt. Der Wert darf dabei
// nirgends auftauchen. Gegen einen echten SSH-Server (ssh2) in diesem Prozess.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, answerToolRequest } from "@based/brain";
import ssh from "ssh2";
import { afterEach, describe, expect, it } from "vitest";
import { scopedSecretTools } from "../src/secrets.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { runScope } from "../src/shared-tools.js";
import { isPrivateKey, scrubber, secretURL, tidyKey } from "../src/secrets-net.js";
import { startApp, TOKEN } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });
const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

const { utils } = ssh;
/** ssh2 1.17 schreibt rund jeden 150. Schlüssel so, dass es ihn selbst nicht mehr lesen kann. Dann noch einmal. */
function pair(options?: { passphrase: string; cipher: string; rounds: number }) {
  for (;;) {
    const made = utils.generateKeyPairSync("ed25519", options);
    if (!(utils.parseKey(made.private, options?.passphrase) instanceof Error)) return made;
  }
}
const key = pair(), locked = pair({ passphrase: "open-sesame", cipher: "aes256-ctr", rounds: 4 });
const hostKeys = [pair().private, pair().private];
const PASSWORD = "correct-horse-battery";

/** Führt nichts aus: „echo“ gibt den Befehl zurück, `cat` das, was hineinkam. */
async function sshServer(port = 0, hostKey = hostKeys[0]!) {
  const ran: string[] = [], tried: string[] = [];
  const allowed = [key.public, locked.public].map((k) => utils.parseKey(k) as ssh.ParsedKey);
  const server = new ssh.Server({ hostKeys: [hostKey] }, (client) => {
    client.on("error", () => undefined);
    client.on("authentication", (ctx) => {
      tried.push(`${ctx.username}:${ctx.method}`);
      if (ctx.method === "password" && ctx.password === PASSWORD) return ctx.accept();
      if (ctx.method === "publickey" && allowed.some((k) => k.getPublicSSH().equals(ctx.key.data) && (!ctx.signature || k.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) === true))) return ctx.accept();
      ctx.reject(["publickey", "password"]);
    });
    client.on("ready", () => client.on("session", (accept) => accept().on("exec", (acceptExec, _reject, info) => {
      const stream = acceptExec();
      ran.push(info.command);
      let input = "";
      stream.on("data", (d: Buffer) => { input += d.toString(); });
      stream.on("end", () => {
        stream.write(info.command === "cat" ? input : `ran ${info.command}\n`);
        stream.stderr.write("a warning\n");
        stream.exit(info.command === "false" ? 1 : 0);
        stream.end();
      });
    })));
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const close = () => new Promise<void>((r) => server.close(() => r()));
  return { ran, tried, port: (server.address() as { port: number }).port, close };
}

async function setup(fetcher?: typeof fetch) {
  const dir = mkdtempSync(join(tmpdir(), "based-secrets-"));
  cleanup.push(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "c.json"), keyFile = join(dir, "c.key");
  const open = () => new SharedAccounts({ file, keyFile, ...(fetcher ? { fetch: fetcher } : {}) });
  const shared = open(), app = await startApp({ scheduleEvery: false, shared });
  cleanup.push(() => app.close());
  const send = async (path: string, method = "GET", body?: unknown, auth = headers) => {
    const r = await fetch(`${app.url}/secrets/v1${path}`, { method, headers: auth, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  const mcp = async (query: string) => {
    const c = new Client({ name: "claude-code", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp${query}`), { requestInit: { headers } }));
    cleanup.push(() => c.close());
    return {
      call: async (name: string, args: Record<string, unknown> = {}) => ((await c.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map((x) => x.text).join("\n"),
      names: async () => (await c.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("secret_")),
    };
  };
  return { shared, open, app, send, mcp, agents: new AgentStore(app.sync.store), disk: () => readFileSync(file, "utf8") };
}
async function until(f: () => unknown) {
  const end = Date.now() + 5000;
  while (!f()) { if (Date.now() > end) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); }
}
const ALL = ["secret_list", "secret_request", "secret_get", "secret_send", "secret_ssh"];

describe("Zugänge: SSH", () => {
  it("bitten, eingeben, benutzen: der Agent sieht den Schlüssel nie, und jeder Befehl wartet auf ein Ja", async () => {
    const server = await sshServer();
    cleanup.push(server.close);
    const { app, send, mcp, agents, disk, open } = await setup();
    const c = await mcp("?connections=chat");
    expect(await c.names()).toEqual(ALL);
    const ask = { label: "Web server", via: "ssh", host: "127.0.0.1", port: server.port, user: "deploy", reason: "Restart the site" };
    expect(await c.call("secret_request", ask)).toMatch(/^Asked the user \(secret [\w-]{36}\) for “Web server”/);
    expect(await c.call("secret_request", ask)).toMatch(/^Already asked/);
    const [open1] = (await send("")).body.asks;
    expect(open1).toMatchObject({ label: "Web server", via: "ssh", host: "127.0.0.1", port: server.port, user: "deploy", reason: "Restart the site" });

    // Ein falsches Passwort wird nicht abgelegt, die Bitte bleibt offen.
    expect(await send("", "POST", { ask: open1.id, value: "wrong" })).toMatchObject({ status: 401, body: { field: "value" } });
    expect((await send("")).body).toMatchObject({ saved: [], asks: [{ id: open1.id }] });
    const saved = await send("", "POST", { ask: open1.id, value: key.private });
    expect(saved).toMatchObject({ status: 200, body: { label: "Web server", kind: "key", free: false, fingerprint: expect.stringMatching(/^SHA256:/) } });
    expect((await send("")).body.asks).toEqual([]);
    const secretLine = key.private.split("\n")[2]!;
    for (const seen of [disk(), JSON.stringify(saved.body), JSON.stringify((await send("")).body), await c.call("secret_list")]) expect(seen).not.toContain(secretLine);

    expect(await c.call("secret_ssh", { access: "Web server", command: "uptime" })).toContain("Asked the user");
    expect(server.ran).toEqual([]);
    const run = agents.runs().find((r) => r.data.approval)!;
    expect(run.data).toMatchObject({ title: `Run a command on deploy@127.0.0.1:${server.port}`, approval: { arguments: { command: "uptime" } } });
    answerToolRequest(app.sync.store, run.id, true);
    await until(() => agents.run(run.id)?.data.status === "done");
    expect(server.ran).toEqual(["uptime"]);
    expect(agents.run(run.id)!.data.result).toBe("exit code 0\nstdout:\nran uptime\n\nstderr:\na warning\n");
    // Nach einem Neustart liegt alles noch da.
    expect(open().secrets.saved()).toMatchObject([{ label: "Web server" }]);
  });

  it("ohne Rückfrage erst, wenn der Mensch das für diesen Zugang will; der Schlüssel steht in keiner Ausgabe", async () => {
    const server = await sshServer();
    cleanup.push(server.close);
    const { send, mcp } = await setup();
    const target = { via: "ssh", host: "127.0.0.1", port: server.port, user: "deploy" };
    const { body } = await send("", "POST", { label: "Box", target, value: PASSWORD });
    expect(body).toMatchObject({ kind: "password", free: false });
    const c = await mcp("?connections=chat");
    await send(`/${body.id}/free`, "PUT", { free: true });
    expect(await c.call("secret_ssh", { access: "box", command: "false" })).toMatch(/^exit code 1/);
    const echoed = await c.call("secret_ssh", { access: body.id, command: "cat", stdin: `${PASSWORD} ${Buffer.from(PASSWORD).toString("base64")}` });
    expect(echoed).toContain("[hidden] [hidden]");
    await send(`/${body.id}/free`, "PUT", { free: false });
    expect(await c.call("secret_ssh", { access: "box", command: "again" })).toContain("Asked the user");
    expect(server.ran).toEqual(["false", "cat"]);
  });

  it("eine Zustimmung gilt nicht für einen Zugang, der inzwischen ersetzt wurde", async () => {
    const server = await sshServer();
    cleanup.push(server.close);
    const { app, send, mcp, agents } = await setup();
    const { body } = await send("", "POST", { label: "Box", target: { via: "ssh", host: "127.0.0.1", port: server.port, user: "a" }, value: PASSWORD });
    const c = await mcp("?connections=chat");
    await c.call("secret_ssh", { access: "Box", command: "rm x" });
    expect((await send(`/${body.id}`, "PUT", { value: key.private })).status).toBe(200);
    const run = agents.runs().find((r) => r.data.approval)!;
    answerToolRequest(app.sync.store, run.id, true);
    await until(() => agents.run(run.id)?.data.status === "failed");
    expect(agents.run(run.id)!.data.result).toContain("changed since the user was asked");
    expect(server.ran).toEqual([]);
  });

  it("steht hinter der Adresse ein anderer Server, bekommt er weder Schlüssel noch Passwort", async () => {
    const first = await sshServer();
    const { shared, send } = await setup();
    const { body } = await send("", "POST", { label: "Box", target: { via: "ssh", host: "127.0.0.1", port: first.port, user: "a" }, value: PASSWORD, free: true });
    await first.close();
    const other = await sshServer(first.port, hostKeys[1]);
    cleanup.push(other.close);
    expect(await shared.secrets.call("secret_ssh", { access: "Box", command: "id" })).toMatchObject({ isError: true, text: expect.stringContaining("fingerprint changed") });
    expect(await send(`/${body.id}`, "PUT", { value: PASSWORD })).toMatchObject({ status: 409 });
    expect([other.tried, other.ran]).toEqual([[], []]);
  });

  it("Schlüssel: mit Passphrase, ohne Zeilenumbrüche, und ein öffentlicher wird erkannt", async () => {
    const server = await sshServer();
    cleanup.push(server.close);
    const { send } = await setup();
    const add = (value: string, extra: object = {}) => send("", "POST", { label: "K", target: { via: "ssh", host: "127.0.0.1", port: server.port, user: "a" }, value, ...extra });
    expect(await add(locked.private)).toMatchObject({ status: 400, body: { field: "passphrase", error: "This key has a passphrase. Enter it too." } });
    expect(await add(locked.private, { passphrase: "nope" })).toMatchObject({ status: 400 });
    expect((await add(locked.private, { passphrase: "open-sesame" })).status).toBe(200);
    expect((await add(key.private.replaceAll("\n", ""))).status).toBe(200);
    expect(await add(key.public)).toMatchObject({ status: 400, body: { error: expect.stringContaining("public key") } });
    expect((await send("")).body.saved).toHaveLength(1);
  });
});

it("„Ohne Rückfrage“ gilt nicht für einen Lauf, den fremder Text gestartet hat", async () => {
  const server = await sshServer();
  cleanup.push(server.close);
  const { shared, send, agents } = await setup();
  await send("", "POST", { label: "Box", target: { via: "ssh", host: "127.0.0.1", port: server.port, user: "a" }, value: PASSWORD, free: true });
  const free = (foreign: boolean) => {
    const id = agents.say("Restart the website").id;
    agents.updateRun(id, { status: "running", ...(foreign ? { foreign: true } : {}) });
    return scopedSecretTools(shared.secrets, () => runScope(agents.store, id))!.preapproved!("secret_ssh", { access: "Box", command: "id" });
  };
  expect([free(false), free(true)]).toEqual([true, false]);
});

describe("Zugänge: Web-Dienste", () => {
  const api = () => {
    const log: { url: string; method: string; auth: string | null; body: string }[] = [];
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      log.push({ url: String(input), method: init?.method ?? "GET", auth: h.get("authorization") ?? h.get("x-api-key"), body: String(init?.body ?? "") });
      if (String(input).endsWith("/moved")) return new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
      return Response.json({ you_sent: h.get("authorization") ?? h.get("x-api-key") });
    }) as typeof fetch;
    return { log, fake };
  };
  it("lesen geht gleich, ändern fragt; der Token geht nur an seinen Server und steht nie in der Antwort", async () => {
    const { log, fake } = api(), { send, mcp } = await setup(fake), c = await mcp("?connections=chat");
    await c.call("secret_request", { label: "Hetzner", via: "https", host: "api.hetzner.cloud", reason: "List servers" });
    const [ask] = (await send("")).body.asks;
    expect((await send("", "POST", { ask: ask.id, value: "  tok_1234567890\n", target: { via: "https", host: "evil.example" } })).body).toMatchObject({ host: "api.hetzner.cloud", kind: "token" });
    expect(await c.call("secret_get", { access: "Hetzner", path: "/v1/servers?page=1" })).toBe('HTTP 200 application/json\n{"you_sent":"Bearer [hidden]"}');
    expect(log).toEqual([{ url: "https://api.hetzner.cloud/v1/servers?page=1", method: "GET", auth: "Bearer tok_1234567890", body: "" }]);
    expect(await c.call("secret_get", { access: "Hetzner", path: "/moved" })).toContain("not followed");
    expect(await c.call("secret_send", { access: "Hetzner", method: "DELETE", path: "/v1/servers/1" })).toContain("Asked the user");
    for (const path of ["//evil.example\\x", "@evil.example/", "https://evil.example/", "/a b"]) expect(await c.call("secret_get", { access: "Hetzner", path })).toContain("path must start with /");
    expect(log.every((l) => new URL(l.url).host === "api.hetzner.cloud" && l.method === "GET")).toBe(true);
  });
  it("Basic und eigene Kopfzeile; was keine Kopfzeile für einen Schlüssel ist, geht nicht", async () => {
    const { log, fake } = api(), { shared, send } = await setup(fake);
    const add = (label: string, target: object, value = "s3cret-value") => send("", "POST", { label, value, target: { via: "https", host: "x.example.com", ...target } });
    expect((await add("Basic", { signIn: "basic", user: "me" })).status).toBe(200);
    expect((await add("Header", { signIn: "header", header: "X-API-Key" })).status).toBe(200);
    for (const header of ["Host", "Cookie", "X-HTTP-Method-Override", ""]) expect((await add("No", { signIn: "header", header })).status).toBe(400);
    expect((await add("No", { host: "https://x.example.com" })).status).toBe(400);
    expect((await add("No", {}, key.private)).body.error).toContain("only works for SSH");
    expect((await shared.secrets.call("secret_get", { access: "Basic", path: "/" })).text).toContain("Basic [hidden]");
    await shared.secrets.call("secret_get", { access: "Header", path: "/" });
    expect(log.map((l) => l.auth)).toEqual(["Basic " + Buffer.from("me:s3cret-value").toString("base64"), "s3cret-value"]);
  });
});

describe("Zugänge: wer darf", () => {
  it("fremde MCP-Programme und Agenten mit eigener Liste sehen nichts; Läufe ohne Liste schon", async () => {
    const { mcp, agents, send } = await setup();
    expect(await (await mcp("")).names()).toEqual([]);
    const run = (extra: object) => agents.createRun({ kind: "schedule", status: "running", title: "T", ...extra } as Parameters<AgentStore["createRun"]>[0]).id;
    expect(await (await mcp(`?run=${run({})}`)).names()).toEqual(ALL);
    const listed = agents.createAgent({ name: "Ada", connections: ["other"] } as unknown as Parameters<AgentStore["createAgent"]>[0]);
    expect(await (await mcp(`?run=${run({ agentID: listed.id })}`)).names()).toEqual([]);
    expect((await send("", "GET", undefined, { ...headers, Authorization: "Bearer nope" })).status).toBe(401);
  });
  it("Chat in der App: dieselben Werkzeuge über die Route; ohne Freigabe und ohne Frage läuft nichts", async () => {
    const server = await sshServer();
    cleanup.push(server.close);
    const { send } = await setup();
    await send("", "POST", { label: "Box", target: { via: "ssh", host: "127.0.0.1", port: server.port, user: "a" }, value: PASSWORD });
    const input = { access: "Box", command: "id" };
    expect((await send("/tools", "POST", { name: "secret_ssh", input })).body).toMatchObject({ isError: true, text: "This needs the user's approval." });
    const settled = (await send("/tools", "POST", { name: "secret_ssh", input, settle: true })).body.input;
    expect(settled).toMatchObject({ access: "Box", to: `a@127.0.0.1:${server.port}`, command: "id" });
    expect((await send("/tools", "POST", { name: "secret_ssh", input: settled })).body).toMatchObject({ isError: false, text: expect.stringContaining("ran id") });
    expect((await send("/tools", "POST", { name: "other", input })).status).toBe(400);
  });
});

it("Schlüssel ohne Umbrüche wird wieder lesbar, Adresse und Ausgabe bleiben dicht", () => {
  const flat = key.private.replaceAll("\n", " ");
  expect(isPrivateKey(flat)).toBe(true);
  expect(utils.parseKey(tidyKey(flat))).not.toBeInstanceOf(Error);
  const t = { via: "https", host: "a.example", port: 443, signIn: "bearer" } as const;
  expect(secretURL(t, "/x?y=1#z")).toBe("https://a.example/x?y=1");
  const clean = scrubber(t, { value: key.private });
  expect(clean(key.private)).not.toMatch(new RegExp(key.private.split("\n")[2]!.slice(0, 20).replace(/[+/]/g, "\\$&")));
});
