// BSD-257: ChatGPT über den Codex-Login – reine Teile (Login-Ausgabe deuten, Denkstufe, Status, Doctor).
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentStatus, chatgptStatus, claudePlanStatus, DEFAULT_AGENTS, parseCodexLoginStatus, toolCatalog, withCodexEffort, type DoctorTool, type StatusContext } from "../src/index.js";
import { codexLoginState } from "../src/acp/stdio.js";

describe("BSD-257 Codex-Login", () => {
  it("deutet `codex login status`", () => {
    expect(parseCodexLoginStatus("Logged in using ChatGPT\n", 0)).toBe("chatgpt");
    expect(parseCodexLoginStatus("Logged in using an API key - sk-proj-***ABCD\n", 0)).toBe("apiKey");
    expect(parseCodexLoginStatus("Not logged in\n", 1)).toBe("none");
    expect(parseCodexLoginStatus("", 1)).toBe("none");
    expect(parseCodexLoginStatus("Logged in\n", 0)).toBe("chatgpt");
    expect(parseCodexLoginStatus("error: unknown subcommand", null)).toBe("unknown");
  });

  it.each([null, 1, 2])("ein abgebrochener oder fehlerhafter Login-Check meldet kein aktives Abo (%s)", code => {
    expect(parseCodexLoginStatus("Logged in using ChatGPT", code)).toBe("unknown");
  });

  it("verwechselt eine API-Anmeldung mit einem ChatGPT-Hinweis nicht mit einem Abo", () => {
    expect(parseCodexLoginStatus("Warning: ChatGPT unavailable\nLogged in using an API key", 0)).toBe("apiKey");
    expect(parseCodexLoginStatus("Logged in with ChatGPT\nLogged in using an API key", 0)).toBe("unknown");
    expect(parseCodexLoginStatus("Logged in using", 0)).toBe("unknown");
    expect(parseCodexLoginStatus("Warning: another login method found\nLogged in with ChatGPT\r\n", 0)).toBe("chatgpt");
  });

  it("Denkstufe als Codex-Override, nur für Codex, ersetzt einen alten", () => {
    const codex = DEFAULT_AGENTS.find((a) => a.id === "codex")!;
    expect(withCodexEffort(codex, "low").args).toEqual([...codex.args, "-c", 'model_reasoning_effort="low"']);
    expect(withCodexEffort(codex, "auto").args.at(-1)).toBe('model_reasoning_effort="medium"');
    const twice = withCodexEffort(withCodexEffort(codex, "low"), "high");
    expect(twice.args.filter((a) => a.startsWith("model_reasoning_effort"))).toEqual(['model_reasoning_effort="high"']);
    expect(withCodexEffort(codex, undefined)).toBe(codex);
    const claude = DEFAULT_AGENTS.find((a) => a.id === "claude")!;
    expect(withCodexEffort(claude, "high")).toBe(claude);
  });

  it("Status je Fund", () => {
    const base = { agentEnabled: true, path: "/bin/codex", version: "codex-cli 0.58.0", login: "chatgpt" as const, cwd: "/w", install: "npm i -g @openai/codex" };
    expect(chatgptStatus(base)).toMatchObject({ ready: true, summary: expect.stringContaining("ChatGPT") });
    expect(chatgptStatus({ ...base, cwd: undefined })).toMatchObject({ ready: false, summary: expect.stringContaining("--coding-root") });
    expect(chatgptStatus({ ...base, path: undefined })).toMatchObject({ ready: false, installed: false, fix: "npm i -g @openai/codex" });
    expect(chatgptStatus({ ...base, login: "unknown" })).toMatchObject({ ready: false, fix: "codex login" });
  });

  it("Doctor: Codex nicht angemeldet → needsLogin; mit ChatGPT → ready", () => {
    const tools: DoctorTool[] = toolCatalog("linux").map((t) => ({ ...t, path: `/bin/${t.id}`, version: undefined }));
    const ctx: StatusContext = { claudeLoggedIn: true, unapprovedKeys: () => [], found: () => true, approveHint: () => "" };
    const codex = DEFAULT_AGENTS.find((a) => a.id === "codex")!;
    expect(agentStatus(codex, tools, { ...ctx, codexLogin: "none" })).toMatchObject({ state: "needsLogin", fix: "codex login" });
    expect(agentStatus(codex, tools, { ...ctx, codexLogin: "chatgpt" })).toMatchObject({ state: "ready", summary: expect.stringContaining("ChatGPT") });
    expect(agentStatus(codex, tools, { ...ctx, codexLogin: "unknown" })).toMatchObject({ state: "unknown", fix: undefined });
    expect(agentStatus(codex, tools, ctx).state).toBe("ready");
  });

  it("#608: die Meldungen stehen als reiner Text in den Einstellungen, also ohne Backticks", () => {
    const codex = DEFAULT_AGENTS.find((a) => a.id === "codex")!, claude = DEFAULT_AGENTS.find((a) => a.id === "claude")!;
    const tools: DoctorTool[] = toolCatalog("linux").map((t) => ({ ...t, path: `/bin/${t.id}`, version: undefined }));
    const ctx: StatusContext = { claudeLoggedIn: false, unapprovedKeys: () => [], found: () => true, approveHint: () => "", codexLogin: "none" };
    const keyed: StatusContext = { ...ctx, unapprovedKeys: () => ["EXAMPLE_KEY"] };
    const base = { agentEnabled: true, path: "/bin/x", version: "1", cwd: "/w", install: "npm i" };
    const texts = [
      ...(["none", "apiKey", "unknown"] as const).map((login) => chatgptStatus({ ...base, login }).summary),
      claudePlanStatus({ ...base, npx: true, loggedIn: false }).summary, claudePlanStatus({ ...base, npx: true, path: undefined, loggedIn: false }).summary,
      ...[ctx, keyed].flatMap((c) => [codex, claude].map((a) => agentStatus(a, tools, c).summary)),
      agentStatus({ ...codex, id: "own", command: "own-agent" }, [], { ...ctx, found: () => false }).summary,
    ];
    expect(texts.filter((t) => t.includes("`"))).toEqual([]);
    expect(texts.filter((t) => /“(codex login|claude|own-agent)”/.test(t))).toHaveLength(texts.length);
  });

  it("codexLoginState ruft `codex login status` auf", async () => {
    const bin = mkdtempSync(join(tmpdir(), "codex-"));
    const path = join(bin, "codex");
    writeFileSync(path, "#!/bin/sh\n[ \"$1 $2\" = \"login status\" ] && { echo 'Logged in using ChatGPT' >&2; exit 0; }\nexit 3\n");
    chmodSync(path, 0o755);
    expect(await codexLoginState(path, { PATH: process.env.PATH })).toBe("chatgpt");
    writeFileSync(path, "#!/bin/sh\necho 'Not logged in'; exit 1\n");
    expect(await codexLoginState(path, { PATH: process.env.PATH })).toBe("none");
  });

  it("Claude-Abo: Status je Fund", () => {
    const base = { agentEnabled: true, path: "/bin/claude", version: "2.1.0 (Claude Code)", loggedIn: true, npx: true, cwd: "/w", install: "npm i -g @anthropic-ai/claude-code" };
    expect(claudePlanStatus(base)).toMatchObject({ ready: true, agent: "claude", summary: "Logged in through Claude Code (2.1.0)." });
    expect(claudePlanStatus({ ...base, version: "2.1 (beta) (Claude Code)" }).summary).toBe("Logged in through Claude Code (2.1 (beta)).");
    expect(claudePlanStatus({ ...base, agentEnabled: false })).toMatchObject({ ready: false, summary: expect.stringContaining("turned off") });
    expect(claudePlanStatus({ ...base, path: undefined })).toMatchObject({ ready: false, installed: false, fix: "npm i -g @anthropic-ai/claude-code" });
    expect(claudePlanStatus({ ...base, loggedIn: false })).toMatchObject({ ready: false, fix: "claude" });
    expect(claudePlanStatus({ ...base, npx: false })).toMatchObject({ ready: false, summary: expect.stringContaining("npx") });
    expect(claudePlanStatus({ ...base, cwd: undefined })).toMatchObject({ ready: false, summary: expect.stringContaining("--coding-root") });
  });
});
