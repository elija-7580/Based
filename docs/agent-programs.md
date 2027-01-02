# Connecting agent programs

Open Settings → Models → Agent programs. When both hosts are connected, choose Your server or This Mac. Installed, enabled agents appear in the chat model picker under Agent programs with their execution location. Selecting a program uses its configured default model. If the selected host goes offline, choose another program explicitly.

For Google Antigravity, install the CLI and run `agy login` as the user running Based on the chosen host. In a container, the CLI and its login must be available inside the container. Based detects `agy` on PATH. Installation does not confirm a valid Google login.

Discovery checks the executable on the server's PATH without running it. Install and sign in with the vendor yourself. Select Enable for an installed entry or enter a trusted custom command and plain arguments. Choose the enabled program in Chat. Removal only changes the list of saved programs. Legacy server overrides remain in force. The Mac app and server prefer `claude-agent-acp` and `codex-acp` when available on the server's PATH at startup. For each missing adapter, Based keeps the existing `npx` command below. The first launch through npx may download that package. Your own chats and runs need no separate adapter installation.

A run that someone else started or wrote part of may only use Based's tools. With a Claude subscription, this needs the adapter `@agentclientprotocol/claude-agent-acp`, version 0.82.0 or later: run `npm install -g @agentclientprotocol/claude-agent-acp@latest` on the computer that runs Based, then restart Based. Based checks the name and version the running adapter reports. Any other adapter, including the `npx` fallback, or one that reports neither, doesn't start such a run.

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

Herdr, Orca and T3 Code start these same programs with your configuration, so sessions there should have the connection too. That was not checked with a real sign-in.

## Coding on a task or a project

A project can have a code folder (Edit project → Code folder). Its tasks then show “Start coding”. With “Show agent details” on in Settings, every task shows it. The new session gets the task with its notes, starts in the project's folder and stays linked to the task: the task shows whether the agent works or waits for you, and you can answer its permission requests there. If the server that runs the session also holds the workspace, the agent gets Based's own tools as well.

A session never files a result by itself. “Add result to task…” in the session puts the agent's last answer in front of you to edit, adds it to the task and moves the task to In review. Ending a session without that leaves the task as it is. Stopping the run in Based stops the agent's current turn, and the session stays open.

The folder is a path on the computer that runs the session. Agents that Based runs in the background do not use it yet.

## Capability and test matrix

ACP in a cell means the Based client implements the operation if the adapter supports it. A detected file does not establish protocol support. A fake tests the Based path only. No real sign-in or vendor handshake was attempted. Native resume requires a compatible session owned by the same login. A handover starts another session with transcript context. Usage events are separate from subscription limits.

| Program | Way | Start | Prompt | Stream | Approve | Stop | Resume | Model | Usage | Tested how |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Amp | ACP | `amp-acp` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
| Google Antigravity | ACP | `agy acp --process-per-session` or `antigravity acp --process-per-session` | ACP | ACP | ACP inbox | Cancel | Handover | Adapter dependent | Events if offered | Registry only |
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
| Herdr 0.9.5 | Local JSON socket 22 | Task as start argument, optional worktree | When ready | Screen, every 3 s | In Herdr | Esc in Herdr | In Herdr | Program default | Unknown | Real Herdr 0.9.5 with Claude Code 2.1.358 and a scripted stand-in for the model |
| T3 Code, source of 28 Dec 2026 | Its command `t3 thread …` | Task as first message, optional worktree | When ready, never while it waits | Last messages, every 3 s | In T3 Code | In T3 Code | In T3 Code | Provider and model, or default of the project | Unknown | Real T3 Code from source with Claude Code and a scripted stand-in for the model |
| Orca 1.4.214 | Its command `orca … --json` | Task as first message, optional worktree | When ready, never while it waits | Conversation, every 3 s | In Orca | In Orca | In Orca | Settings in Orca | Unknown | Real Orca server from source with Claude Code and a scripted stand-in for the model |
| Any compatible tool client | MCP | Client starts based mcp | Client | Client | Client and Based permissions | Client | Client | Client | Client | Setup text only |

