# Choose the device that runs an agent

A device is a Based server with a configured model and a unique execution ID. This includes a local server on a Mac or PC. A phone or web client connected to that workspace can assign work and approve a pending action. The target runs the model and tools using its own local configuration.

## Setup

1. Choose a stable, non-secret name per host, for example `mac` and `pc`. Outside peer mode, set `BASED_AGENT_DEVICE_ID` on a server to advertise it. IDs are case-sensitive and match `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`.
2. For two independent servers, configure [encrypted peer sync](peer-sync.md) first. The execution ID defaults to `BASED_NODE` in peer mode and must match the peer configuration's `device`. Use one server per execution ID. The two stores must actually replicate the same workspace.
3. Set up the model and any required tools on each execution host. Use **Assign task → Device** for an agent or squad, or **Device** when editing a routine. The device control appears once a host advertises itself. A missing recent signal means the device may be asleep or disconnected. An unavailable target keeps its assignment.
4. Approve any requested action in Based. The decision syncs back to the original server, which verifies the pending call against its own journal. A decision can be entered on another device. It cannot authorize execution by a different server.

## MCP

`list_team` includes known device IDs and their last announcement times. `get_run`, `list_runs` and `list_schedules` include explicit targets. Example calls with an already configured target follow.

```json
{"name":"assign_task","arguments":{"agent":"main","task":"Draft a summary of the project notes.","device_id":"mac"}}
{"name":"create_schedule","arguments":{"when":"daily 08:00","timeZone":"Europe/Vienna","prompt":"Summarise overdue tasks.","device_id":"pc"}}
```

Use `update_schedule` with the routine ID and `device_id` to move future runs or `clear_device: true` for automatic execution. Existing runs, retries, follow-ups and delegated child runs keep their original device. A device-bound tracker assignment records the assignee on its run and leaves the row's person field unchanged. This avoids a second automatic assignment when the row arrives before the run on another replica.

## Ownership and limits

- Outside peer mode, **Automatic** preserves the existing runner selection. Without a configured ID, clients and servers can neither claim nor recover pinned work.
- With encrypted peer sync, one server handles automatic jobs. Both peers must use the same `primary` in their configuration or both omit it. The default is the lexicographically first peer ID. The secondary handles only its explicit pins, even during a partition. Configure an engine on the primary. The secondary's web clients keep the automatic queue reserved for the primary even when the secondary has no engine.
- The target advances a pinned clock schedule. Event detection can originate on a client, for example from its linked calendar. Event and manual jobs carry the pin at queue time. A server-side event source such as a mail account must be connected on the designated host. An offline host cannot observe unsynced events.
- A registered device is a routing hint for trusted owner devices. Its ID and last seen time confer no access. Keep credentials private, restrict owner access and update both servers and clients before enabling peer automation. Never run two processes with the same device identity.
- Existing workspaces require no bulk conversion. Older clients cannot see pinned payloads. Let earlier edits sync before changing a target. An isolated machine may still hold an earlier schedule, and changing a target cannot recall work that has already started. There is no distributed exactly-once guarantee.

## Verification

Run `pnpm --filter @based/brain exec vitest run test/agent-devices.test.ts` and `pnpm --filter @based/server exec vitest run test/agent-devices.test.ts test/pinned-peer.test.ts`. Tests use local scripted models. The peer test covers a timed job, a remote decision over mutually authenticated TLS, one persisted page and automatic execution on one server before the next sync round.
