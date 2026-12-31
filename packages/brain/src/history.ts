// Aus dem gespeicherten Transkript (ChatEvents) den Verlauf für den nächsten Modellaufruf bauen: Nutzer-Nachrichten,
// Assistenten-Text, Tool-Calls und ihre Ergebnisse. Thinking wird nicht mitgeschickt (die API verlangt es nur
// innerhalb einer laufenden Tool-Schleife). Ein Tool-Call ohne Ergebnis (abgebrochen) bekommt eines, sonst lehnt
// der Anbieter den Verlauf ab.
import { canonicalEqual, derivedID } from "@based/core";
import { githubIssueRowID } from "./agents/githubIssueRowID.js";
import { compactEvents, isKnownChatEvent, type StoredChatEvent } from "./events.js";
import type { ChatMessage } from "./messages.js";
import { TOOL_OUTPUT_MODEL_LIMIT } from "./engine.js";

export function historyFromEvents(events: readonly StoredChatEvent[]): ChatMessage[] {
  return messagesFrom(compactEvents(events));
}

type PendingCall = { callID: string; name: string; arguments: unknown };

/** Only for model history. Hosts can fill in the sending account or resolve an issue reference before asking. */
function sameInput(call: PendingCall, input: unknown, projects: readonly { id: string }[]) {
  const resolved = call.arguments;
  if (canonicalEqual(resolved, input)) return true;
  if (!input || typeof input !== "object" || !resolved || typeof resolved !== "object") return false;
  if ((call.name === "mail_send" || call.name === "mail_draft") && !("account" in input)
    && "account" in resolved && typeof resolved.account === "string") {
    return canonicalEqual({ ...input, account: resolved.account }, resolved);
  }
  if (!["github_comment", "github_close_issue", "github_set_labels"].includes(call.name)
    || !("issue" in input) || typeof input.issue !== "string" || !("issue" in resolved) || typeof resolved.issue !== "string") return false;
  const match = /^https:\/\/[^/]+\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(resolved.issue);
  if (!match) return false;
  const repo = match[1]!, number = match[2]!, ref = input.issue.trim();
  const linked = ref.toLowerCase() === repo.toLowerCase() + "#" + number
    || projects.some(({ id }) => ref === githubIssueRowID(id, repo, Number(number)) || ref === derivedID("github-issue", id, repo, number));
  return linked && canonicalEqual({ ...input, issue: resolved.issue }, resolved);
}

/** The transcript retains previews. Only a successful turn confirms remaining streamed text for another model. */
export function historyForModel(events: readonly StoredChatEvent[], resuming?: PendingCall, projects: readonly { id: string }[] = []): ChatMessage[] {
  const saved = compactEvents(events);
  // A resume executes the pending call as the first step of the next turn. Keep
  // its receipt, without adding an interrupted placeholder for the same call.
  let firstCall: typeof resuming;
  let completed = false;
  for (let i = saved.length - 1; i >= 0; i--) {
    const event = saved[i]!;
    if (!isKnownChatEvent(event)) continue;
    switch (event.type) {
      case "result": case "failed": case "compacted":
        completed = event.type === "result" && !event.isError;
        resuming = undefined;
        break;
      case "started":
        completed = false;
        break;
      case "userMessage":
        completed = false;
        resuming = event.agentPrompt === true ? firstCall : undefined;
        firstCall = undefined;
        break;
      case "toolResult":
        resuming = undefined;
        break;
      case "toolUse":
        if (resuming?.callID === event.id && resuming.name === event.name && sameInput(resuming, event.input, projects)) saved.splice(i, 1);
        firstCall = { callID: event.id, name: event.name, arguments: event.input };
        resuming = undefined;
        break;
      case "textDelta":
        if (!completed) saved[i] = { type: "text", text: "(interrupted – incomplete response)" };
        break;
    }
  }
  return messagesFrom(saved);
}

function messagesFrom(events: readonly StoredChatEvent[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  let pending: ChatMessage | undefined;
  /** Calls des zuletzt geschriebenen Assistenten-Schritts, die noch kein Ergebnis haben. */
  let hasText = false;
  let open: string[] = [];
  const closeOpen = () => {
    for (const id of open) out.push({ role: "tool", content: "(interrupted – no result)", toolCallID: id });
    open = [];
  };
  const flush = () => {
    if (!pending) return;
    if (pending.content !== "" || (pending.toolCalls?.length ?? 0) > 0) {
      out.push(pending);
      open = (pending.toolCalls ?? []).map((c) => c.id);
    }
    pending = undefined;
  };
  const addText = (t: string) => {
    if (t === "") return;
    hasText = true;
    if (pending && (pending.toolCalls?.length ?? 0) > 0) flush();
    if (!pending) {
      closeOpen();
      pending = { role: "assistant", content: t };
    } else pending.content = pending.content ? pending.content + "\n\n" + t : t;
  };
  for (const e of events) {
    if (!isKnownChatEvent(e)) continue;
    switch (e.type) {
      case "userMessage":
        hasText = false;
        flush();
        closeOpen();
        out.push({ role: "user", content: e.text });
        break;
      case "text": case "textDelta":
        addText(e.text);
        break;
      case "toolUse":
        if (!pending) {
          closeOpen();
          pending = { role: "assistant", content: "" };
        }
        pending.toolCalls = [...(pending.toolCalls ?? []), { id: e.id, name: e.name, arguments: e.input }];
        break;
      case "toolResult":
        flush();
        if (open.includes(e.id)) {
          open = open.filter((x) => x !== e.id);
          out.push({ role: "tool", content: e.output.slice(0, TOOL_OUTPUT_MODEL_LIMIT), toolCallID: e.id });
        }
        break;
      case "result": case "failed":
        if (e.type === "result" && !e.isError && !hasText) addText(e.text);
        hasText = false;
        flush();
        closeOpen();
        break;
      case "compacted":
        hasText = false;
        // Alles davor kennt das Modell nur noch als Zusammenfassung (/compact).
        flush();
        closeOpen();
        out.length = 0;
        out.push({ role: "user", content: `Summary of our conversation so far (${e.turns} earlier ${e.turns === 1 ? "turn" : "turns"} were compacted):\n\n${e.summary}` });
        out.push({ role: "assistant", content: "Understood. I'll continue from this summary." });
        break;
      default:
        break;
    }
  }
  flush();
  closeOpen();
  return out;
}
