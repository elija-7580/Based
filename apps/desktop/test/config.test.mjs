import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));

test("Tauri-Config zeigt auf apps/web", () => {
  assert.equal(conf.build.frontendDist, "../../web/dist");
  assert.ok(conf.bundle.targets.includes("app"));
});

test("Based Next ist parallel zur Swift-App installierbar", () => {
  assert.equal(conf.productName, "Based Next");
  assert.equal(conf.identifier, "com.friedrich-ulrich.based.next");
  assert.notEqual(conf.identifier, "com.friedrich-ulrich.based");
});

test("ad hoc signiert, Overlay-Titelleiste", () => {
  assert.equal(conf.bundle.macOS.signingIdentity, "-");
  assert.equal(conf.app.windows[0].titleBarStyle, "Overlay");
});

test("Das Hauptfenster schläft ausgeblendet nicht ein: Abgleich und Agenten laufen darin weiter (Next und Beta)", () => {
  // Ohne die Einstellung hält macOS die Web-Ansicht vier Minuten nach dem Ausblenden ganz an (26. 12. 2026).
  const beta = JSON.parse(readFileSync(new URL("../src-tauri/tauri.beta.conf.json", import.meta.url), "utf8"));
  for (const c of [conf, beta]) assert.equal(c.app.windows.find((w) => w.label === "main").backgroundThrottling, "disabled");
});

test("Updater liest die next-Releases und hat einen öffentlichen Schlüssel", () => {
  const u = conf.plugins.updater;
  assert.match(Buffer.from(u.pubkey, "base64").toString("utf8"), /minisign public key/);
  assert.deepEqual(u.endpoints, ["https://github.com/elija-7580/Based/releases/download/next-latest/latest.json"]);
});

test("Icons liegen vor", () => {
  for (const f of conf.bundle.icon) assert.ok(existsSync(new URL(`../src-tauri/${f}`, import.meta.url)), f);
});

test("Seitenfenster (BSD-202): Rechte gelten auch für page-*, Fenster dürfen angelegt werden", () => {
  const cap = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  assert.deepEqual(cap.windows, ["main", "page-*"]);
  assert.ok(cap.permissions.includes("core:webview:allow-create-webview-window"));
});

test("BSD-467: Opener darf nur mailto (Problem melden → Mail), Sponsors, GitHub-PRs und Issues und die Anmeldeseiten der Marktplatz-Anbieter öffnen, keine beliebigen Adressen", () => {
  const cap = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  const open = cap.permissions.filter((x) => (typeof x === "string" ? x : x.identifier).startsWith("opener:allow-open"));
  assert.equal(open.length, 1);
  assert.equal(open[0].identifier, "opener:allow-open-url");
  const urls = open[0].allow.map((a) => a.url);
  assert.deepEqual(urls.slice(0, 2), ["mailto:*", "https://github.com/sponsors/elija-7580*"]);
  // Anmeldungen (Marktplatz, 11. 12. 2026): je Anbieter ein Host, nie ein Platzhalter für beliebige Hosts.
  assert.deepEqual(urls.slice(2, 4), ["https://github.com/*/*/pull/*", "https://github.com/*/*/issues/*"]);
  assert.equal(urls[4], "https://auth.openai.com/codex/device");
  // Anmeldeseiten mit Einmal-Anfrage in der Query: nur genau dieser Pfad.
  assert.deepEqual(urls.slice(5, 8), ["https://claude.ai/oauth/authorize?*", "https://claude.com/oauth/authorize?*", "https://openrouter.ai/auth?*"]);
  for (const u of urls.slice(8)) assert.match(u, /^https:\/\/[a-z0-9.-]+\.[a-z]+\/\*$/);
  assert.ok(urls.includes("https://accounts.google.com/*"));
  assert.ok(!cap.permissions.includes("opener:default"));
});

