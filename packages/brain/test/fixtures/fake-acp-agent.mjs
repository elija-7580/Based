// BSD-223: Fake-ACP-Agent für Tests (stdio, zeilenweises JSON-RPC). Verhalten nach Prompt-Text:
// "hello" → Text in zwei Stücken + Verbrauch; "edit <pfad>" → Tool-Call, Freigabe, fs/write, Diff;
// "read <pfad>" → fs/read; "wait" → wartet auf session/cancel; "plan" → Plan; "env" → meldet Umgebungsnamen;
// "mcp" → Namen der MCP-Server der Sitzung; "mcp-call <Werkzeug> <JSON>" → ruft es über /mcp auf; "args" → eigene Startargumente; nach session/new meldet er drei
// Slash-Befehle (BSD-313);
// Startargument "--models" → Modell und Denkstufe als ACP `configOptions` (Denkstufen je Modell verschieden),
// "--legacy-models" → nur die ältere Form `models` mit session/set_model; Prompt "config" → aktuelle Wahl;
// {"idea": "…"} (Ideen ausarbeiten, apps/server/test/chain-ideas.test.ts) → ein Vorschlag als Text, bei „[slow]“ in
// der Idee erst nach 4 s;
// sonst: wiederholt die empfangenen Prompt-Blöcke als JSON.
import { createInterface } from "node:readline";

let nextId = 1000;
const pending = new Map();
const sessions = new Map();
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const request = (method, params) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); send({ id, method, params }); });
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const text = (sessionId, t) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });

const MODELS = [
  { value: "gpt-fake", name: "GPT Fake", description: "Best for most tasks" },
  { value: "gpt-fake-mini", name: "GPT Fake mini", description: "Fast" },
  { value: "gpt-fake-pro", name: "GPT Fake Pro" },
];
const EFFORTS = { "gpt-fake": ["low", "medium", "high"], "gpt-fake-mini": ["low", "medium"], "gpt-fake-pro": ["medium", "high", "xhigh"] };
const withModels = process.argv.includes("--models");
const legacyModels = process.argv.includes("--legacy-models");
function configOptions(s) {
  const efforts = EFFORTS[s.model];
  if (!efforts.includes(s.effort)) s.effort = "medium";
  return [
    { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }] },
    { id: "model", name: "Model", category: "model", type: "select", currentValue: s.model, options: [{ group: "main", name: "Main", options: MODELS.slice(0, 2) }, { group: "more", name: "More", options: MODELS.slice(2) }] },
    { id: "reasoning_effort", name: "Reasoning", category: "thought_level", type: "select", currentValue: s.effort, options: efforts.map((e) => ({ value: e, name: e[0].toUpperCase() + e.slice(1) })) },
  ];
}
function sessionExtras(s) {
  s.model = "gpt-fake"; s.effort = "medium";
  if (withModels) return { configOptions: configOptions(s) };
  if (legacyModels) return { models: { currentModelId: s.model, availableModels: MODELS.map((m) => ({ modelId: m.value, name: m.name, description: m.description })) } };
  return {};
}

