// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { serverAgentItems, serverAgentSource, type ServerProvider } from "./serverAgents.js";

const p = (x: Partial<ServerProvider> & Pick<ServerProvider, "id">): ServerProvider => ({ name: x.id, kind: "key", ready: false, summary: "Not set up.", isDefault: false, ...x });
const LIST: ServerProvider[] = [
  p({ id: "claude", name: "Claude plan (Claude Code)", kind: "plan", ready: true, summary: "Logged in through Claude Code.", isDefault: true }),
  p({ id: "chatgpt", name: "ChatGPT plan (Codex)", kind: "plan", summary: "Codex is installed but not signed in.", fix: "codex login" }),
  p({ id: "gemini", name: "Gemini CLI", kind: "plan", summary: "Gemini CLI is not installed on the server." }),
  p({ id: "anthropic", name: "Anthropic API", fix: "BASED_ANTHROPIC_API_KEY" }),
  p({ id: "openai", name: "OpenAI", ready: true, summary: "Set up on the server." }),
];

describe("Verbindungen: Agenten auf dem Server", () => {
  it("zeigt, was läuft, und die beiden Abos, die noch eine Anmeldung brauchen, mit Befehl zum Kopieren", () => {
    const copied: string[] = [];
    const items = serverAgentItems(LIST, (t) => copied.push(t));
    expect(items.map((i) => [i.id, i.state])).toEqual([["server-agent:claude", "connected"], ["server-agent:chatgpt", "reconnect"], ["server-agent:openai", "connected"]]);
    expect(items[0]).toMatchObject({ group: "models", detail: "Your plan, on your server", stateText: "Runs agents in the background · default", actions: [] });
    expect(items[1]!.stateText).toBe("Codex is installed but not signed in.");
    expect(items[1]!.actions.map((a) => a.id)).toEqual(["reconnect"]);
    void items[1]!.actions[0]!.run();
    expect(copied).toEqual(["codex login"]);
    expect(items[2]!.detail).toBe("API key, on your server");
    // Server ohne Agenten-Sitzungen: die Abos stehen nicht als „geht nicht“ da
    expect(serverAgentItems([p({ id: "claude", kind: "plan", summary: "Agent sessions are off on this server." })], () => {})).toEqual([]);
  });

  it("fragt den verbundenen Server; ohne Server, bei altem Server (404) oder Netzfehler bleibt die Liste leer", async () => {
    let server: { url: string; token: string } | undefined = { url: "https://s.example/", token: "t" };
    let answer: () => Promise<Response> = async () => new Response(JSON.stringify({ executes: true, providers: LIST }), { status: 200 });
    const calls: [string, string][] = [];
    const source = serverAgentSource({ server: () => server, copy: () => {}, fetch: (async (url: string, init: RequestInit) => { calls.push([url, (init.headers as Record<string, string>).Authorization!]); return answer(); }) as typeof fetch });
    let changes = 0;
    source.subscribe(() => { changes++; });
    const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
    source.refresh!();
    await settle();
    expect(calls).toEqual([["https://s.example/agents/v1/providers", "Bearer t"]]);
    expect(source.items()).toHaveLength(3);
    expect(changes).toBe(1);
    answer = async () => new Response("not found", { status: 404 });
    source.refresh!();
    await settle();
    expect(source.items()).toEqual([]);
    answer = async () => { throw new Error("offline"); };
    source.refresh!();
    await settle();
    expect(source.items()).toEqual([]);
    server = undefined;
    source.refresh!();
    expect(calls).toHaveLength(3);
  });
});