test("BSD-138/414: Bundle und Node als Resource (kein externalBin); Shell-Plugin nur für vier feste Aufrufe", () => {
  assert.equal(conf.bundle.externalBin, undefined);
  // BSD-314: node-pty (native Datei für das Terminal) liegt daneben in node_modules/, nicht im Bundle.
  // BSD-414: die mitgelieferte Node liegt als Resource node/ bei (fetch-node.mjs), weiter kein externalBin.
  assert.deepEqual(conf.bundle.resources, { "../dist-sidecar/based-server.cjs": "based-server.cjs", "../dist-sidecar/based-main.cjs": "based-main.cjs", "../dist-sidecar/node_modules/": "node_modules/", "../dist-sidecar/node/": "node/", "../dist-sidecar/whisper/": "whisper/" });
  assert.match(conf.build.beforeBuildCommand, /@based\/desktop sidecar/);
  assert.match(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts.sidecar, /fetch-node\.mjs && node scripts\/sign-node\.mjs/);
  assert.match(conf.build.beforeDevCommand, /@based\/desktop sidecar/);
  const cap = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/local-server.json", import.meta.url), "utf8"));
  assert.deepEqual(cap.windows, ["main"]);
  for (const id of ["shell:allow-execute", "shell:allow-spawn"]) {
    const p = cap.permissions.find((x) => typeof x === "object" && x.identifier === id);
    assert.deepEqual(p.allow.map((a) => [a.name, a.cmd, a.args]), [
      ["based-node-probe", "/bin/zsh", ["-ilc", "command -v node && node --version"]],
      ["based-node-run", "/bin/zsh", ["-ilc", 'exec node "$BASED_BUNDLE" desktop']],
      ["based-node-bundled-probe", "/bin/sh", ["-c", `printf '%s\\n' "$BASED_NODE" && exec "$BASED_NODE" --version`]],
      ["based-node-bundled-run", "/bin/sh", ["-c", 'exec "$BASED_NODE" "$BASED_BUNDLE" desktop']],
    ]);
    assert.ok(p.allow.every((a) => a.sidecar !== true && Array.isArray(a.args) && a.args.every((x) => typeof x === "string")));
  }
  assert.ok(!cap.permissions.includes("shell:default") && !cap.permissions.includes("shell:allow-open"));
  const def = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  assert.ok(!JSON.stringify(def).includes("shell:"));
  assert.match(readFileSync(new URL("../src-tauri/Cargo.toml", import.meta.url), "utf8"), /tauri-plugin-shell = "2"/);
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(lib, /tauri_plugin_shell::init\(\)/);
  assert.match(lib, /desktop:\/\/install-cli/);
});

