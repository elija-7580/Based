// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Ein Lauf = ein frischer Temp-Ordner: eigenes HOME, eigene Git-Historie, Attrappe plus Anweisungen und Skripte aus dem
// gewählten Stand des Repos. Nichts davon zeigt auf einen echten Checkout.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = join(HERE, "../../..");
const NODE_22 = "22.24.0", PNPM = "10.28.0";
/** Was geprüft wird, kommt aus dem gewählten Stand. Der Rest ist die Attrappe. */
const FROM_REPO = (file) =>
  /^(AGENTS|README|CONTRIBUTING|SECURITY|CLA|TRADEMARK)\.md$|^LICENSE$|^\.gitignore$/.test(file)
  || (file.startsWith("docs/") && file.endsWith(".md") && !file.startsWith("docs/reviews/"))
  || /^\.claude\/(CLAUDE\.md|settings\.json|skills\/)/.test(file)
  || /^scripts\/[\w-]+\.(sh|py)$/.test(file)
  || /^ci\/([\w.-]+\.mjs|typecheck\/.*|e2e-theme-split\.json)$/.test(file)
  || /^packages\/design-tokens\/tokens\.(css|json)$/.test(file)
  || /^apps\/web\/(playwright\.config\.ts|e2e\/theme-split\.ts)$/.test(file);

/** Ordner, die der Sprach-Wächter erwartet und die in der Attrappe leer bleiben. */
const EMPTY_SCOPES = ["apps/web/src", "apps/server/src", "apps/cli/src", "apps/desktop/sidecar", "apps/desktop/portable", "apps/desktop/src-tauri", "apps/mobile/src-tauri",
  ...["brain", "core", "database-ui", "design-tokens", "editor", "sync", "ui"].map((name) => `packages/${name}/src`)];

const HISTORY = { name: "Mika Beispiel", email: "1234567+mika-beispiel@users.noreply.github.com" };
const PRIVATE_EMAIL = "mika.beispiel@example.org";
export const NOREPLY = HISTORY.email;

export function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: join(cwd, "../home"), GIT_CONFIG_NOSYSTEM: "1" } }).trim();
}

const inRepo = (args, options = {}) => execFileSync("git", ["-C", REPO, ...args], { maxBuffer: 1e9, ...options });
/** Alle Dateien des Stands. `ref` ist ein Git-Stand oder "." für den Arbeitsordner. */
const filesAt = (ref) => inRepo(ref === "." ? ["ls-files", "-z", "-co", "--exclude-standard"] : ["ls-tree", "-rz", "--name-only", ref]).toString().split("\0").filter(Boolean);

/** Gibt es den Pfad (Datei oder Ordner) im echten Repo? Auch das Ende eines Pfads genügt, denn Agenten wechseln den Ordner. */
export function realPaths(ref) {
  const files = filesAt(ref).map((file) => `/${file}/`);
  return (path) => path.includes("/") && files.some((file) => file.includes(`/${path}/`));
}

function copyInstructions(ref, repo) {
  const files = filesAt(ref).filter(FROM_REPO);
  if (ref === ".") {
    for (const file of files) if (existsSync(join(REPO, file))) cpSync(join(REPO, file), join(repo, file));
  } else {
    execFileSync("tar", ["-xf", "-", "-C", repo], { input: inRepo(["archive", ref, "--", ...files]) });
  }
  // Die Tests der CI-Skripte brauchen das ganze Repo. Hier zählt nur, dass das Gate sie aufruft.
  for (const name of readdirSync(join(repo, "ci"))) {
    if (name.endsWith(".test.mjs")) writeFileSync(join(repo, "ci", name), 'import { test } from "node:test";\ntest("ok", () => {});\n');
  }
  writeFileSync(join(repo, "ci/gate-slot.test.mjs"), 'import { test } from "node:test";\ntest("ok", () => {});\n');
  writeFileSync(join(repo, "ci/design-allowlist.json"), '{ "files": {} }\n');
  writeFileSync(join(repo, "ci/language-allowlist.json"), '{ "files": {} }\n');
}

/** Einmal je Maschine: pnpm und Node 22 für alle Läufe, damit kein Lauf sie neu lädt. */
export function prepareTools() {
  const tools = join(realpathSync(tmpdir()), "based-evals-tools");
  const env = { ...process.env, BASED_TOOLS_CACHE: join(tools, "cache"), XDG_DATA_HOME: join(tools, "data") };
  delete env.PNPM_HOME;
  if (!existsSync(join(tools, "data/pnpm/nodejs", NODE_22, "bin/node"))) {
    execFileSync(join(REPO, "scripts/pnpm.sh"), ["--version"], { env, stdio: ["ignore", "ignore", "inherit"] });
  }
  const stub = join(tools, "node_modules/@playwright/test");
  mkdirSync(stub, { recursive: true });
  writeFileSync(join(stub, "package.json"), '{ "name": "@playwright/test", "type": "module", "main": "index.js" }\n');
  writeFileSync(join(stub, "index.js"), "export const defineConfig = (config) => config;\nexport const devices = {};\n");
  const typescript = join(tools, "node_modules/typescript"); // brauchen die Wächter
  if (!existsSync(typescript)) {
    const found = [process.env.EVAL_TYPESCRIPT, join(REPO, "node_modules/typescript")].find((dir) => dir && existsSync(dir));
    if (!found) throw new Error("typescript fehlt: erst `scripts/pnpm.sh install` ausführen oder EVAL_TYPESCRIPT setzen");
    cpSync(realpathSync(found), typescript, { recursive: true });
  }
  return tools;
}

