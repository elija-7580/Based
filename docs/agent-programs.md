# Connecting agent programs

Open Settings → AI models → Agent programs. Discovery checks the executable on the server's PATH without running it. Install and sign in with the vendor yourself. Select Enable for an installed entry or enter a trusted custom command and plain arguments. Start a session in Coding. Removal only changes the list of saved programs. Legacy server overrides remain in force. The Mac app and server prefer `claude-agent-acp` and `codex-acp` when available on the server's PATH at startup. For each missing adapter, Based keeps the existing `npx` command below. The first launch through npx may download that package. No separate adapter installation is required.

Copy setup supplies a local stdio connection. Claude Code and Codex receive a CLI command. For clients accepting the common mcpServers format use the supplied JSON. For other clients enter `based` as executable and `mcp` as its sole argument. Put the Based CLI on the client's PATH first. See [MCP configuration](mcp.md) for permissions and remote use.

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
| Any compatible tool client | MCP | Client starts based mcp | Client | Client | Client and Based permissions | Client | Client | Client | Client | Setup text only |

The offline command index is a projection of [ACP registry metadata](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) ([Apache 2.0](https://github.com/agentclientprotocol/registry/blob/main/LICENSE)). Run `node scripts/update-agent-registry.mjs` and review the command names and arguments before release. Local executable names inferred from package names may differ by distribution. Packages, icons and launch scripts are excluded.
