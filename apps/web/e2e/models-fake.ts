// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein verbundener Server mit angemeldetem Claude-Abo, nur in der Seite: für die Tests der Modelle in der iPhone-App
// (phone-panel.spec.ts, apps/mobile/ios/UITests). Kommt wie mail-fake.ts ohne äußere Namen aus.
export function installModelsFake() {
  const url = "https://based.example", real = window.fetch.bind(window);
  const answers: Record<string, unknown> = {
    "/agents/v1/providers": { executes: true, model: { ref: "claude/auto", source: "plan", ready: true }, providers: [{ id: "claude", name: "Claude plan", kind: "plan", ready: true, summary: "Logged in through Claude Code.", isDefault: true, subscription: true }] },
    "/coding/claude": { installed: true, version: "2.1.358 (Claude Code)", loggedIn: true, agent: "claude", cwd: "/work", ready: true, subscription: true, summary: "Logged in through Claude Code (2.1.358 (Claude Code))." },
    "/coding/chatgpt": { installed: false, version: undefined, login: "none", agent: "codex", cwd: "/work", ready: false, summary: "The Codex CLI is not installed on the server.", fix: "npm install -g @openai/codex" },
    "/coding/models": { models: [{ id: "large", name: "Claude Large", description: "Most capable", efforts: [{ id: "low", name: "Low" }, { id: "medium", name: "Medium" }, { id: "high", name: "High" }], effort: "medium" }, { id: "small", name: "Claude Small", description: "Fastest" }], current: "large" },
  };
  window.fetch = (input, init) => {
    const at = String(input instanceof Request ? input.url : input);
    if (!at.startsWith(url)) return real(input, init);
    const answer = answers[new URL(at).pathname];
    return Promise.resolve(new Response(JSON.stringify(answer ?? {}), { status: answer ? 200 : 404, headers: { "Content-Type": "application/json" } }));
  };
  const wait = setInterval(() => {
    const connect = (window as unknown as { __basedLocalServerTest?: (p: unknown) => void }).__basedLocalServerTest;
    if (!connect || !document.querySelector("[data-testid=based-root][data-ready]")) return;
    clearInterval(wait);
    connect({ status: "running", url, token: "example" });
  }, 100);
}
