// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Chat eines Projekts, in dem gerade nichts zu schreiben ist, in der iPhone-App: Das Projekt gibt es nicht mehr, es ruht,
// ist fertig, oder der Workspace lässt nur lesen. Was dort steht und warum, sagt chat/ProjectChat.tsx; ein laufendes
// Projekt mit Feld, Planer und Knöpfen zeichnet weiter das Web.
import { isProjectTurn, type AgentSnapshot } from "@based/brain";
import { taskCard } from "@based/brain/home";
import { circleOf } from "@based/ui";
import { useEffect, useRef, useState } from "react";
import { formatLabel, splitArtifacts } from "../chat/artifacts.js";
import { ArtifactDock, useShelf, useShelfOpen } from "../chat/ArtifactWorkspace.js";
import type { projectThread } from "../chat/projectThread.js";
import { answerBlocks } from "../phone/answerBlocks.js";
import { AreaActions } from "../shell/AreaActions.js";
import { relative } from "../shell/format.js";
import type { History } from "../shell/router.js";
import { useNativePicks } from "./nativeForm.js";
import { ARTIFACT_SYMBOL, openLink, runsOf } from "./NativeChat.js";
import { NativeGone } from "./NativeGone.js";
import { picture } from "./nativePicture.js";
import { sendPart, useNativePart, type NativePiece, type NativeStep, type NativeTurn, type TurnsPatch } from "./nativeScreens.js";

type Entry = ReturnType<typeof projectThread>[number];
const PAGE = "project";

function projectAnswer(entry: Entry) {
  const lead = entry.runs[0]?.data;
  if (!lead || entry.request || !isProjectTurn(lead)) return;
  return entry.teamResult ?? (entry.status === "done" || lead.status === "failed" ? lead.result : undefined);
}

/** Ein Auftrag und was daraus wurde, als Frage und Antwort. Zu entscheiden gibt es hier nichts. */
export function projectTurns(entries: readonly Entry[], projectName: (id: string) => string | undefined): NativeTurn[] {
  // Die Liste im Browser beginnt mit dem Neuesten, ein Gespräch endet damit.
  return [...entries].reverse().flatMap((entry): NativeTurn[] => {
    const { key, request, runs, updatedAt, needsYou } = entry;
    const lead = !request && runs[0] && isProjectTurn(runs[0].data) ? runs[0].data : undefined;
    const card = request && taskCard(request, runs, projectName), said = card ? card.answer || card.result || card.error : projectAnswer(entry);
    const input = card?.input ?? lead?.instructions;
    const pieces: NativePiece[] = [], text = (id: string, value: string) => { if (value.trim()) pieces.push({ id, blocks: answerBlocks(value) }); };
    const steps = runs.map((r): NativeStep => ({ id: r.id, label: r.data.title || r.name, state: circleOf(r === runs[0] && entry.status ? entry.status : r.data.status), open: true }));
    if (steps.length) pieces.push({ id: "runs", steps });
    const deciding = card?.phase === "question" || card?.phase === "proposal";
    if (said && (request?.data.state === "done" || entry.status === "done")) {
      for (const [n, part] of splitArtifacts(said).entries()) {
        if (typeof part === "string") text("text:" + n, part); else pieces.push({ id: "text:" + n, artifact: { title: part.title, detail: formatLabel[part.format], symbol: ARTIFACT_SYMBOL[part.format] } });
      }
    } else if (said && !(card?.phase === "question" && card.question?.text.includes(said))) text("said", said);
    if (request?.data.goalReview?.state === "complete") text("review", request.data.goalReview.text);
    if (card?.question && card.phase === "question") text("question", card.question.text);
    return [
      ...(input ? [{ id: key + ":ask", kind: "ask" as const, runs: runsOf(input) }] : []),
      { id: key, kind: "answer", activity: { label: card?.head ?? (needsYou ? "Needs your input" : "Agent update"), ...(needsYou ? { needs: true as const } : {}) }, pieces, meta: relative(new Date((updatedAt + 978_307_200) * 1000)),
        lines: card && deciding ? [...card.plan.map((s) => s.label + (s.blocked ? " · Blocked" : "")), ...card.reasons] : [],
        tools: [...(said ? [{ id: "copy", label: "Copy", symbol: "doc.on.doc" }] : []), ...(card?.pageID ? [{ id: "page", label: "Open page", symbol: "doc.text" }] : [])] },
    ];
  });
}

