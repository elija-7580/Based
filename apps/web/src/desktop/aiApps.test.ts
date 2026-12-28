// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-581: Schnipsel für „Connect AI apps“ – This Mac ohne Token (stdio über `based mcp`), Server mit eigenem Token.
import { describe, expect, it } from "vitest";
import { askedWhen, macSetup, ownMemoryOff, pasteTarget, serverSetup, serverTarget, tokenName, whereToPaste } from "./aiApps.js";

describe("Connect AI apps (BSD-581)", () => {
  it("This Mac: der Client startet `based mcp`, kein Token im Schnipsel", () => {
    expect(macSetup("claude-code", "/Users/e/.local/bin/based")).toBe("/Users/e/.local/bin/based connect claude");
    expect(macSetup("claude-code", "/Users/e/My Tools/based")).toBe("'/Users/e/My Tools/based' connect claude");
    expect(macSetup("opencode", "based")).toBe("based connect opencode");
    const desktop = JSON.parse(macSetup("claude-desktop", "/Users/e/.local/bin/based-beta")) as unknown;
    expect(desktop).toEqual({ mcpServers: { based: { command: "/Users/e/.local/bin/based-beta", args: ["mcp"] } } });
    expect(JSON.parse(macSetup("cursor", "based"))).toEqual({ mcpServers: { based: { command: "based", args: ["mcp"] } } });
    expect(macSetup("cursor", "based")).toContain('"args": ["mcp"]');
    for (const c of ["claude-code", "claude-desktop", "cursor", "codex", "opencode"] as const) expect(macSetup(c, "based")).not.toMatch(/token|bdo_/i);
  });

  it("Server: Streamable HTTP mit eigenem Token; Claude Desktop über `based mcp` mit Umgebung", () => {
    const url = "https://based.example.com/", token = "bdo_abc";
    expect(serverSetup("claude-code", url, token, "based")).toBe("claude mcp add --scope user --transport http based https://based.example.com/mcp --header 'Authorization: Bearer bdo_abc'");
    expect(JSON.parse(serverSetup("cursor", url, token, "based"))).toEqual({ mcpServers: { based: { url: "https://based.example.com/mcp", headers: { Authorization: "Bearer bdo_abc" } } } });
    expect(JSON.parse(serverSetup("claude-desktop", url, token, "/u/based"))).toEqual({ mcpServers: { based: { command: "/u/based", args: ["mcp"], env: { BASED_URL: "https://based.example.com", BASED_TOKEN: "bdo_abc" } } } });
  });

  it("Codex uses a local command or the remote MCP endpoint with a dedicated key", () => {
    expect(macSetup("codex", "/Users/Some User/bin/based")).toBe("'/Users/Some User/bin/based' connect codex");
    expect(serverSetup("codex", "https://example.org/", "bdm_test", "ignored")).toBe('[mcp_servers.based]\nurl = "https://example.org/mcp"\nhttp_headers = { Authorization = "Bearer bdm_test" }');
    expect(whereToPaste("codex", "server")).toContain("~/.codex/config.toml");
    expect(tokenName("codex", ["Codex"])).toBe("Codex 2");
  });

  it("Eigenes Gedächtnis der App: sagt, wo man es abschaltet, nur wo es belegt ist", () => {
    expect(ownMemoryOff("claude-code")).toContain("/memory");
    expect(ownMemoryOff("claude-desktop")).toContain("pause memory");
    expect(ownMemoryOff("codex")).toContain("off by default");
    expect(ownMemoryOff("cursor")).toBeUndefined();
  });

  it("Token-Namen eindeutig, Ziel Server nur mit eigenem (nicht dem lokalen) Server", () => {
    expect(tokenName("cursor", [])).toBe("Cursor");
    expect(tokenName("claude-code", ["Claude Code", "Claude Code 2", "iPhone"])).toBe("Claude Code 3");
    expect(serverTarget(undefined, undefined)).toBeUndefined();
    expect(serverTarget({ url: "http://127.0.0.1:5123", token: "t" }, "http://127.0.0.1:5123/")).toBeUndefined();
    expect(serverTarget({ url: "https://b.example/", token: "t" }, "http://127.0.0.1:5123")).toEqual({ url: "https://b.example", token: "t" });
    expect(serverTarget({ url: "https://b.example", token: "" }, undefined)).toBeUndefined();
  });

  it("jeder Client sagt, wo das Schnipsel hingehört", () => {
    expect(whereToPaste("claude-desktop", "mac")).toContain("claude_desktop_config.json");
    expect(whereToPaste("cursor", "mac")).toContain("mcp.json");
    expect(whereToPaste("claude-code", "server")).toContain("Terminal");
    for (const c of ["claude-code", "codex", "opencode"] as const) {
      expect(whereToPaste(c, "mac")).toContain("take your tasks");
      expect(pasteTarget(c, "mac")).toBe("Terminal");
    }
    expect(pasteTarget("codex", "server")).toBe("Codex");
    expect(whereToPaste("opencode", "server")).toContain("opencode.json");
    expect(JSON.parse(serverSetup("opencode", "https://b.example/", "bdm_t", "based"))).toEqual({ mcp: { based: { type: "remote", url: "https://b.example/mcp", enabled: true, headers: { Authorization: "Bearer bdm_t" } } } });
  });
});

describe("Requests from AI apps (BSD-609)", () => {
  it("Zeit der Rückfrage als halber Satz", () => {
    const now = new Date(2026, 10, 19, 12, 0);
    expect(askedWhen(now.getTime() - 10_000, now)).toBe("just now");
    expect(askedWhen(now.getTime() - 5 * 60_000, now)).toBe("5 min ago");
    expect(askedWhen(now.getTime() - 2 * 3_600_000, now)).toBe("2 h ago");
    expect(askedWhen(new Date(2026, 10, 18, 9, 0).getTime(), now)).toBe("yesterday");
    expect(askedWhen(new Date(2026, 10, 3, 9, 0).getTime(), now)).toBe("on 3 Nov");
  });
});
