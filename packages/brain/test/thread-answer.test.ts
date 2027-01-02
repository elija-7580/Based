// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, changePageComment, commentOwner, pageDiscussion, postPageComment, postThreadAnswer, type CommentViewer, type ThreadAnswer } from "../src/index.js";

const PAGE = "page-offer";
const ANN = { author: "user", authorID: "ann", name: "Ann" } as const;

function conversation() {
  const store = new WorkspaceStore({ node: "one", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const root = postPageComment(store, PAGE, ANN, "Which offer is cheaper?")!;
  const answer: ThreadAnswer = { id: "answer-1", pageID: PAGE, threadID: root.id, agentName: "Mara", body: "  The second one.  ", order: { id: "order-1", messageID: root.id } };
  return { store, agents, root, answer };
}

it("posts an agent's answer once, in its conversation and with the order it belongs to", () => {
  const { store, agents, root, answer } = conversation();
  expect(postThreadAnswer(store, answer)).toBe(true);
  expect(postThreadAnswer(store, { ...answer, body: "Something else" })).toBe(false);
  const listed = pageDiscussion(store, PAGE);
  expect(listed).toHaveLength(2);
  expect(listed.find((c) => c.id === answer.id)).toMatchObject({ author: "agent", name: "Mara", body: "The second one.", threadID: root.id, order: answer.order });
  expect(agents.runs()).toEqual([]);
});

it("refuses an answer without text, outside the conversation or after it was resolved", () => {
  const { store, root, answer } = conversation();
  const reply = postPageComment(store, PAGE, ANN, "Including shipping", root.id)!;
  expect(postThreadAnswer(store, { ...answer, body: "  " })).toBe(false);
  expect(postThreadAnswer(store, { ...answer, pageID: "page-other" })).toBe(false);
  expect(postThreadAnswer(store, { ...answer, threadID: reply.id })).toBe(false);
  expect(postThreadAnswer(store, { ...answer, threadID: "gone" })).toBe(false);
  expect(changePageComment(store, PAGE, root.id, commentOwner(), { resolved: true })).toBe("ok");
  expect(postThreadAnswer(store, answer)).toBe(false);
  expect(pageDiscussion(store, PAGE)).toHaveLength(2);
});

it("lets nobody rewrite an agent's answer; only who manages the page removes it", () => {
  const { store, answer } = conversation();
  postThreadAnswer(store, answer);
  const ann: CommentViewer = { ...ANN, canComment: true, moderate: false };
  const seenBy = (who: CommentViewer) => pageDiscussion(store, PAGE, who).find((c) => c.id === answer.id);
  expect(seenBy(ann)).toMatchObject({ canEdit: false, canDelete: false });
  expect(seenBy(commentOwner())).toMatchObject({ canEdit: false, canDelete: true });
  expect(changePageComment(store, PAGE, answer.id, commentOwner(), { body: "Rewritten" })).toBe("forbidden");
  expect(changePageComment(store, PAGE, answer.id, commentOwner(), { remove: true })).toBe("ok");
});
