// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import { mountView } from "../test/dom.js";
import { ANSWER_LIMIT_MS, ANSWER_PAUSE_MS } from "./answering.js";
import { QuestionChoices } from "./QuestionChoices.js";

const projects = ["first", "second", "archived"].map(id => ({
  id, name: "Atlas", data: { status: id === "archived" ? "archived" : "active" },
})) as AgentSnapshot["projects"];
const clarification = { questionAt: 15, multiple: false, allowProject: true };
const question = { text: "Where?", options: ["Inbox", "A project", "File as note"], clarification };
const answer = vi.fn();
let view: ReturnType<typeof mountView>;
afterEach(() => { view.close(); answer.mockReset(); });

it("shows a searchable list and sends a stable project ID even with duplicate names", () => {
  view = mountView(<QuestionChoices question={question} projects={projects} onAnswer={answer} />);
  expect(view.maybeButton("File as note")).toBeUndefined();
  view.press("A project");
  expect(answer).not.toHaveBeenCalled();
  view.type("Search projects", "other");
  expect(view.host.textContent).toContain("No matching projects");
  view.type("Search projects", "atla");
  expect(view.maybeButton(/archived/)).toBeUndefined();
  view.press("Atlas · second");
  expect(answer).toHaveBeenCalledExactlyOnceWith("Atlas", { questionAt: 15, projectID: "second" });
});

it("can cancel an empty project choice without creating anything", () => {
  view = mountView(<QuestionChoices question={question} projects={[]} onAnswer={answer} />);
  view.press("A project");
  expect(view.host.textContent).toContain("No active projects");
  view.press("Cancel");
  expect(answer).not.toHaveBeenCalled();
  view.press("Inbox");
  expect(answer).toHaveBeenCalledExactlyOnceWith("Inbox", { questionAt: 15 });
});

it("preserves the draft on failure and only submits once while busy", async () => {
  answer.mockRejectedValueOnce(new Error("Offline")).mockImplementationOnce(() => new Promise(() => {}));
  view = mountView(<QuestionChoices question={question} onAnswer={answer} />);
  view.press("Other answer");
  view.type("Your answer", "On Friday");
  view.press("Send answer");
  await vi.waitFor(() => expect(view.host.textContent).toContain("Offline"));
  expect(view.field("Your answer").value).toBe("On Friday");
  view.press("Send answer");
  view.press("Send answer");
  expect(answer).toHaveBeenCalledTimes(2);
});

it("keeps the draft of a request when its answer fails, and takes it again after the pause", async () => {
  answer.mockRejectedValueOnce(new Error("Offline"));
  view = mountView(<QuestionChoices taskID="draft" question={question} onAnswer={answer} />);
  view.press("Other answer");
  view.type("Your answer", "On Friday");
  view.press("Send answer");
  await vi.waitFor(() => expect(view.host.textContent).toContain("Offline"));
  expect(view.field("Your answer").value).toBe("On Friday");
  await vi.waitFor(() => expect(view.maybeButton("Send answer")?.disabled).toBe(false), 3_000);
  view.press("Send answer");
  expect(answer).toHaveBeenCalledTimes(2);
});

it("holds a request for the whole pause after a refused answer", async () => {
  vi.useFakeTimers();
  try {
    answer.mockRejectedValueOnce(new Error("The result changed."));
    view = mountView(<QuestionChoices taskID="pause" question={{ text: "Done?", options: ["Mark complete"] }} onAnswer={answer} />);
    view.press("Mark complete");
    await vi.advanceTimersByTimeAsync(ANSWER_PAUSE_MS - 1);
    expect(view.host.textContent).toContain("The result changed.");
    view.press("Mark complete");
    expect(answer).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    view.press("Mark complete");
    expect(answer).toHaveBeenCalledTimes(2);
  } finally { vi.runAllTimers(); vi.useRealTimers(); }
});

it("frees a request whose answer never arrives", async () => {
  vi.useFakeTimers();
  try {
    answer.mockImplementation(() => new Promise(() => {}));
    view = mountView(<QuestionChoices taskID="lost" question={{ text: "Done?", options: ["Mark complete"] }} onAnswer={answer} />);
    view.press("Mark complete");
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
    expect(view.maybeButton("Mark complete")?.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(view.maybeButton("Mark complete")?.disabled).toBe(false);
    view.press("Mark complete");
    expect(answer).toHaveBeenCalledTimes(2);
  } finally { vi.runAllTimers(); vi.useRealTimers(); }
});

it("combines compatible options in one answer only on explicit submit", async () => {
  view = mountView(<QuestionChoices question={{ ...question, options: ["Red", "Blue"], clarification: { ...clarification, multiple: true } }} onAnswer={answer} />);
  const inputs = view.host.querySelectorAll<HTMLElement>('input[type="checkbox"], [role="checkbox"]');
  expect(inputs).toHaveLength(2);
  inputs[0]!.click();
  inputs[1]!.click();
  await vi.waitFor(() => expect(view.maybeButton("Send answer")?.disabled).toBe(false));
  expect(answer).not.toHaveBeenCalled();
  view.press("Send answer");
  expect(answer).toHaveBeenCalledExactlyOnceWith("Red\nBlue", { questionAt: 15 });
});

it("never adds free text or project routing to an approval", () => {
  view = mountView(<QuestionChoices question={{ text: "Confirm?", options: ["Yes, do it", "File as note"] }} onAnswer={answer} />);
  expect(view.maybeButton("Other answer")).toBeUndefined();
  view.press("Yes, do it");
  expect(answer).toHaveBeenCalledExactlyOnceWith("Yes, do it");
});

it("submits the version shown with the result without displaying its key", () => {
  const acceptance = { questionAt: 15, resultKey: "shown-version" };
  view = mountView(<QuestionChoices question={{ text: "Ready?", options: ["Mark complete", "File as note"], acceptance }} onAnswer={answer} />);
  expect(view.host.textContent).not.toContain(acceptance.resultKey);
  view.press("Mark complete");
  expect(answer).toHaveBeenCalledExactlyOnceWith("Mark complete", acceptance);
});