export function NativeProjectChat({ snap, projectID, entries, status, history, choose }: {
  snap: AgentSnapshot; projectID: string; entries: readonly Entry[]; /** Warum sich hier nicht schreiben lässt. */ status: string; history: History; choose: (id: string) => void;
}) {
  const project = snap.projects.find((p) => p.id === projectID);
  const [picking, setPicking] = useState(false);
  const others = snap.projects.filter((p) => p.id !== projectID && p.data.status === "active");
  useNativePicks(picking ? { id: "chat-context", title: "Context", sections: [{ choices: [{ label: "General chat", symbol: "bubble.left", run: () => choose("") }, ...others.map((p) => ({ label: p.name, symbol: "folder", run: () => choose(p.id) }))] }] } : undefined, () => setPicking(false));
  return project ? <Thread {...{ snap, project, entries, status, history }} pick={() => setPicking(true)} />
    : <NativeGone pageID={"project-chat/" + projectID} title="This project is unavailable" text="It may have been deleted. Choose another context." symbol="folder" action={{ label: others.length ? "Choose context…" : "General chat", run: () => { if (others.length) setPicking(true); else choose(""); } }} />;
}

function Thread({ snap, project, entries, status, history, pick }: { snap: AgentSnapshot; project: AgentSnapshot["projects"][number]; entries: readonly Entry[]; status: string; history: History; pick: () => void }) {
  const shelf = useShelf(), artifact = useShelfOpen(), /** Beginnt mit etwas, das keine Reihenfolge ist: Auch ein leeres Projekt sagt seines, sonst bliebe der Verlauf davor stehen. */ sent = useRef(new Map<string, string>()), order = useRef("\n"), told = useRef(project.id);
  const turns = projectTurns(entries, (id) => snap.projects.find((p) => p.id === id)?.name);
  useEffect(() => {
    // Ein anderes Projekt: Was die Hülle vom vorigen hat, zählt nicht.
    if (told.current !== project.id) { told.current = project.id; sent.current.clear(); order.current = "\n"; }
    const set = turns.filter((t) => { const next = JSON.stringify(t), same = sent.current.get(t.id) === next; sent.current.set(t.id, next); return !same; }), ids = turns.map((t) => t.id);
    if (!set.length && order.current === ids.join()) return;
    order.current = ids.join();
    const here = new Set(ids);
    for (const id of sent.current.keys()) if (!here.has(id)) sent.current.delete(id);
    sendPart("turns", { page: PAGE, chat: "project:" + project.id, order: ids, set } satisfies TurnsPatch);
  });
  const open = () => history.navigate({ name: "project", id: project.id });
  const press: Record<string, () => void> = { project: open, context: pick };
  const entry = (turn: string) => entries.find((e) => e.key === turn);
  const saidIn = (turn: string) => { const e = entry(turn), d = e?.request?.data; return d ? d.answer || d.result || d.error || "" : e && projectAnswer(e) || ""; };
  useNativePart("chat", {
    page: PAGE, title: project.name, ...(project.data.goal ? { detail: project.data.goal } : {}), queue: [],
    ...(entries.length ? {} : { empty: { title: "No requests yet", text: "Questions, delegated steps and results appear here.", symbol: "bubble.left" } }),
    notes: [{ id: "status", symbol: "folder", lines: [status], buttons: [{ id: "project", label: "Open project" }, { id: "context", label: "Choose context…", quiet: true }] }],
  }, {
    link: openLink, image: picture, button: (note: string, button: string) => { if (note === "status") press[button]?.(); },
    open: (_: string, run: string) => { const kind = snap.runs.find((r) => r.id === run)?.data.kind; if (kind) history.navigate(kind === "request" ? { name: "notifications", request: run } : { name: "agent", id: run }); },
    tool: (turn: string, tool: string) => {
      const at = entry(turn);
      if (tool === "copy") return { copy: saidIn(turn) };
      const page = tool === "page" && at?.request ? taskCard(at.request, at.runs).pageID : undefined;
      if (page) history.navigate({ name: "page", id: page });
      return null;
    },
    artifact: (turn: string, piece: string) => { const found = splitArtifacts(saidIn(turn))[Number(piece.slice("text:".length))]; if (found && typeof found !== "string") shelf?.open(found, "preview"); },
  });
  return artifact ? <ArtifactDock /> : <><div hidden data-native-page={"chat:" + PAGE} data-native-title={project.name} /><AreaActions more={[{ label: "Open project", onSelect: open }, { label: "Choose context…", onSelect: pick }]} /></>;
}