async function prompt(p) {
  const sid = p.sessionId;
  const s = sessions.get(sid);
  const blocks = p.prompt;
  // Nur der letzte Absatz zählt als Befehl (Based kann Anweisungen/Transkript davorsetzen, BSD-257).
  const t = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n").split("\n\n").at(-1) ?? "";
  if (t === "image-types") {
    text(sid, blocks.filter(b => b.type === "image" && b.data).map(b => b.mimeType).join(","));
    return { stopReason: "end_turn" };
  }
  if (t.startsWith("fake-limit:")) throw new Error("Weekly usage limit reached. Resets "+t.slice(11));
  if (t.includes("Return only JSON") && t.includes("Lunch on Tuesday?") && t.includes("unsent reply body")) {
    text(sid, JSON.stringify({ summary: "Anna asks about lunch.", task: "Check Tuesday", draft: "Tuesday works." }));
    return { stopReason: "end_turn" };
  }
  if (t.startsWith('{"idea":')) {
    const idea = JSON.parse(t).idea;
    if (idea.includes("[slow]")) await new Promise((r) => setTimeout(r, 4000));
    text(sid, "Proposal for: " + idea + "\nRationale: it is cheap to try.\nFirst step: ask five people.\nOpen questions: who pays?");
    update(sid, { sessionUpdate: "usage_update", inputTokens: 40, outputTokens: 25 });
    return { stopReason: "end_turn" };
  }
  if (t === "read-review-day") {
    text(sid, blocks.some(b => b.type === "text" && b.text.includes("Weekly reviews are on Tuesday.")) ? "Weekly reviews are on Tuesday." : "Unknown");
    return { stopReason: "end_turn" };
  }
  if (t === "learn-review-day") {
    const tag = /<((?:based-memory-)[a-f0-9-]+)>/.exec(blocks.map(b => b.text).join(""))?.[1] ?? "based-memory";
    text(sid, "Noted.\n<" + tag.slice(0, 7));
    text(sid, tag.slice(7) + ">Weekly reviews are on Tuesday.</" + tag + ">");
    return { stopReason: "end_turn" };
  }
  if (t === "config") { text(sid, s.model + "@" + s.effort); return { stopReason: "end_turn" }; }
  if (t === "hello") {
    update(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking…" } });
    text(sid, "Hi ");
    text(sid, "there");
    update(sid, { sessionUpdate: "usage_update", inputTokens: 12, outputTokens: 3 });
    return { stopReason: "end_turn" };
  }
  if (t.startsWith("edit ")) {
    const path = t.slice(5);
    update(sid, { sessionUpdate: "tool_call", toolCallId: "t1", title: `Edit ${path}`, kind: "edit", status: "pending", rawInput: { file_path: path } });
    const r = await request("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "t1", title: `Edit ${path}`, kind: "edit", rawInput: { file_path: path } },
      options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "no", name: "Reject", kind: "reject_once" }],
    });
    if (r.outcome.outcome === "cancelled") return { stopReason: s.cancelled ? "cancelled" : "end_turn" };
    if (r.outcome.optionId === "no") {
      update(sid, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "failed", content: [{ type: "content", content: { type: "text", text: "rejected" } }] });
      text(sid, "ok, not editing");
      return { stopReason: "end_turn" };
    }
    try {
      await request("fs/write_text_file", { sessionId: sid, path, content: "new\n" });
      update(sid, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "diff", path, oldText: "old\n", newText: "new\n" }] });
      text(sid, "edited");
    } catch (e) {
      update(sid, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "failed", content: [{ type: "content", content: { type: "text", text: e.message } }] });
      text(sid, "write failed: " + e.message);
    }
    return { stopReason: "end_turn" };
  }
  if (t.startsWith("run ")) {
    // BSD-411: Shell-Befehl (ACP kind „execute“) – fragt um Erlaubnis, läuft aber nicht wirklich
    const command = t.slice(4);
    update(sid, { sessionUpdate: "tool_call", toolCallId: "t2", title: command, kind: "execute", status: "pending", rawInput: { command } });
    const r = await request("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "t2", title: command, kind: "execute", rawInput: { command } },
      options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }],
    });
    if (r.outcome.outcome === "cancelled") return { stopReason: s.cancelled ? "cancelled" : "end_turn" };
    const ok = r.outcome.optionId === "yes";
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "t2", status: ok ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: ok ? "ran" : "rejected" } }] });
    text(sid, ok ? "ran " + command : "not running");
    return { stopReason: "end_turn" };
  }
  if (t.startsWith("read ")) {
    try { const r = await request("fs/read_text_file", { sessionId: sid, path: t.slice(5) }); text(sid, "content: " + r.content); }
    catch (e) { text(sid, "read failed: " + e.message); }
    return { stopReason: "end_turn" };
  }
  if (t === "wait") {
    await new Promise((resolve) => { s.onCancel = resolve; });
    return { stopReason: "cancelled" };
  }
  if (t === "slow") {
    // Antwort in zwei Teilen mit Pause: dazwischen reißt im Test die Verbindung ab.
    text(sid, "First half.");
    await new Promise((r) => setTimeout(r, 6000));
    text(sid, " Second half.");
    return { stopReason: "end_turn" };
  }
  if (t === "steps") {
    // Zwischenmeldung, ein Schritt, dann das Ergebnis: zwei Absätze, nicht ein Satz.
    text(sid, "I check the inbox.");
    update(sid, { sessionUpdate: "tool_call", toolCallId: "c1", title: "based: mail_list", kind: "execute", status: "completed" });
    text(sid, "Task created.");
    return { stopReason: "end_turn" };
  }
  if (t === "late input") {
    // Wie Claude Code: der Aufruf beginnt leer, Titel und Eingabe kommen nach.
    update(sid, { sessionUpdate: "tool_call", toolCallId: "l1", title: "mcp__based__run_tool", kind: "other", status: "pending", rawInput: {} });
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "l1", rawInput: { name: "trash_page", args: { id: "p1", note: "x".repeat(1000) } } });
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "l1", status: "completed", content: [{ type: "content", content: { type: "text", text: "ok" } }] });
    text(sid, "Done.");
    return { stopReason: "end_turn" };
  }
  if (t === "plan") {
    update(sid, { sessionUpdate: "plan", entries: [{ content: "Look", status: "completed", priority: "high" }, { content: "Fix", status: "pending", priority: "high" }] });
    return { stopReason: "end_turn" };
  }
  if (t === "mcp") {
    text(sid, JSON.stringify((s.mcp ?? []).map((m) => m.name)));
    return { stopReason: "end_turn" };
  }
  if (t === "mcp-access") {
    // Was ein Modell über seine Verbindung verraten kann: Adresse und Header.
    text(sid, JSON.stringify(s.mcp));
    return { stopReason: "end_turn" };
  }
  if (t.startsWith("mcp-call ")) {
    // „mcp-call <Werkzeug> <JSON>“: ruft das Werkzeug über den ersten MCP-Server der Sitzung auf, wie eine echte CLI
    const [, name, args] = /^mcp-call (\S+) ([\s\S]*)$/.exec(t);
    const mcp = s.mcp[0];
    const headers = Object.fromEntries((mcp.headers ?? []).map((h) => [h.name, h.value]));
    const r = await fetch(mcp.url, { method: "POST", headers: { ...headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: JSON.parse(args) } }) });
    text(sid, (await r.json()).result.content.map((c) => c.text).join(""));
    return { stopReason: "end_turn" };
  }
  if (t === "args") {
    text(sid, JSON.stringify(process.argv.slice(2)));
    return { stopReason: "end_turn" };
  }
  if (t === "env") {
    text(sid, Object.keys(process.env).sort().join(","));
    return { stopReason: "end_turn" };
  }
  text(sid, JSON.stringify(blocks));
  return { stopReason: "end_turn" };
}