The offline command index is a projection of [ACP registry metadata](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) ([Apache 2.0](https://github.com/agentclientprotocol/registry/blob/main/LICENSE)). Run `node scripts/update-agent-registry.mjs` and review the command names and arguments before release. Local executable names inferred from package names may differ by distribution. Packages, icons and launch scripts are excluded.

## Herdr

Turn on “Connect to Herdr” in Coding → Setup or in Agents → Runtimes. It starts off. Based talks to the [default Unix socket](https://herdr.dev/tui/docs/socket-api/) of the user who runs the server and expects protocol 22 ([Herdr 0.9.5](https://github.com/herdrdev/herdr/blob/v0.9.5/docs/next/api/herdr-api.schema.json)). Only agents in folders allowed for Coding are shown. Changes arrive by themselves. If Herdr is closed, Coding says so and connects again when it is back.

- **Start.** “Runs in: Herdr” appears in the start form, with or without a task. Based opens a workspace, or a worktree, and passes the task as a start argument of the program. The program uses the sign-in of the user who runs the server. With separate Based login profiles, start in Based instead. Line breaks become Unicode line separators, because Herdr takes no control characters there. The text therefore also lands in the shell history of that pane.
- **At the task.** The task shows whether the agent works or waits. The server keeps this up to date when it holds the workspace, otherwise the open app does. If the agent is connected to Based (see above), it can file its result itself. Otherwise use “Add result to task…”.
- **Questions.** You answer them in Herdr. “Open in Herdr” brings the pane to the front on the computer where Herdr runs. Based never answers a question and refuses to send text while the screen shows one, also when Herdr reports the agent as idle.
- **Stop.** Sends Esc to a working agent. The pane stays open. When the pane is closed, the run at the task ends without a result.

Herdr derives “working” and “ready” from the screen. Ready does not mean that the work succeeded.

## T3 Code

Turn on “Connect to T3 Code” in Coding → Setup or in Agents → Runtimes. It starts off. Based runs T3 Code's own command for scripts, `t3 thread`, as the user who runs the server. If the command is missing, run `npx t3 install` once on that computer. T3 Code has to be running there.

- **What is shown.** Open threads of T3 Code projects that are a folder allowed for Coding, or a Git repository directly inside one. T3 Code's command has no list of projects, so Based asks folder by folder. Threads you settled in T3 Code are left out.
- **Delay.** The command reports no changes by itself, so Based looks again: every few seconds while a thread works, every half minute when all are quiet, every ten minutes in folders without a project. Expect a new state after about 5 to 8 seconds.
- **Start.** “Runs in: T3 Code” appears in the start form. A folder that is not a T3 Code project yet becomes one. You choose the default of the project or one of the listed models. Accounts and permission mode are those of T3 Code. A project there can be set to full access, and the agent then asks nothing.
- **Questions.** You answer them in T3 Code. It would take a sent message as the answer to an open question, so Based refuses to send while a thread waits.
- **Open.** “Open in T3 Code” brings up the project in its desktop app, not the single thread.
- **Stop.** Only in T3 Code, because the command offers no way to interrupt.

## Orca

Turn on “Connect to Orca” in Coding → Setup or in Agents → Runtimes. It starts off. Based runs Orca's own command (`orca`, on Linux `orca-ide`) as the user who runs the server. Orca has to be running there. Based never opens it.

- **What is shown.** Chats and terminal agents in projects whose folder is allowed for Coding, including their worktrees, which Orca keeps elsewhere. Agents on other computers connected to Orca are left out. Based looks again every 5 seconds.
- **Start.** “Runs in: Orca” lists the agents turned on in Orca. Whether it becomes a chat or a terminal is decided by your setting in Orca, as are account, model and permissions. Orca starts Claude Code without permission prompts unless you change that there. A folder that is not a project in Orca yet becomes one. A worktree is created by Orca, with the setup steps of that project.
- **If a terminal asks something first,** for example whether to trust the folder, Orca cannot hand over the task. Based says so after up to a minute. Answer in Orca, then start again.
- **Questions.** You answer them in Orca. Based refuses to send while an agent waits, and Orca itself refuses it too.
- **Open.** “Open in Orca” asks its window to show the agent. Without an open window, Based says so.
- **Stop.** Only in Orca. Its command has no way to interrupt a chat.

## Coding worktrees

Choose a Git repository root and enable **Use a separate Git worktree** before starting. Based creates a unique branch and folder under `.based-worktrees`. Before creating a worktree in the repository, Coding and Herdr check that Git ignores this folder. If needed, Based appends `/.based-worktrees/` to the repository’s local Git exclude file (`.git/info/exclude` in the main checkout). The rule also applies to linked checkouts. It keeps these working copies out of `git status` and `git add -A` and leaves the shared `.gitignore` unchanged. If other project files would be hidden or an explicit rule includes the folder, creation stops.

Changes compares the current working tree to the starting commit, including new non-ignored files. For an ordinary shared folder the comparison uses HEAD and includes other people's work. The view uses a temporary Git index and object directory. Binary patches are summarized by Git. Very large diffs above 16 MiB fail explicitly.

End all sessions using the new worktree before requesting its removal. Removal is available only for a clean, unchanged worktree created in the current server process. Ignored files, changed branches and new commits prevent removal. Git keeps the branch. After a server restart use Git to inspect the worktree manually. No commit, push or merge is performed.
