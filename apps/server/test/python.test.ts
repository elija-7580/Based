// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PythonPrograms, pythonTools } from "../src/python.js";

let dir: string;
let programs: PythonPrograms;
const action = "save";
const name = "sum_numbers";
const code = "print(sum(data))";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "based-python-"));
  programs = new PythonPrograms(dir, join(dir, "missing"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Python programs", () => {
  it("requires an explicit interpreter and storage root and routes every call through write controls", async () => {
    expect(pythonTools({}, dir)).toBeUndefined();
    expect(pythonTools({ BASED_WASI_PYTHON: "python" }, dir)).toBeUndefined();
    expect(pythonTools({ BASED_WASI_PYTHON: process.execPath })).toBeUndefined();
    const host = pythonTools({ BASED_WASI_PYTHON: join(dir, "missing"), BASED_PYTHON_DIR: dir })!;
    expect(host.specs.map(spec => spec.name)).toEqual(["python"]);
    expect(host.isWrite("python")).toBe(true);
    expect((await host.call("other", { action, name, code })).isError).toBe(true);
    expect((await host.call("python", { action, name, code })).isError).toBe(false);
    const result = await host.call("python", { action: "run", code });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("sandbox unavailable");
    expect(result.text).not.toContain(dir);
  });

  it("pins every mutation and saved run to its reviewed source across instances", async () => {
    const second = new PythonPrograms(dir, join(dir, "missing"));
    const first = await programs.execute({ action, name, code });
    expect(first).toMatchObject({ ok: true, name, revision: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const revision = first.revision;
    expect(await second.execute({ action: "read", name })).toEqual({ ...first, code });
    expect(await second.execute({ action: "list" })).toEqual({ ok: true, programs: [{ name, revision }] });
    const next = await second.execute({ action, name, code: "print(3)", revision });
    expect(next.ok).toBe(true);
    expect(next.revision).not.toBe(revision);
    for (const stale of [
      { action, code }, { action, code, revision }, { action: "delete", revision }, { action: "run", revision },
    ]) expect(await programs.execute({ ...stale, name })).toMatchObject({ ok: false, error: expect.stringMatching(/Revision/) });
    expect(await programs.execute({ action: "delete", name, revision: next.revision })).toMatchObject({ ok: true });
    expect(await programs.execute({ action: "read", name })).toMatchObject({ ok: false });
    expect(await second.execute({ action: "list" })).toEqual({ ok: true, programs: [] });
  });

  it("rejects unexpected fields, invalid names, ambiguous arguments, oversized values and cancelled writes", async () => {
    for (const invalid of [
      null, {}, [], { action, name: "../secret", code }, { action, name: "a".repeat(49), code },
      { action, name, code: "💡".repeat(8193) }, { action, name, code: "x\ud800" }, { action: "delete", name },
      { action: "list", path: dir }, { action: "run", code, name }, { action: "run", name },
      { action: "run", code, grants: [dir] }, { action: "run", code, input: "x".repeat(131073) },
    ]) expect((await programs.execute(invalid)).ok).toBe(false);
    expect((await programs.execute({ action, name, code }, AbortSignal.abort())).ok).toBe(false);
    expect(existsSync(join(dir, "programs.sqlite"))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("does not open a linked program directory", async () => {
    const path = join(dir, "link");
    symlinkSync(dir, path);
    expect((await new PythonPrograms(path).execute({ action, name, code })).ok).toBe(false);
    expect(existsSync(join(dir, "programs.sqlite"))).toBe(false);
    const target = join(dir, "target");
    symlinkSync(target, join(dir, "programs.sqlite"));
    expect((await programs.execute({ action, name, code })).ok).toBe(false);
    expect(existsSync(target)).toBe(false);
  });

  it("bounds persistent storage and keeps one program per name", async () => {
    for (let i = 0; i < 64; i++) expect((await programs.execute({ action, code, name: "p" + i })).ok).toBe(true);
    expect(await programs.execute({ action, code, name })).toMatchObject({ ok: false, error: "Program limit reached." });
  });
});

// Integration tests need an owner-provisioned interpreter. See docs/agent-python.md.
describe.skipIf(!process.env.BASED_WASI_PYTHON)("real CPython in Wasmtime", () => {
  const execute = (code: string, input?: unknown, signal?: AbortSignal) =>
    new PythonPrograms(dir).execute({ action: "run", code, input }, signal);

  it("runs a saved program, handles Unicode data, and starts every invocation fresh", async () => {
    const library = new PythonPrograms(dir);
    const { revision } = await library.execute({ action, code: "marker = 1\nprint(data['label'], sum(data['values']))", name });
    const input = { label: "Grüße", values: [3, 4, 11] };
    expect(await library.execute({ action: "run", name, revision, input })).toMatchObject({
      ok: true, stdout: "Grüße 18\n", exitCode: 0, revision, fuelUsed: expect.any(Number),
    });
    expect(await execute("print('marker' in globals())")).toMatchObject({ ok: true, stdout: "False\n" });
  }, 30_000);

  it("denies host files, host environment, process creation and network", async () => {
    const secret = join(dir, "secret");
    const output = join(dir, "written");
    writeFileSync(secret, "private");
    const probe = `
import os
assert 'BASED_WASI_PYTHON' not in os.environ
def check(op):
    try:
        op()
    except (OSError, ImportError, AttributeError, NotImplementedError):
        return
    raise AssertionError('unexpected capability')
check(lambda: open(data[0], 'r'))
check(lambda: open(data[1], 'w'))
check(lambda: __import__('js'))
check(lambda: __import__('socket').socket())
check(lambda: __import__('subprocess').run(['true']))
print('isolated')
`;
    expect(await execute(probe, [secret, output])).toMatchObject({ ok: true, stdout: "isolated\n" });
    expect(existsSync(output)).toBe(false);
  }, 30_000);

  it("stops infinite loops, bounds memory and output, and reports program errors", async () => {
    expect(await execute("while True: pass")).toMatchObject({ ok: false, trap: expect.stringMatching(/fuel|deadline/) });
    expect(await execute("a = bytearray(512 * 1024 * 1024)")).toMatchObject({ ok: false, stderr: expect.stringMatching(/MemoryError/) });
    const long = await execute("print('x' * 100_000)");
    expect(long).toMatchObject({ ok: false, truncated: ["stdout"] });
    expect((long.stdout as string).length).toBe(16_384);
    expect(await execute("print(1 / 0)")).toMatchObject({ ok: false, stderr: expect.stringContaining("ZeroDivisionError") });
  }, 40_000);

  it("bounds concurrency and honours cancellation", async () => {
    const controller = new AbortController();
    const active = execute("while True: pass", null, controller.signal);
    expect(await execute(code)).toMatchObject({ ok: false, error: expect.stringContaining("busy") });
    controller.abort();
    expect(await active).toMatchObject({ ok: false, error: "Cancelled." });
  }, 10_000);
});
