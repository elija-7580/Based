# Agent execution on owner devices

This change extends the TypeScript server, web client, agent runner and existing sync store. Each new host capability needs explicit local setup. A clean installation keeps its current sync mode, tools and model provider.

## Start with one task

1. Configure an API model or a compatible local model on the server that will perform the work. Give that server a stable `BASED_AGENT_DEVICE_ID`. Connect the Based app to this server. For two to eight hosts, use the [setup helper](../peer-setup.md) and [owner peer sync](../peer-sync.md). [LAN discovery](../peer-discovery.md) is optional. Match the IDs on the two hosts to their respective `BASED_NODE` settings.
2. Enable only the capabilities that belong on that host. Use the [Python setup](../agent-python.md), [browser origin list](../interactive-browser.md), or [desktop app and button list](../desktop-control.md). Leave desktop controls disabled on an unattended machine.
3. Select **Agents → Assign task → Device**. Ask the agent to calculate a median from synthetic values using Python. Review the exact code and input before approving. Check the result on the task. With [local recording](../agent-replay.md) enabled, verify the finished turn offline on that host.
4. Select **Agents → Routines → Device** to direct future runs. [Device assignment](../agent-devices.md) covers offline devices, remote approval and MCP calls. An explicitly pinned job waits for its host. Automatic work in a group belongs to the primary even when disconnected.

## Desktop setup

The packaged desktop sidecar reads `.based-server.env` next to its local database. Use a regular file owned by the account running Based with mode 0600. Keep the directory private and outside agent-accessible folders. Treat executable paths as trusted local configuration. To enable peer sync in the desktop app, set both `BASED_PEER_CONFIG` and `BASED_AGENT_DEVICE_ID`. The sidecar derives the sync node from the device ID because the desktop launcher already uses `BASED_NODE` for its Node executable.

Device assignment selects the server that owns the **whole run**. A [connected station](../connected-devices.md), when separately configured via `BASED_STATIONS_FILE`, is a tool destination for individual actions. The local browser starts empty and discards its state. The local app tool uses the explicit name `local_app_control`. Neither tool grants a remote station access, reuses its session or acts as a fallback for a denied station request. Temporary screenshot results are excluded from replay.

## Trust and operation

The local configuration controls which tools reach the server's model. By default only the main agent is eligible. Setting `BASED_LOCAL_TOOL_AGENTS` **replaces** this default with a comma-separated list of agent IDs. Include the main agent ID if desired. For agents and projects with restricted connection lists, the corresponding identifiers are `local-browser`, `local-desktop` and `local-python`. Restrictive lists without a matching identifier prevent the tool from being offered.

A server run must still be active and owned by the same agent to use a tool. The existing approval journal binds a decision to the run, chat, action, arguments and assigned device. The browser discards its isolated session after inactivity. Desktop access requires an additional local decision. A scheduled job waiting for approval remains paused. Only the Node server's API model path gets these tools. Subscription CLIs, guest sessions and ordinary chat tools keep their existing capabilities. The optional browser requires a separately installed Chromium binary. Bundled app distributions do not provision it or the Python runtime.

Tool inputs and outputs can enter the normal transcript, be passed to the selected model and sync to trusted devices. Use non-sensitive inputs. The encrypted peer channel covers records and referenced assets between two to eight servers owned by one person. It does not change the normal app-to-server transport, local database, existing cloud backups or model traffic. Keep application connections local or use an authenticated encrypted transport. Enable one peer group per workspace, start with fresh test data, and test restoration before using real data.

To retire a host, pause or move its schedules and resolve pending approvals before the final sync. Stop all peers before changing their configuration. Remove the local tool, peer and recording settings and restart only the chosen standalone server. Keep all secondary hosts stopped to avoid duplicate automatic work. No workspace conversion or rollback migration is required. Previously pinned records retain their device ID. Local programs, trace keys and encrypted logs remain under the operator's control.

## What was evaluated for reuse

The source review used [any at 126372f](https://github.com/anyproto/any/tree/126372f2ef86cdc893f7f453abb393f9b6e14260) and [anybao at c604312](https://github.com/anyproto/anybao/tree/c60431265a4dea106d312a3342b8b98df4744580). Both top-level licenses are MIT. No upstream source was copied or vendored.

| Component reviewed | Decision for Based |
| --- | --- |
| Any's Go storage and sync SDK | Keep the existing record IDs, deletion stamps, migrations and Yjs path. Reuse Based's change log, authenticated encryption implementation and sync validation. Adding another object store would require reconciling two histories, membership models and data formats. |
| Anybao's Rust trigger state machine | Keep Based's existing schedules, approval journal, cost limits and task model. Record a stable owner on a routine and carry it to its runs. An explicit primary handles unassigned work. |
| Anyrt's guest kernel and broker | Use the same underlying Wasmtime technology through a separate WASI CPython guest. The Any guest uses a different host interface for effects, modules and records. Based gives the guest JSON and captures its output. The guest receives no network or workspace tools. |
| Anyrt's strict replay cursor | Intercept Based's model and tool boundary directly. Replay checks order and input identity and never dispatches live actions. The two recording formats are independent. |
| Browser and desktop | The documented Any search and optional shell do not provide Based's per-control approval flow. Dedicated tool hosts enforce the local allowlists. |

Each device needs initial pairing. A group has one fixed roster of up to eight devices. Direct connections use one listener and can find its address on a private IPv4 LAN. Automatic failover, NAT traversal and cross-format Any import are outside this implementation. Normal edit conflicts follow Based's existing merge rules. Simultaneous offline edits to schedule ownership must be reconciled before relying on a new assignment.