async function handle(m) {
  switch (m.method) {
    case "initialize": return { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: process.env.FAKE_IMAGES === "1" } }, authMethods: [], agentInfo: JSON.parse(process.env.FAKE_AGENT_INFO ?? '{"name":"fake"}') };
    case "session/new": {
      const id = `s${sessions.size + 1}`;
      sessions.set(id, { cwd: m.params.cwd, mcp: m.params.mcpServers });
      // BSD-313: Slash-Befehle kommen wie bei Claude Code kurz nach der Antwort, außerhalb eines Turns.
      setTimeout(() => update(id, { sessionUpdate: "available_commands_update", availableCommands: [
        { name: "review", description: "Review the current changes" },
        { name: "init", description: "Create an AGENTS.md for this folder" },
        { name: "compact", description: "Summarize the conversation", input: { hint: "what to keep" } },
      ] }), 20);
      return { sessionId: id, ...sessionExtras(sessions.get(id)), modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "acceptEdits", name: "Accept edits" }, { id: "plan", name: "Plan" }] } };
    }
    case "session/load": {
      sessions.set(m.params.sessionId, { cwd: m.params.cwd });
      update(m.params.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "earlier" } });
      return null;
    }
    case "session/set_mode": update(m.params.sessionId, { sessionUpdate: "current_mode_update", currentModeId: m.params.modeId }); return null;
    case "session/set_config_option": {
      const s = sessions.get(m.params.sessionId);
      if (!withModels || !s) throw Object.assign(new Error("Method not found: " + m.method), { code: -32601 });
      if (m.params.configId === "model") { if (!EFFORTS[m.params.value]) throw new Error("unknown model"); s.model = m.params.value; }
      else if (m.params.configId === "reasoning_effort") { if (!EFFORTS[s.model].includes(m.params.value)) throw new Error("unknown effort"); s.effort = m.params.value; }
      else throw new Error("unknown option");
      return { configOptions: configOptions(s) };
    }
    case "session/set_model": {
      const s = sessions.get(m.params.sessionId);
      if (!legacyModels || !s || !EFFORTS[m.params.modelId]) throw new Error("unknown model");
      s.model = m.params.modelId;
      return null;
    }
    case "session/prompt": return prompt(m.params);
    default: throw Object.assign(new Error("Method not found: " + m.method), { code: -32601 });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.method && m.id !== undefined) {
    handle(m).then((result) => send({ id: m.id, result }), (e) => send({ id: m.id, error: { code: e.code ?? -32603, message: e.message } }));
  } else if (m.method === "session/cancel") {
    const s = sessions.get(m.params.sessionId);
    if (s) { s.cancelled = true; s.onCancel?.(); }
  } else if (m.id !== undefined && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
  }
});
