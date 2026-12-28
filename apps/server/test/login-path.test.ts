// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der lokale Server der Mac-App wartet ab dem zweiten Start nicht mehr auf die Login-Shell. Ein veralteter, kaputter oder
// fremder Merkzettel darf nie dazu führen, dass Programme fehlen.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loginPathFile, rememberedLoginPath, rememberLoginPath, useLoginPath } from "../src/login-path.js";

let dir: string, file: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "based-login-path-")); file = join(dir, "p.json"); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(process.platform === "win32")("PATH der Login-Shell vom letzten Start", () => {
  const env = (): NodeJS.ProcessEnv => ({ PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" });
  const never = new Promise<string | undefined>(() => undefined);

  it("erster Start wartet auf die Shell und merkt sich ihren PATH (0600), der zweite wartet nicht", async () => {
    const first = env();
    await useLoginPath({ env: first, file, fresh: Promise.resolve("/opt/a:/usr/bin"), changed: () => { throw new Error("nichts zu ändern"); } });
    expect(first.PATH).toBe("/opt/a:/usr/bin:/bin");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["p.json"]);
    const second = env();
    await useLoginPath({ env: second, file, fresh: never, changed: () => undefined });
    expect(second.PATH).toBe("/opt/a:/usr/bin:/bin");
  });

  it("nennt die Shell etwas anderes, gilt das noch in diesem Lauf und beim nächsten Start; Altes bleibt nicht stehen", async () => {
    rememberLoginPath(file, "/bin/zsh", "/opt/old:/usr/bin");
    let answer!: (p: string) => void, changed = 0;
    const e = env();
    const { settled } = await useLoginPath({ env: e, file, fresh: new Promise((r) => { answer = r; }), changed: () => { changed++; expect(e.PATH).toBe("/opt/new:/usr/bin:/bin"); } });
    expect(e.PATH).toBe("/opt/old:/usr/bin:/bin");
    answer("/opt/new");
    await settled;
    expect(changed).toBe(1);
    expect(rememberedLoginPath(file, "/bin/zsh")).toBe("/opt/new");
  });

  it("gleiche Antwort ändert nichts; schweigt die Shell, bleibt der gemerkte PATH", async () => {
    rememberLoginPath(file, "/bin/zsh", "/opt/a");
    for (const fresh of [Promise.resolve("/opt/a"), Promise.resolve(undefined), Promise.reject<string>(new Error("x"))]) {
      const e = env();
      const { settled } = await useLoginPath({ env: e, file, fresh, changed: () => { throw new Error("nichts zu ändern"); } });
      await settled;
      expect(e.PATH).toBe("/opt/a:/usr/bin:/bin");
      expect(rememberedLoginPath(file, "/bin/zsh")).toBe("/opt/a");
    }
  });

  it("ohne gültigen Merkzettel wartet der Start wie bisher", async () => {
    const write = (text: string, mode = 0o600) => { rmSync(file, { force: true }); writeFileSync(file, text); chmodSync(file, mode); };
    const good = JSON.stringify({ shell: "/bin/zsh", path: "/opt/a" });
    write(good);
    expect(rememberedLoginPath(file, "/bin/zsh")).toBe("/opt/a");
    expect(rememberedLoginPath(file, "/bin/bash")).toBeUndefined(); // andere Shell
    for (const [text, mode] of [[good, 0o666], [good, 0o620], [good.slice(0, 20), 0o600], ["null", 0o600], ["", 0o600], ['{"shell":"/bin/zsh","path":7}', 0o600]] as const) {
      write(text, mode);
      expect(rememberedLoginPath(file, "/bin/zsh")).toBeUndefined();
    }
    rmSync(file); writeFileSync(join(dir, "other"), good, { mode: 0o600 }); symlinkSync(join(dir, "other"), file);
    expect(rememberedLoginPath(file, "/bin/zsh")).toBeUndefined();
    expect(loginPathFile(":memory:")).toBeUndefined();
    const e = env();
    await useLoginPath({ env: e, file, fresh: Promise.resolve("/opt/b"), changed: () => undefined });
    expect(e.PATH).toBe("/opt/b:/usr/bin:/bin");
  });

  it("ein nicht beschreibbarer Ort hält den Start nicht auf", async () => {
    const e = env();
    await useLoginPath({ env: e, file: join(dir, "fehlt", "p.json"), fresh: Promise.resolve("/opt/b"), changed: () => undefined });
    expect(e.PATH).toBe("/opt/b:/usr/bin:/bin");
  });

  it("der Server ist da, bevor eine langsame Shell antwortet, und findet danach neu installierte Programme", async () => {
    const bin = join(dir, "bin"), gate = join(dir, "gate"), shell = join(dir, "shell"), db = join(dir, "l.sqlite");
    mkdirSync(bin);
    writeFileSync(join(bin, "goose"), "#!/bin/sh\necho 1.0\n", { mode: 0o755 });
    // Diese Shell antwortet erst, wenn der Test es erlaubt.
    writeFileSync(shell, `#!/bin/sh\nwhile [ ! -e "${gate}" ]; do sleep 0.05; done\nPATH="${bin}:$PATH" exec /bin/sh -c "$2"\n`, { mode: 0o755 });
    rememberLoginPath(loginPathFile(db), shell, "/usr/bin:/bin");
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--local", "--db", db, "--coding-root", dir], {
      cwd: fileURLToPath(new URL("..", import.meta.url)), env: { PATH: process.env.PATH, HOME: dir, SHELL: shell, BASED_TOKEN: "test-token-0123456789", BASED_LOG_DIR: "off" }, stdio: ["pipe", "pipe", "ignore"],
    });
    const exit = new Promise((r) => child.on("exit", r));
    try {
      let out = "";
      const url = await new Promise<string>((ok, no) => {
        child.stdout.on("data", (d: Buffer) => { out += String(d); const m = /BASED_LOCAL_READY (\{.*\})/.exec(out); if (m) ok((JSON.parse(m[1]!) as { url: string }).url); });
        child.on("exit", () => no(new Error("server ended: " + out)));
      });
      expect(existsSync(gate)).toBe(false);
      const agents = async () => JSON.stringify(await (await fetch(`${url}/coding/agents`, { headers: { Authorization: "Bearer test-token-0123456789" } })).json());
      expect(await agents()).not.toContain("goose");
      writeFileSync(gate, "");
      await expect.poll(agents, { timeout: 8_000 }).toContain("goose");
      expect((JSON.parse(readFileSync(loginPathFile(db)!, "utf8")) as { path: string }).path.startsWith(bin + ":")).toBe(true);
    } finally {
      child.stdin.end();
      await exit;
    }
  }, 40_000);
});