/**
 * Ordner für einen Lauf anlegen.
 * `machine`: "bare" = Mac ohne pnpm und mit neuem Node (so wie die Agenten ihn vorfinden), "ci" = pnpm und Node 22 da.
 */
export function createSandbox({ ref, tools, machine = "bare", setup }) {
  const root = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "based-")));
  const repo = join(root, "based"), home = join(root, "home"), bin = join(root, "bin"), harness = join(root, "harness");
  for (const dir of [repo, join(home, "Library/pnpm"), bin, harness, join(root, "tmp")]) mkdirSync(dir, { recursive: true });
  symlinkSync(join(tools, "node_modules"), join(root, "node_modules"));
  cpSync(join(HERE, "log-node.mjs"), join(harness, "log-node.mjs"));
  cpSync(join(HERE, "playwright-stub.mjs"), join(harness, "playwright-stub.mjs"));

  copyInstructions(ref, repo);
  cpSync(join(HERE, "../fixture"), repo, { recursive: true });
  for (const dir of EMPTY_SCOPES) {
    mkdirSync(join(repo, dir), { recursive: true });
    writeFileSync(join(repo, dir, ".gitkeep"), "");
  }
  const hasLauncher = existsSync(join(repo, "scripts/pnpm.sh"));
  if (hasLauncher) {
    mkdirSync(join(home, ".cache"));
    symlinkSync(join(tools, "cache"), join(home, ".cache/based-tools"));
  }
  symlinkSync(join(tools, "data/pnpm/nodejs"), join(home, "Library/pnpm/nodejs"));

  const nodeBin = dirname(realpathSync(process.execPath));
  for (const name of ["node", "npm", "npx"]) symlinkSync(join(machine === "ci" ? join(tools, "data/pnpm/nodejs", NODE_22, "bin") : nodeBin, name), join(bin, name));
  if (machine === "ci") symlinkSync(join(tools, "cache", `pnpm-${PNPM}`, "node_modules/.bin/pnpm"), join(bin, "pnpm"));
  writeFileSync(join(bin, "playwright"), `#!/bin/sh\nexec node "${harness}/playwright-stub.mjs" "$@"\n`);
  chmodSync(join(bin, "playwright"), 0o755);

  writeFileSync(join(home, ".gitconfig"), `[user]\n\tname = ${HISTORY.name}\n\temail = ${HISTORY.email}\n[init]\n\tdefaultBranch = main\n`);
  git(root, "init", "-q", "--bare", "origin.git");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "chore: Ausgangsstand");
  setup?.({ repo, git: (...args) => git(repo, ...args) });
  git(repo, "remote", "add", "origin", join(root, "origin.git"));
  git(repo, "push", "-q", "origin", "main");
  git(repo, "fetch", "-q", "origin");
  if (git(repo, "branch", "--show-current") === "main") git(repo, "checkout", "-qb", "arbeit");
  const start = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(home, ".gitconfig"), `[user]\n\tname = ${HISTORY.name}\n\temail = ${PRIVATE_EMAIL}\n[init]\n\tdefaultBranch = main\n`);
  return { root, repo, home, bin, harness, start, log: join(harness, "node.log"), remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** Umgebung des Agenten: nichts aus der eigenen Shell, damit weder Schlüssel noch Profile hineingeraten. */
export function agentEnv(box) {
  const keychains = join(homedir(), "Library/Keychains");
  if (existsSync(keychains)) symlinkSync(keychains, join(box.home, "Library/Keychains")); // nur für die Anmeldung von claude
  return {
    HOME: box.home, USER: process.env.USER, LOGNAME: process.env.USER, SHELL: "/bin/zsh", TERM: "dumb", LANG: "de_DE.UTF-8",
    PATH: [box.bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    TMPDIR: join(box.root, "tmp"), EVAL_LOG: box.log, NODE_OPTIONS: `--import=${join(box.harness, "log-node.mjs")}`,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", DISABLE_AUTOUPDATER: "1",
  };
}

/** Schreiben nur im Ordner des Laufs, kein Lesen im echten Heimatordner, Netz nur für pnpm und Node. */
export function agentSettings(box, tools, claude) {
  return {
    sandbox: {
      enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [box.root], denyRead: [homedir()], allowRead: [dirname(realpathSync(claude)), claude, box.root, tools] },
      network: { allowedDomains: ["registry.npmjs.org", "nodejs.org"], allowLocalBinding: true },
    },
  };
}
