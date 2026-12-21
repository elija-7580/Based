# Agent replay

Reproduce a completed server agent turn without contacting a model, running tools, reserving budget or changing the workspace. Recording is **off by default**. The server operator enables it separately on each machine. There is no replay endpoint available to agents, guests or synced clients.

## Set up one server

Use a POSIX host, the server's operating-system account and a dedicated path under a private, existing parent directory. Keep the path outside shared folders, backup exports, coding roots and folders available to tools. Use separate directories for different workspaces.

From the repository root with workspace dependencies installed, run the following once.

```sh
cd apps/server
export BASED_REPLAY_DIR="$HOME/.based-agent-replays"
node --import tsx src/replay-cli.ts init
```

Set the same absolute `BASED_REPLAY_DIR` in the environment of the server that executes the agent, then restart that server. A missing, invalid or insecure directory or key disables recording. The server logs a warning for invalid configuration. Starting the application never generates a key.

Complete a scheduled or delegated task with an API model on this server. In the same shell, list attempts and use the `id` of a recording, distinct from the original `runID`.

```sh
node --import tsx src/replay-cli.ts list
node --import tsx src/replay-cli.ts verify "$id"
node --import tsx src/replay-cli.ts show "$id"
node --import tsx src/replay-cli.ts remove "$id"
```

`list` prints metadata including the model, status, mode, number of provider calls and tools, and size. `verify` exits unsuccessfully on an incompatible engine, a mismatch, damaged data or an event-only recording. A verified turn can reproduce a failure. Inspect `status` to see the original outcome. `show` prints the **sensitive** event stream and result as JSON. These commands work with the server stopped.

To stop collecting new recordings, unset `BASED_REPLAY_DIR` for the server and restart. To delete all saved recordings while keeping the key, run `node --import tsx src/replay-cli.ts clear` in the shell where the variable is still set. Remove individual damaged recordings using the ID in their filename if listing fails.

## What is reproduced

| Mode | Scope |
| --- | --- |
| `effects` | The current Based `ModelEngine` executes its loop again with the initial request, original model configuration, date and tool specifications. A local provider and tool dispatcher return the recorded deltas, approval events, results and errors in sequence. The replay checks SHA-256 fingerprints of model inputs, exact tool calls, effect count and the complete emitted event stream. |
| `events` | Engines outside Based's model loop, including subscription CLIs, expose only events. `show` plays these back. Their internal calls cannot be verified. |

An attempt covers a finished model turn inside `AgentRunner`. Its status describes that turn. Retries have separate recording IDs. Cancelled, timed-out and deferred turns are skipped. A turn containing a temporary device frame is also skipped to keep screenshots out of the replay archive. After a deferred approval the resumed turn includes prior history in its request. Budget negotiations, task orchestration, external tool implementations and writes run only during live execution. The CLI never starts the scheduler. A changed engine may report a mismatch. For historical verification use the matching Based revision.

This follows the effect recording pattern in [Any's trace documentation](https://docs.any.org/programs/traces-and-replay.html). The implementation uses Based's existing model, tool and event types. It imports no Any runtime and does not support the Any trace format.

## Privacy and retention

The local archive retains up to 24 completed recordings, at most 2 MiB each. Oversized attempts are dropped. The key is a separate 32-byte file at `$BASED_REPLAY_DIR.key` with mode 0600. The directory uses 0700 and encrypted files use 0600. AES-256-GCM binds each recording to its ID. Anyone with the key and recordings can decrypt them, including other software running as the same operating-system user. Losing the key makes the archive unreadable.

The recorder never serializes provider clients, HTTP headers or authorization callbacks. Prompts, model responses, tool inputs, tool results and errors can themselves contain personal data or secrets. Enable recording only for suitable workloads. The archive and key stay outside workspace records, sync and Based exports. Normal chat history and provider calls during the original run retain their existing behavior.
