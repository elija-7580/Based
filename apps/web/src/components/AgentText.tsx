// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text eines Agenten außerhalb des Chats (Elija 25.12.2026: „hier sind agent dinge auch nicht richtig formatiert“).
// Agenten schreiben Markdown; hier steht es formatiert wie eine Antwort im Chat. Für eine Zeile in einer Liste gilt
// stattdessen `resultLine` (@based/brain), für das Ergebnis eines gelungenen Laufs die Seite (home/RunResultPage.tsx).
import { hasMarkdown, markdownPlain } from "@based/core";
import { Suspense } from "react";
import { part } from "../shell/part.js";
import { ViewBoundary } from "../shell/ViewBoundary.js";
import "./agent-text.css";

// Die Anzeige gehört zum Chat und bleibt außerhalb des Start-Pakets (BSD-595); bis sie da ist, steht der Text ohne Zeichen da.
const Answer = part(() => import("../chat/ChatMessages.js").then((m) => m.AnswerMarkdown));

export function AgentText({ text, className, testID, incomplete }: { text: string; incomplete?: boolean; className?: string; testID?: string }) {
  const plain = <span className="agent-text-plain">{markdownPlain(text)}</span>;
  return (
    <div className={`chat-text agent-text${className ? ` ${className}` : ""}`} data-testid={testID}>
      <ViewBoundary area="Agent text" quiet idle={plain}><Suspense fallback={plain}><Answer text={text} streaming={false} incomplete={incomplete} /></Suspense></ViewBoundary>
    </div>
  );
}

/** Frage eines Agenten: vor der eigentlichen Frage (letzte Zeile) steht oft sein ganzes Ergebnis (brain agents/delegation.ts). */
export function AgentQuestion({ text }: { text: string }) {
  const at = text.trimEnd().lastIndexOf("\n");
  const before = at < 0 ? "" : text.slice(0, at).trim();
  return <>{before ? <AgentText text={before} /> : null}<strong>{markdownPlain(text.slice(at + 1).trim())}</strong></>;
}

/** Auftrag an einen Agenten: von einem Agenten geschrieben ist er Markdown, von Hand getippt behält er seine Zeilen. */
export function TaskText({ text, className }: { text: string; className?: string }) {
  return hasMarkdown(text) ? <AgentText text={text} {...(className ? { className } : {})} /> : <p className={`agent-text-plain${className ? ` ${className}` : ""}`}>{text}</p>;
}