test("BSD-138: Bundle läuft mit Node; Starter anlegen, benutzen, entfernen (Temp-Verzeichnis)", async () => {
  const { execFileSync } = await import("node:child_process");
  const { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const dir = fileURLToPath(new URL("..", import.meta.url));
  execFileSync(process.execPath, ["scripts/build-sidecar.mjs"], { cwd: dir, stdio: "ignore" });
  const bundle = join(dir, "dist-sidecar", "based-server.cjs");
  assert.equal(execFileSync(process.execPath, [bundle, "cli", "--version"], { encoding: "utf8" }).trim(), "based 0.1.0");
  const home = mkdtempSync(join(tmpdir(), "based-cli-home-"));
  try {
    const run = (action, extra = {}) => {
      const out = execFileSync(process.execPath, [bundle, "desktop"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, BASED_ACTION: action, BASED_BUNDLE: bundle, ...extra } });
      return JSON.parse(/BASED_RESULT (.*)/.exec(out)[1]);
    };
    const target = join(home, ".local", "bin", "based");
    assert.equal(run("cli-status").installed, false);
    const inst = run("install-cli");
    assert.equal(inst.ok, true);
    assert.equal(inst.target, target);
    assert.equal(inst.inPath, false);
    assert.match(inst.message, /isn't in your PATH/);
    assert.equal(statSync(target).mode & 0o777, 0o755);
    assert.equal(execFileSync(target, ["--version"], { encoding: "utf8" }).trim(), "based 0.1.0");
    assert.equal(run("cli-status").installed, true);
    assert.equal(run("install-cli").ok, true); // erneut: ersetzt den eigenen Starter
    assert.equal(run("uninstall-cli").message, "Removed.");
    assert.equal(run("cli-status").installed, false);
    // fremde Datei: nicht überschreiben, nicht löschen
    const foreign = join(home, "bin-based");
    writeFileSync(foreign, "#!/bin/sh\necho mine\n");
    assert.equal(run("install-cli", { BASED_TARGET: foreign }).ok, false);
    assert.equal(run("uninstall-cli", { BASED_TARGET: foreign }).ok, false);
    // unbekannte Aktion
    assert.throws(() => run("nope"));
    // lokaler Server: dieselbe Node, meldet die Adresse, endet mit stdin
    const { spawn, spawnSync } = await import("node:child_process");
    const child = spawn(process.execPath, [bundle, "desktop"], { env: { PATH: process.env.PATH, HOME: home, BASED_ACTION: "local", BASED_PORT: "0", BASED_DB: join(home, "local.sqlite"), BASED_TOKEN: "token-0123456789abcdef", BASED_LOG_LEVEL: "warning" }, stdio: ["pipe", "pipe", "ignore"] });
    const url = await new Promise((resolve, reject) => {
      let buf = "";
      child.stdout.setEncoding("utf8").on("data", (d) => { buf += d; const m = /BASED_LOCAL_READY (\{.*\})/.exec(buf); if (m) resolve(JSON.parse(m[1]).url); });
      child.once("exit", () => reject(new Error("exited")));
    });
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(execFileSync(target === "" ? "" : process.execPath, [bundle, "cli", "config"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } }).split("\n")[0], `Server: ${url}`);
    // `based mcp` läuft je MCP-Client dauerhaft: aus der kleinen Datei allein, ohne den Server daneben zu laden
    const small = join(home, "alone", "based-server.cjs");
    mkdirSync(dirname(small));
    copyFileSync(bundle, small);
    assert.ok(statSync(small).size < 1_000_000, `based-server.cjs has ${statSync(small).size} bytes`);
    const mcp = spawn(process.execPath, [small, "cli", "mcp"], { env: { PATH: process.env.PATH, HOME: home }, stdio: ["pipe", "pipe", "ignore"] });
    const ended = new Promise((r) => mcp.once("exit", (code) => r(code)));
    const reply = new Promise((resolve, reject) => {
      let buf = "";
      mcp.stdout.setEncoding("utf8").on("data", (d) => { buf += d; if (buf.includes("\n")) resolve(JSON.parse(buf.split("\n")[0])); });
      mcp.once("exit", () => reject(new Error("based mcp exited")));
    });
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } }) + "\n");
    assert.equal((await reply).result.serverInfo.name, "based");
    mcp.stdin.end();
    assert.equal(await ended, 0);
    // der übersetzte Code liegt in einem eigenen Ordner; kaputte Einträge und ein Home ohne Schreibrecht schaden nicht
    const cache = join(home, ".cache", "based", "node");
    assert.equal(statSync(cache).mode & 0o777, 0o700);
    const entries = readdirSync(cache, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    assert.ok(entries.length > 0);
    for (const entry of entries) writeFileSync(entry, "not a cache");
    const version = (env) => execFileSync(process.execPath, [bundle, "cli", "--version"], { encoding: "utf8", cwd: dirname(small), env: { PATH: process.env.PATH, ...env } }).trim();
    assert.equal(version({ HOME: home }), "based 0.1.0");
    for (const HOME of ["/dev/null", ""]) assert.equal(version({ HOME }), "based 0.1.0");
    assert.deepEqual(readdirSync(dirname(small)), ["based-server.cjs"]);
    // alles andere braucht den großen Teil und sagt, wenn er fehlt
    const missing = spawnSync(process.execPath, [small, "cli", "--version"], { encoding: "utf8" });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /based-main\.cjs/);
    const exited = new Promise((r) => child.once("exit", (code) => r(code)));
    child.stdin.end();
    assert.equal(await exited, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("BSD-414: Node-Laufzeit – Ziel, gepinnte Prüfsumme, nie ein Build-Abbruch", async () => {
  const { NODE_SHA256, NODE_VERSION, archiveName, fetchNode, nodeTarget, nodeTargets, verifyArchive } = await import("../scripts/fetch-node.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  assert.match(NODE_VERSION, /^v2[2-9]\.\d+\.\d+$/);
  // BSD-452: Universal-Build = beide Mac-Architekturen (eine universelle Datei)
  assert.deepEqual(nodeTargets({ triple: "universal-apple-darwin" }), ["darwin-arm64", "darwin-x64"]);
  assert.deepEqual(nodeTargets({ triple: "x86_64-apple-darwin" }), ["darwin-x64"]);
  assert.deepEqual(nodeTargets({ triple: "x86_64-pc-windows-msvc" }), []);
  assert.equal(nodeTarget({ triple: "aarch64-apple-darwin" }), "darwin-arm64");
  assert.equal(nodeTarget({ triple: "x86_64-apple-darwin" }), "darwin-x64");
  assert.equal(nodeTarget({ triple: "x86_64-pc-windows-msvc" }), undefined);
  assert.equal(nodeTarget({ platform: "darwin", arch: "arm64" }), "darwin-arm64");
  assert.equal(nodeTarget({ platform: "win32", arch: "x64" }), undefined);
  for (const v of Object.values(NODE_SHA256)) assert.match(v, /^[0-9a-f]{64}$/);
  assert.equal(archiveName("darwin-arm64"), `node-${NODE_VERSION}-darwin-arm64.tar.gz`);
  assert.equal(verifyArchive("darwin-arm64", Buffer.from("not node")), false);
  const dir = mkdtempSync(join(tmpdir(), "based-node-"));
  try {
    const logs = [];
    // kein Netz / falsche Datei: kein Abbruch, nur README (die App nimmt dann die Node des Nutzers)
    const offline = await fetchNode({ out: join(dir, "out"), cache: join(dir, "cache"), target: "darwin-arm64", fetcher: async () => { throw new Error("offline"); }, log: (m) => logs.push(m) });
    assert.equal(offline, false);
    const bad = await fetchNode({ out: join(dir, "out"), cache: join(dir, "cache"), target: "darwin-arm64", fetcher: async () => new Response("evil"), log: (m) => logs.push(m) });
    assert.equal(bad, false);
    assert.ok(logs.some((l) => l.includes("checksum mismatch")));
    assert.equal(existsSync(join(dir, "out", "README.txt")), true);
    assert.equal(existsSync(join(dir, "out", "bin", "node")), false);
    assert.equal(await fetchNode({ out: join(dir, "out"), cache: join(dir, "cache"), target: undefined, log: () => {} }), false);
    // universal: fehlt eine Architektur, liegt gar keine Node bei (alles oder nichts)
    assert.equal(await fetchNode({ out: join(dir, "out"), cache: join(dir, "cache"), targets: ["darwin-arm64", "darwin-x64"], fetcher: async () => new Response("evil"), log: () => {} }), false);
    assert.equal(existsSync(join(dir, "out", "bin", "node")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("Info.plist: Mikrofon und Systemton für Aufnahmen, Spracherkennung für das Chat-Diktat", () => {
  const plist = readFileSync(new URL("../src-tauri/Info.plist", import.meta.url), "utf8");
  assert.match(plist, /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
  assert.match(plist, /<key>NSAudioCaptureUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
  // Diktieren im Chat: ohne diesen Satz lehnt WebKit die Spracherkennung ab, ohne zu fragen (28.12.2026).
  assert.match(plist, /<key>NSSpeechRecognitionUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
});

// BSD-453: Die App ist mit Hardened Runtime signiert (auch ad hoc). Ohne das Recht audio-input verweigert macOS das
// Mikrofon ohne Rückfrage – die Usage-Description allein reicht nicht.
test("Entitlements: Mikrofon-Recht der App, in beiden Kanälen eingebunden", () => {
  const ent = readFileSync(new URL("../src-tauri/Entitlements.plist", import.meta.url), "utf8");
  assert.match(ent, /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/);
  assert.equal((ent.match(/<key>/g) ?? []).length, 1, "nur so viel wie nötig");
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.equal(conf.bundle.macOS.entitlements, "Entitlements.plist");
  // Das Beta-Overlay wird über tauri.conf.json gelegt und darf bundle.macOS nicht ersetzen.
  const beta = JSON.parse(readFileSync(new URL("../src-tauri/tauri.beta.conf.json", import.meta.url), "utf8"));
  assert.equal(beta.bundle?.macOS, undefined);
});

// BSD-231 (Elija 17.11.): whisper.cpp liegt der App bei – gebaut aus dem gepinnten Stand, nie ein Build-Abbruch.
test("whisper.cpp: Ziele, cmake-Argumente, Cache, universelle Datei, Fehler brechen den Build nicht ab", async () => {
  const { buildWhisper, cmakeArgs, whisperArchs, WHISPER_COMMIT, WHISPER_VERSION, MACOS_MIN } = await import("../scripts/build-whisper.mjs");
  const { fatArchs } = await import("../scripts/macho.mjs");
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  assert.deepEqual(whisperArchs({ triple: "universal-apple-darwin" }), ["arm64", "x86_64"]);
  assert.deepEqual(whisperArchs({ triple: "aarch64-apple-darwin" }), ["arm64"]);
  assert.deepEqual(whisperArchs({ triple: "x86_64-unknown-linux-gnu" }), []);
  assert.deepEqual(whisperArchs({ platform: "darwin", arch: "x64" }), ["x86_64"]);
  assert.deepEqual(whisperArchs({ platform: "linux", arch: "x64" }), []);
  assert.equal(MACOS_MIN, conf.bundle.macOS.minimumSystemVersion);
  const args = cmakeArgs({ src: "/s", build: "/b", arch: "x86_64" });
  for (const a of ["-DCMAKE_OSX_ARCHITECTURES=x86_64", "-DBUILD_SHARED_LIBS=OFF", "-DGGML_NATIVE=OFF", "-DGGML_METAL_EMBED_LIBRARY=ON", "-DWHISPER_CURL=OFF"]) assert.ok(args.includes(a), a);
  assert.match(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts.sidecar, /build-whisper\.mjs && node scripts\/fetch-node\.mjs/);

  const dir = mkdtempSync(join(tmpdir(), "based-whisper-build-"));
  try {
    // Doppel für git/cmake: legt Quellstand und „Programm“ (Mach-O-Kopf der Architektur) an und zählt die Aufrufe.
    const macho = (cpu) => { const b = Buffer.alloc(64); b.writeUInt32LE(0xfeedfacf, 0); b.writeInt32LE(cpu, 4); return b; };
    const calls = [];
    let commit = WHISPER_COMMIT;
    const run = (cmd, a) => {
      calls.push([cmd, ...a].join(" "));
      if (cmd === "git" && a.includes("rev-parse")) { if (!existsSync(join(a[1], "LICENSE"))) throw new Error("no repo"); return commit + "\n"; }
      if (cmd === "git" && a.includes("clone")) { mkdirSync(a.at(-1), { recursive: true }); writeFileSync(join(a.at(-1), "LICENSE"), "MIT"); return ""; }
      if (cmd === "cmake" && a[0] === "--build") {
        const arch = /-(arm64|x86_64)$/.exec(a[1])[1];
        mkdirSync(join(a[1], "bin"), { recursive: true });
        writeFileSync(join(a[1], "bin", "whisper-cli"), macho(arch === "arm64" ? 0x0100000c : 0x01000007));
      }
      return "";
    };
    const log = [];
    const o = { out: join(dir, "out"), cache: join(dir, "cache"), run, log: (m) => log.push(m) };
    assert.equal(await buildWhisper({ ...o, archs: [] }), false);
    assert.equal(existsSync(join(dir, "out", "README.txt")), true);
    assert.equal(await buildWhisper({ ...o, archs: ["arm64", "x86_64"] }), true);
    assert.deepEqual(fatArchs(readFileSync(join(dir, "out", "whisper-cli"))).map((a) => a.name).sort(), ["arm64", "x86_64"]);
    assert.equal(readFileSync(join(dir, "out", "LICENSE"), "utf8"), "MIT");
    assert.ok(calls.some((c) => c.includes(`--branch ${WHISPER_VERSION}`)));
    // zweiter Lauf: aus dem Cache, ohne git und cmake
    const before = calls.length;
    assert.equal(await buildWhisper({ ...o, archs: ["arm64", "x86_64"] }), true);
    assert.equal(calls.length, before);
    // falscher Commit (Tag verschoben) oder Fehler von cmake: kein Programm, kein Abbruch
    commit = "0".repeat(40);
    assert.equal(await buildWhisper({ ...o, cache: join(dir, "cache2"), archs: ["arm64"] }), false);
    assert.equal(existsSync(join(dir, "out", "whisper-cli")), false);
    commit = WHISPER_COMMIT;
    const failing = (cmd, a) => { if (cmd === "cmake") throw Object.assign(new Error("cmake failed"), { stderr: "CMake Error: no compiler" }); return run(cmd, a); };
    assert.equal(await buildWhisper({ ...o, cache: join(dir, "cache3"), run: failing, archs: ["arm64"] }), false);
    assert.equal(existsSync(join(dir, "out", "whisper-cli")), false);
    assert.match(log.at(-1), /build failed .*no compiler/);
    // Signierplan: whisper-cli mit Hardened Runtime, ohne besondere Rechte
    const { signTargets } = await import("../scripts/sign-node.mjs");
    mkdirSync(join(dir, "dist", "whisper"), { recursive: true });
    writeFileSync(join(dir, "dist", "whisper", "whisper-cli"), "x");
    assert.deepEqual(signTargets(join(dir, "dist")), [{ path: join(dir, "dist", "whisper", "whisper-cli"), entitlements: false }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Elija 17.11.: Die Notizen von beta 0.2.4 (33 Zeilen) machten den Update-Dialog unbedienbar. Der oberste Abschnitt
// von docs/beta/RELEASE_NOTES.md geht in latest.json (Workflow: awk '/^## /{n++; next} n==1') – er bleibt kurz.
test("Beta-Release-Notes: oberster Abschnitt passt in den Update-Dialog (≤ 8 Zeilen, je ≤ 110 Zeichen)", () => {
  const notes = readFileSync(new URL("../../../docs/beta/RELEASE_NOTES.md", import.meta.url), "utf8");
  let n = 0;
  const top = notes.split("\n").filter((l) => { if (/^## /.test(l)) { n += 1; return false; } return n === 1; }).filter((l) => l.trim() !== "");
  assert.ok(top.length >= 1 && top.length <= 8, `${top.length} lines`);
  for (const l of top) {
    assert.ok(l.length <= 110, `${l.length} chars: ${l}`);
    assert.match(l, /^- \S/, `one point per line, no wrapped lines: ${l}`);
  }
});

// BSD-542: latest.json der Beta bekommt nur die Kurzfassung (der Dialog von 0.2.2–0.2.4 scrollt nicht).
test("BSD-542: Kurzfassung der Beta-Notizen für den Updater – höchstens 3 Punkte à 80 Zeichen, Workflow nutzt sie", async () => {
  const { shortNotes, topSection } = await import("../scripts/beta-notes.mjs");
  const notes = readFileSync(new URL("../../../docs/beta/RELEASE_NOTES.md", import.meta.url), "utf8");
  const short = shortNotes(notes).split("\n");
  assert.ok(short.length >= 1 && short.length <= 3, short.join("\n"));
  for (const l of short) {
    assert.ok([...l].length <= 82, `${[...l].length}: ${l}`); // „• “ + 80
    assert.match(l, /^• \S/);
  }
  assert.equal(short[0].slice(2, 22), topSection(notes)[0].replace(/^- /, "").slice(0, 20)); // die ersten Punkte des obersten Abschnitts
  const long = "## 1\n\n- " + "word ".repeat(40) + "\n- two\n- three\n- four\n## old\n- no";
  assert.deepEqual(shortNotes(long).split("\n").map((l) => [...l].length <= 82), [true, true, true]);
  assert.equal(shortNotes(long).split("\n").length, 3);
  assert.ok(shortNotes(long).startsWith("• word word") && shortNotes(long).split("\n")[0].endsWith(" …"));
  assert.equal(shortNotes("# nothing\n"), "• Small fixes and improvements");
  const wf = readFileSync(new URL("../../../ci/github-actions-desktop-beta.yml", import.meta.url), "utf8");
  assert.match(wf, /beta-notes\.mjs docs\/beta\/RELEASE_NOTES\.md --short > dist\/notes-short\.md/);
  assert.match(wf, /--arg notes "\$\(cat dist\/notes-short\.md\)"/);
});

// Beta-Agent 18.11.: Der aktive Workflow (.github/workflows/desktop-beta.yml) lief nach BSD-514 noch mit
// APP_NAME „Based Beta“ – tauri baut aber „Based Notes Beta.app“, der nächste Beta-Build wäre an „Signatur prüfen“
// gescheitert. Aktiver Workflow und Vorlage müssen ab Zeile 4 gleich sein, APP_NAME = productName des Overlays.
test("Beta-Workflow: aktiv = Vorlage, APP_NAME passt zum productName", () => {
  const tpl = readFileSync(new URL("../../../ci/github-actions-desktop-beta.yml", import.meta.url), "utf8");
  const active = readFileSync(new URL("../../../.github/workflows/desktop-beta.yml", import.meta.url), "utf8");
  const body = (s) => s.split("\n").slice(3).join("\n");
  assert.equal(body(active), body(tpl));
  const beta = JSON.parse(readFileSync(new URL("../src-tauri/tauri.beta.conf.json", import.meta.url), "utf8"));
  assert.match(active, new RegExp(`APP_NAME: ${beta.productName}\\n`));
  assert.match(active, /--arg notes "\$\(cat dist\/notes-short\.md\)"/);
  // Beta-Agent 18.11.: mit Secrets wird auch die DMG-Hülle signiert, notarisiert und gestapelt (Go/No-Go Punkt 1).
  const dmgStep = active.slice(active.indexOf("- name: DMG"), active.indexOf("actions/upload-artifact"));
  assert.match(dmgStep, /APPLE_SIGNING_IDENTITY: \$\{\{ secrets\.APPLE_SIGNING_IDENTITY \}\}/);
  assert.match(dmgStep, /codesign --force --sign "\$APPLE_SIGNING_IDENTITY" --timestamp[^\n]*dist\/Based-Notes-Beta\.dmg/);
  assert.match(dmgStep, /xcrun notarytool submit dist\/Based-Notes-Beta\.dmg/);
  assert.match(dmgStep, /xcrun stapler staple dist\/Based-Notes-Beta\.dmg/);
  // signiert wird vor der Kopie unter altem Namen, damit beide Dateien gleich sind
  assert.ok(dmgStep.indexOf("stapler staple") < dmgStep.indexOf("cp dist/Based-Notes-Beta.dmg dist/Based-Beta.dmg"));
});

// Beta-Release (16.11.2026): eigene App-Identität „Based Beta“, neben Based Next installierbar, eigener Update-Kanal.
// BSD-514 (17.11.): sichtbarer Name „Based Notes Beta“; Bundle-ID und Updater-Kanal bleiben (Daten und Updates der Tester).
test("Beta-Overlay: eigener Name, eigene Bundle-ID, Updater auf beta-latest", () => {
  const beta = JSON.parse(readFileSync(new URL("../src-tauri/tauri.beta.conf.json", import.meta.url), "utf8"));
  assert.equal(beta.productName, "Based Notes Beta");
  assert.equal(beta.identifier, "com.friedrich-ulrich.based.beta");
  assert.notEqual(beta.identifier, conf.identifier);
  assert.equal(beta.app.windows[0].title, "Based Notes Beta");
  // Das Overlay ersetzt das Fenster-Array ganz (JSON Merge Patch): alles außer dem Titel muss gleich bleiben.
  assert.deepEqual({ ...beta.app.windows[0], title: conf.app.windows[0].title }, conf.app.windows[0]);
  assert.equal(beta.plugins.updater.pubkey, conf.plugins.updater.pubkey);
  assert.deepEqual(beta.plugins.updater.endpoints, ["https://github.com/elija-7580/Based/releases/download/beta-latest/latest.json"]);
});

// BSD-452: universelle Node (arm64 + x86_64) ohne Xcode bauen und prüfen – wie lipo -create / lipo -info.
test("BSD-452: Mach-O universal – zusammenfügen, Slices ausgerichtet, Prüfschritt findet beide Architekturen", async () => {
  const { CPU_TYPE_ARM64, CPU_TYPE_X86_64, fatArchs, makeFat, thinArch } = await import("../scripts/macho.mjs");
  const { checkNode, nodePath } = await import("../scripts/check-node.mjs");
  const thin = (cputype, cpusubtype, size, fill) => {
    const b = Buffer.alloc(size, fill);
    b.writeUInt32LE(0xfeedfacf, 0);
    b.writeInt32LE(cputype, 4);
    b.writeInt32LE(cpusubtype, 8);
    return b;
  };
  const arm = thin(CPU_TYPE_ARM64, 0, 5000, 1), x64 = thin(CPU_TYPE_X86_64, 3, 7000, 2);
  assert.deepEqual(thinArch(arm), { cputype: CPU_TYPE_ARM64, cpusubtype: 0, name: "arm64" });
  assert.equal(thinArch(Buffer.from("#!/bin/sh\n")), undefined);
  const fat = makeFat([arm, x64]);
  const archs = fatArchs(fat);
  assert.deepEqual(archs.map((a) => [a.name, a.align, a.valid]), [["x86_64", 12, true], ["arm64", 14, true]]);
  assert.equal(archs[0].offset % 4096, 0);
  assert.equal(archs[1].offset % 16384, 0);
  assert.equal(archs[0].cpusubtype, 3);
  // jede Slice unverändert an ihrem Platz
  assert.ok(fat.subarray(archs[1].offset, archs[1].offset + archs[1].size).equals(arm));
  assert.ok(fat.subarray(archs[0].offset, archs[0].offset + archs[0].size).equals(x64));
  assert.throws(() => makeFat([arm, arm]), /duplicate/);
  assert.throws(() => makeFat([Buffer.from("nope")]), /Mach-O/);
  // Prüfschritt
  assert.deepEqual(checkNode(fat), { ok: true, archs: ["x86_64", "arm64"], missing: [], broken: [] });
  assert.deepEqual(checkNode(arm), { ok: false, archs: ["arm64"], missing: ["x86_64"], broken: [] });
  assert.equal(checkNode(arm, ["arm64"]).ok, true);
  const cut = fat.subarray(0, archs[1].offset + 10);
  assert.deepEqual(checkNode(cut).broken, ["arm64"]);
  assert.equal(nodePath("/nonexistent/Based Beta.app/x"), "/nonexistent/Based Beta.app/x");
});

// BSD-433: Node signieren (Hardened Runtime, Entitlements) und die fertige App prüfen – vorbereitet, ohne Secrets.
test("BSD-433: Entitlements nur so weit wie nötig, Signierplan, Server startet aus dem Bundle mit leerem PATH", async () => {
  const { mkdtempSync, mkdirSync, rmSync, symlinkSync, copyFileSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const ent = readFileSync(new URL("../src-tauri/node.entitlements", import.meta.url), "utf8");
  const keys = [...ent.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1]).sort();
  assert.deepEqual(keys, ["com.apple.security.cs.allow-jit", "com.apple.security.cs.allow-unsigned-executable-memory", "com.apple.security.cs.disable-library-validation"]);
  assert.equal([...ent.matchAll(/<key>/g)].length, 3); // nichts sonst (kein get-task-allow, kein Debugger)

  const { keychainCommands, signCommands, signTargets, ENTITLEMENTS } = await import("../scripts/sign-node.mjs");
  // Developer ID: eigener temporärer Schlüsselbund, codesign darf ohne Rückfrage, danach gelöscht
  const kc = keychainCommands("/tmp/k.keychain-db", "/tmp/c.p12", "pw", "kpw");
  assert.deepEqual(kc.setup.map((a) => a[0]), ["create-keychain", "set-keychain-settings", "unlock-keychain", "import", "set-key-partition-list"]);
  assert.ok(kc.setup[3].includes("/usr/bin/codesign"));
  assert.deepEqual(kc.cleanup, [["delete-keychain", "/tmp/k.keychain-db"]]);
  const dist = mkdtempSync(join(tmpdir(), "based-sign-"));
  try {
    mkdirSync(join(dist, "node", "bin"), { recursive: true });
    writeFileSync(join(dist, "node", "bin", "node"), "");
    for (const a of ["darwin-arm64", "darwin-x64", "linux-x64"]) {
      const d = join(dist, "node_modules", "@homebridge", "node-pty-prebuilt-multiarch", "prebuilds", a);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "pty.node"), "");
      if (a.startsWith("darwin")) writeFileSync(join(d, "spawn-helper"), "");
    }
    const targets = signTargets(dist);
    assert.equal(targets.length, 5); // node + 2 × (pty.node, spawn-helper); Linux-Prebuilds nicht
    assert.deepEqual(targets[0], { path: join(dist, "node", "bin", "node"), entitlements: true });
    assert.ok(targets.slice(1).every((t) => !t.entitlements && /darwin-/.test(t.path)));
    const adhoc = signCommands(targets, "-");
    assert.deepEqual(adhoc[0], ["--force", "--options", "runtime", "--entitlements", ENTITLEMENTS, "--sign", "-", targets[0].path]);
    assert.ok(adhoc.every((a) => !a.includes("--timestamp")));
    const devid = signCommands(targets, "Developer ID Application: X (TEAM123456)");
    assert.ok(devid.every((a) => a.includes("--timestamp") && a.includes("runtime")));
    assert.ok(devid.slice(1).every((a) => !a.includes("--entitlements")));
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
  // ohne BASED_SIGN_NODE=1 tut das Skript nichts (lokale Builds unverändert)
  const dir = fileURLToPath(new URL("..", import.meta.url));
  const skipped = execFileSync(process.execPath, ["scripts/sign-node.mjs"], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.match(skipped, /skipped/);

  // Server aus einer nachgebauten .app, Node aus dem Bundle, ohne PATH
  const { startBundledServer } = await import("../scripts/verify-app.mjs");
  execFileSync(process.execPath, ["scripts/build-sidecar.mjs"], { cwd: dir, stdio: "ignore" });
  const app = mkdtempSync(join(tmpdir(), "based-app-"));
  try {
    const res = join(app, "Contents", "Resources");
    mkdirSync(join(res, "node", "bin"), { recursive: true });
    symlinkSync(process.execPath, join(res, "node", "bin", "node"));
    for (const file of ["based-server.cjs", "based-main.cjs"]) copyFileSync(join(dir, "dist-sidecar", file), join(res, file));
    assert.match(await startBundledServer(app), /^http:\/\/127\.0\.0\.1:\d+$/);
    // ohne den großen Teil oder ganz ohne Bundle: klare Meldung statt Hängen
    rmSync(join(res, "based-main.cjs"));
    await assert.rejects(startBundledServer(app, { timeoutMs: 10_000 }), /based-main\.cjs/);
    rmSync(join(res, "based-server.cjs"));
    await assert.rejects(startBundledServer(app, { timeoutMs: 10_000 }), /exited/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});


test("Elija 12. 12.: Links mit target=_blank gehen über open_external, nicht über das gesperrte shell|open", () => {
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(lib, /a\.removeAttribute\("target"\)/);
  assert.match(lib, /invoke\("open_external", \{ url: p\.url \}\)/);
  assert.match(lib, /generate_handler!\[[^\]]*\bopen_external\b[^\]]*\]/);
  assert.match(lib, /js_init_script\(LINKS_JS/);
  assert.match(lib, /\.on_new_window\(/);
  const def = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  assert.ok(!JSON.stringify(def).includes("shell:"));
});

test("Etappe 1 (12. 12.): based://-Links öffnen die App (Schema in Info.plist, Abholung über take_open_links)", () => {
  const plist = readFileSync(new URL("../src-tauri/Info.plist", import.meta.url), "utf8");
  assert.match(plist, /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>based<\/string>/);
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(lib, /RunEvent::Opened/);
  assert.match(lib, /generate_handler!\[[^\]]*\btake_open_links\b[^\]]*\]/);
});

test("Meeting-Aufnahme 14. 12.: Mikrofon und Systemton – Rechte, Texte und Befehle der Hülle", () => {
  const plist = readFileSync(new URL("../src-tauri/Info.plist", import.meta.url), "utf8");
  assert.match(plist, /<key>NSMicrophoneUsageDescription<\/key>/);
  assert.match(plist, /<key>NSAudioCaptureUsageDescription<\/key>/);
  const ent = readFileSync(new URL("../src-tauri/Entitlements.plist", import.meta.url), "utf8");
  assert.match(ent, /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/);
  assert.equal(conf.bundle.macOS.entitlements, "Entitlements.plist");
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  for (const cmd of ["system_audio_status", "system_audio_start", "system_audio_take", "system_audio_stop"]) {
    assert.match(lib, new RegExp(`generate_handler!\\[[^\\]]*\\b${cmd}\\b`), cmd);
  }
  const cargo = readFileSync(new URL("../src-tauri/Cargo.toml", import.meta.url), "utf8");
  const mac = cargo.split("[target.'cfg(target_os = \"macos\")'.dependencies]")[1]?.split("\n[")[0] ?? "";
  assert.match(mac, /^cpal = "0\.18"$/m);
});

test("Mail 22. 12.: Hinweise des Systems und Zahl am Dock – Plugin eingebunden, Rechte da", () => {
  const cap = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
  assert.ok(cap.permissions.includes("notification:default") && cap.permissions.includes("core:window:allow-set-badge-count"));
  assert.match(readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8"), /\.plugin\(tauri_plugin_notification::init\(\)\)/);
  assert.match(readFileSync(new URL("../src-tauri/Cargo.toml", import.meta.url), "utf8"), /^tauri-plugin-notification = "2"$/m);
});

test("Start der Mac-App: Befehle, die Prozesse starten oder im Takt andere Dienste fragen, laufen nicht im Hauptthread", () => {
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  for (const cmd of ["system_audio_status", "mic_users", "power_on_battery"]) {
    assert.match(lib, new RegExp(`#\\[tauri::command\\(async\\)\\]\\nfn ${cmd}\\(`), cmd);
  }
});

test("YouTube in Seiten: Zwischenseite nur auf diesem Gerät, eingebunden und erreichbar für die Oberfläche", () => {
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(lib, /generate_handler!\[[^\]]*\bvideo_player_address\b/);
  const player = readFileSync(new URL("../src-tauri/src/player.rs", import.meta.url), "utf8");
  assert.match(player, /TcpListener::bind\(\(Ipv4Addr::LOCALHOST, 0\)\)/);
  assert.match(player, /frame-src https:\/\/www\.youtube-nocookie\.com\\r/);
});
