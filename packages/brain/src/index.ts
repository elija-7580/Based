// @based/brain – KI-Fundament von Based Next (BSD-159, BSD-77, BSD-74). Reines TypeScript, kein DOM: läuft im
// Browser (Hauptthread und Worker), in Node (Server) und in Tests.
export * from "./events.js";
export { changePageComment, commentOwner, PAGE_COMMENT_TYPE, pageDiscussion, postPageComment, postThreadAnswer, type CommentAnchor, type CommentChange, type CommentOrder, type CommentViewer, type PageCommentData, type ThreadAnswer } from "./agents/pageComments.js";
export { commentPage, commentPages, notionCommentID, storeCommentsTarget, writeNotionComments } from "./agents/importedComments.js";
export * from "./turn.js";
export * from "./sse.js";
export * from "./messages.js";
export * from "./retry.js";
export * from "./context.js";
export * from "./pricing.js";
export * from "./engine.js";
export * from "./planmode.js";
export * from "./history.js";
export * from "./linediff.js";
export * from "./tools.js";
export * from "./tools/toolNames.js";
export * from "./transcript.js";
export * from "./legacy.js";
export * from "./queue.js";
export * from "./reconnect.js";
export { AnthropicProvider, AnthropicStream, ANTHROPIC_FALLBACK_MODELS, type AnthropicOptions } from "./providers/anthropic.js";
export { OpenAIProvider, OpenAIStream, OLLAMA_BASE_URL, type OpenAIOptions, type TokenField } from "./providers/openai.js";
export { KEY_NEEDS_HTTPS, keyNeedsHttps } from "./key-address.js";
export * from "./meeting.js";
export { cleanTranscript, dropEcho, dropHallucinations, isSilenceGuess, isStockLine, isSubtitleCredit } from "./transcript-clean.js";
export * from "./agents/index.js";
export * from "./agents/briefing.js";
export * from "./agents/brief.js";
export * from "./agents/runBrief.js";
export * from "./agents/teamBrief.js";
export * from "./agents/withheld.js";
export * from "./agents/namedSources.js";
export { fromOpen, shownView } from "./agents/openView.js";
export * from "./memory/commitments.js";
export * from "./inbox/index.js";
// 12.12.2026: gemeinsame Befehle und Leseschnittstellen (docs/architecture/domain-commands.md), als Namensraum, weil
// Namen wie TaskView oder ok/fail sonst mit bestehenden Exporten zusammenstoßen.
export * as domain from "./domain/index.js";
export * from "./agentbrain/index.js";
export * from "./recall/index.js";
// BSD-222: Connections (Records, Katalog) ohne SDK; Client und ToolHost über `@based/brain/mcp`.
export * from "./mcp/catalog.js";
export * from "./mcp/connections.js";
// BSD-223: Coding-Agenten (ACP) – Client, Sitzung als ChatEngine, Freigabe-Inbox.
export * from "./acp/index.js";
export * from "./routing.js";
// BSD-231: lokale Modelle nur per Opt-in (Namensraum: sha256Hex u. a. gibt es auch anderswo)
export * as localModels from "./localmodels/index.js";
