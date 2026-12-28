# Connecting agent programs

Open Settings → AI models → Agent programs. Discovery checks the executable on the server's PATH without running it. Install and sign in with the vendor yourself. Select Enable for an installed entry or enter a trusted custom command and plain arguments. Start a session in Coding. Removal only changes the list of saved programs. Legacy server overrides remain in force. The Mac app and server prefer `claude-agent-acp` and `codex-acp` when available on the server's PATH at startup. For each missing adapter, Based keeps the existing `npx` command below. The first launch through npx may download that package. No separate adapter installation is required.

Copy setup supplies a local stdio connection. Claude Code, Codex and OpenCode receive `based connect …` (next section). For clients accepting the common mcpServers format use the supplied JSON. For other clients enter `based` as executable and `mcp` as its sole argument. Put the Based CLI on the client's PATH first. See [MCP configuration](mcp.md) for permissions and remote use.

## Your own Claude Code, Codex or OpenCode takes tasks from Based

Run `based connect claude`, `based connect codex` or `based connect opencode` on the computer where the program is installed. Then say in a new session, for example, “Take my next task from Based.” The program is the unmodified one with your own sign-in. Based never sees that sign-in.

| Part | Claude Code | Codex | OpenCode 1.x |
| --- | --- | --- | --- |
| Access, written by the program's own `mcp add`, no token stored there | `~/.claude.json` | `~/.codex/config.toml` | `~/.config/opencode/opencode.jsonc` |
| Instructions (skill) | `~/.claude/skills/based` | `~/.agents/skills/based` | `~/.config/opencode/skills/based` |
| Automatic status | hooks in `~/.claude/settings.json` | hooks in `~/.codex/hooks.json`, after you trust them under `/hooks` | `~/.config/opencode/plugins/based.js` |

The agent registers with `create_run` (`external`, `agent_name`, `taskID`), reports with `update_run` and files its result on the task, which then waits in review. It never closes the task. The hooks report what a model forgets: it waits for you, works again, or its session ended without a result. A run stopped in Based is noticed within about 30 seconds of work, and the agent is told to stop. Hooks do nothing while no session works on a run (`~/.config/based/agent-runs`), never decide about a permission, and always exit successfully.

An existing `based` entry, a skill of your own and invalid settings files are left alone. `based connect … --no-hooks` skips the automatic status. `based disconnect …` removes instructions and hooks and names the command that removes the access.

Checked on 28 December 2026 with Claude Code 2.1.358, Codex 0.180.0 and OpenCode 1.19.6 against a scripted stand-in for the model: take a task, report the result, stop with a question, stop from Based. Not checked with a real sign-in. The Codex hooks ran with their trust prompt bypassed. OpenCode 2 has a different plugin interface and gets access and instructions only. The first start of OpenCode 1.x with any plugin downloads files and took about 90 seconds in the test environment.

Herdr, Orca and T3 Code start these same programs with your configuration, so sessions there should have the connection too. That was not checked.

## Coding on a task or a project

A project can have a code folder (Edit project → Code folder). Its tasks then show “Start coding”. With “Show agent details” on in Settings, every task shows it. The new session gets the task with its notes, starts in the project's folder and stays linked to the task: the task shows whether the agent works or waits for you, and you can answer its permission requests there. If the server that runs the session also holds the workspace, the agent gets Based's own tools as well.

A session never files a result by itself. “Add result to task…” in the session puts the agent's last answer in front of you to edit, adds it to the task and moves the task to In review. Ending a session without that leaves the task as it is. Stopping the run in Based stops the agent's current turn, and the session stays open.

The folder is a path on the computer that runs the session. Agents that Based runs in the background do not use it yet.

## Capability and test matrix

ACP in a cell means the Based client implements the operation if the adapter supports it. A detected file does not establish protocol support. A fake tests the Based path only. No real sign-in or vendor handshake was attempted. Native resume requires a compatible session owned by the same login. A handover starts another session with transcript context. Usage events are separate from subscription limits.

