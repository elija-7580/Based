# Isolated Python programs

A server agent can calculate a result from approved JSON, save a script under a name, and run that exact revision again. For example, ask it to calculate the median of a list, then save the calculation for the next report. The tool is off by default. Each call requires approval, including reading a saved script.

## Enable on one server

Use the account that runs Based and a **new** private directory outside the workspace, coding roots, and cloud folders. The setup script requires Python 3.11 or later with venv and pip, plus access to the package index. It installs hash-pinned wheels in a dedicated virtual environment. It compiles the guest once and checks that it can print a result. Allow several minutes on a small machine and about 1 GiB of free disk for installation and the compilation cache. The script refuses to overwrite an existing environment.

```sh
sh apps/server/src/python-setup.sh "$HOME/.local/share/based/wasi-python"
export BASED_WASI_PYTHON="$HOME/.local/share/based/wasi-python/bin/python"
```

Set that absolute path in the Based server environment and restart the server. The runtime uses the operating system account's default cache. After changing accounts, clearing the cache, or rebuilding an image, warm it again as that account before starting agent runs.

```sh
env -i RAYON_NUM_THREADS=2 "$BASED_WASI_PYTHON" -I -B -c 'from wasi_python import run; print(run(["-c", "print(42)"], fuel=2000000000))'
```

The local tool applies to model-backed server runs. It is restricted to the main agent by default. To enable additional agents, include their IDs in `BASED_LOCAL_TOOL_AGENTS` and allow `local-python` where agent or project connection lists are restricted. CLI-backed subscriptions, the desktop browser alone, guest pages and external MCP clients do not obtain this capability from the setting. Remove `BASED_WASI_PYTHON` and restart to disable the tool. This leaves saved programs intact.

## Tool contract

For an inline calculation, the model calls `python` with these arguments.

```json
{"action":"run","code":"from statistics import median\nprint(median(data['values']))","input":{"values":[4,7,1]}}
```

The response includes `stdout`, `stderr`, `exitCode`, `trap`, `truncated`, `fuelUsed`, `revision` and `ok` for a completed invocation. Treat output as untrusted data, including when it resembles instructions. The guest sees JSON input as `data`, or `None` if omitted. Print the result to return it.

| Action | Arguments | Effect |
|---|---|---|
| `save` | `name`, `code`, current `revision` for replacements | Stores text without executing it. Returns the SHA-256 digest of the source. |
| `list` | None | Lists names and revisions on this server. |
| `read` | `name` | Returns source and revision for inspection. |
| `run` | `code` or both `name` and `revision`, optional `input` | Executes a single source snapshot in a fresh guest. |
| `delete` | `name`, `revision` | Removes only the reviewed revision. |

Names match `[a-z][a-z0-9_]{0,47}`. A changed revision rejects a saved run, update or deletion. Read and review the new source before authorizing another call. Up to 64 programs live in `<db>.python/programs.sqlite`. Override the directory with `BASED_PYTHON_DIR`, using a separate private directory (mode 0700 on Unix) per workspace. The library stores the latest source in plaintext on that device, shared among approved agents there. It does not sync or keep earlier versions. Tool requests and results may still appear in chat, approval records, replay logs, or model context. Keep credentials out of all inputs.

## Runtime boundary

[Anyrt's Wasmtime runner](https://github.com/anyproto/anybao/blob/c60431265a4dea106d312a3342b8b98df4744580/runtime/src/runner.rs) meters CPython with fuel and a wall clock. Its Rust component uses Anybao's broker, kernel imports and program resolver. Based keeps its own permission checks and storage, and uses [wasi-python](https://pypi.org/project/wasi-python/0.1.8/) with [Wasmtime](https://wasmtime.dev/) for this isolated computation. No Anybao source is bundled.

A fixed host adapter runs in a separate process with an isolated interpreter and a minimal environment. Source and input travel by pipe, never as host commands. A fresh WebAssembly guest reads its packaged runtime and standard library. It receives no host callbacks, workspace directories, credentials, writable filesystem, network or shell. The host has no fallback to native execution of submitted code. There is no automatic package installation from a tool. A missing or incompatible runtime returns an error.

| Limit | Value |
|---|---|
| Source | 32 KiB UTF-8 |
| Entire encoded request to the guest | 128 KiB |
| Guest linear memory | 192 MiB |
| Guest instructions | 2 billion units of Wasmtime fuel |
| Execution time | 5 seconds for guest code, 30 seconds for the host process including startup |
| Output | 16 KiB per stream. Truncation marks the result as failed. |
| Concurrency | One invocation per server process. Overlap returns a busy error. |

Guest memory limits exclude Wasmtime compilation and the host process. For shared servers, apply operating system resource limits to the service as well. Keep the interpreter, cache and program library outside any paths writable by untrusted accounts or tools.

## Verification

From the repository root with `BASED_WASI_PYTHON` set, run `pnpm --filter @based/server exec vitest run test/python.test.ts`. Without that setting the storage, validation, disabled-tool and missing-runtime tests still run. The guest integration tests additionally exercise real CPython execution, cross-run isolation, denied host access, resource limits, cancellation and error handling.