| Program | Way | Start | Prompt | Stream | Approve | Stop | Resume | Model | Usage | Tested how |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Amp | ACP | `amp-acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Google Antigravity | ACP | `antigravity acp --process-per-session` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Auggie CLI | ACP | `auggie --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Autohand Code | ACP | `autohand --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Fake executable on PATH |
| Bob | ACP | `bob acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Claude Agent | ACP | `claude-agent-acp` or `npx -y @zed-industries/claude-code-acp` | ACP | ACP | ACP inbox | Cancel | History or handover | CLI list | CLI if reported | Fake executable and fake npx |
| Cline | ACP | `cline --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Codebuddy Code | ACP | `codebuddy-code --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Codex | ACP | `codex-acp` or `npx -y @zed-industries/codex-acp` | ACP | ACP | ACP inbox | Cancel | History or handover | CLI list | CLI if reported | Fake executable and fake npx |
| Cortex Code | ACP | `cortex acp serve` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Corust Agent | ACP | `corust-agent-acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| crow-cli | ACP | `crow-cli acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Cursor | ACP | `cursor-agent acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| DeepAgents | ACP | `deepagents-acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Devin | ACP | `devin acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| DimCode | ACP | `dimcode acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Dirac | ACP | `dirac-cli --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Factory Droid | ACP | `droid exec --output-format acp-daemon` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| fast-agent | ACP | `fast-agent-acp -x` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Gemini CLI | ACP | `gemini --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| GitHub Copilot | ACP | `copilot --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| GitLab Duo | ACP | `duo acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| GLM Agent | ACP | `glm-acp-agent` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| goose | ACP | `goose acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Grok Build | ACP | `grok agent stdio` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Harn | ACP | `harn serve acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Junie | ACP | `junie --acp=true` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Kilo | ACP | `kilo acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Kimchi | ACP | `kimchi --mode acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Kimi CLI (Legacy) | ACP | `kimi acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Kimi Code | ACP | `kimi-code acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Kiro CLI | ACP | `kiro-cli acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| MiniMax Code | ACP | `code-acp acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Minion Code | ACP | `minion-code acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Mistral Vibe | ACP | `vibe-acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Muse Code | ACP | `muse acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Nova | ACP | `nova acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| OpenCode | ACP | `opencode acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| OpenCode (legacy ID) | ACP | `opencode acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| pi ACP | ACP | `pi-acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Poolside | ACP | `pool acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Qoder CLI | ACP | `qodercli --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Qwen Code | ACP | `qwen --acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| siGit Code | ACP | `sigit` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Stakpak | ACP | `stakpak acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| VT Code | ACP | `vtcode acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Hermes, custom commands | ACP | Owner enabled | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Custom registration only |
| Herdr 0.9.5 | Local JSON socket 22 | Task and optional worktree | Explicit | Recent 60 lines | In Herdr | In Herdr | In Herdr | Program default | Unknown | Fake socket |
| Any compatible tool client | MCP | Client starts based mcp | Client | Client | Client and Based permissions | Client | Client | Client | Client | Setup text only |

The offline command index is a projection of [ACP registry metadata](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) ([Apache 2.0](https://github.com/agentclientprotocol/registry/blob/main/LICENSE)). Run `node scripts/update-agent-registry.mjs` and review the command names and arguments before release. Local executable names inferred from package names may differ by distribution. Packages, icons and launch scripts are excluded.

## Herdr

Agents → Runtimes has one switch. It starts off. Based checks the [default Unix socket](https://herdr.dev/tui/docs/socket-api/) and [Herdr 0.9.5 protocol](https://github.com/herdrdev/herdr/blob/v0.9.5/docs/next/api/herdr-api.schema.json) for each operation. Only agents reporting an allowed coding folder appear. There is no remote socket selector. The new-task flow uses the server user's existing program setup. Separate Based login profiles require using Coding for launches.

Select a task, choose a folder and write the prompt. After inspecting the result, add the displayed text to the task as a comment if appropriate. This association lasts while Runtimes stays open. Nothing marks the task done. Herdr estimates activity from the screen. A blocked agent needs a person in Herdr. A lost connection requires checking the pane before sending again.

## Coding worktrees

Choose a Git repository root and enable **Use a separate Git worktree** before starting. Based creates a unique branch and folder under `.based-worktrees`. Before creating a worktree in the repository, Coding and Herdr check that Git ignores this folder. If needed, Based appends `/.based-worktrees/` to the repository’s local Git exclude file (`.git/info/exclude` in the main checkout). The rule also applies to linked checkouts. It keeps these working copies out of `git status` and `git add -A` and leaves the shared `.gitignore` unchanged. If other project files would be hidden or an explicit rule includes the folder, creation stops.

Changes compares the current working tree to the starting commit, including new non-ignored files. For an ordinary shared folder the comparison uses HEAD and includes other people's work. The view uses a temporary Git index and object directory. Binary patches are summarized by Git. Very large diffs above 16 MiB fail explicitly.

End all sessions using the new worktree before requesting its removal. Removal is available only for a clean, unchanged worktree created in the current server process. Ignored files, changed branches and new commits prevent removal. Git keeps the branch. After a server restart use Git to inspect the worktree manually. No commit, push or merge is performed.
