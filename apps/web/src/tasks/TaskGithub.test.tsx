// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Was nach GitHub geht, gehört dem Issue und der Rückfrage, für die es geschrieben oder geholt wurde. Dazu der Workflow:
// Speichern geht erst, wenn er geladen ist.
import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const github = vi.hoisted(() => ({ review: vi.fn(), comment: vi.fn(async () => ({})) }));
vi.mock("../brain/github.js", () => ({
  reviewGitHubTask: github.review,
  githubApi: { issue: async () => ({ write: true, labels: [] }), comment: github.comment, labels: vi.fn() },
}));
const answer = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("./runtime.js", () => ({ tasksRuntime: () => ({ runner: { answer } }) }));
vi.mock("../shell/ai.js", async (original) => ({ ...(await original<object>()), aiSetting: { get: () => true, subscribe: () => () => {} } }));
vi.mock("../shell/storage.js", async (original) => {
  const config = { url: "https://test.invalid", token: "example" };
  return { ...(await original<object>()), syncConfig: { get: () => config, subscribe: () => () => {} } };
});
const { connectTaskGithub, TaskGithubPanel } = await import("./TaskGithub.js");
const { WorkflowDialog } = await import("./WorkflowDialog.js");

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  github.comment.mockClear();
  github.review.mockReset();
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  Object.assign(proto, { showModal, close });
  vi.unstubAllGlobals();
});
type Task = ComponentProps<typeof TaskGithubPanel>["task"];
const task = (n: number) => ({ id: "t" + n, name: "Issue " + n, createdAt: 0, updatedAt: 0, data: { githubIssue: { repo: "acme/app", number: n, state: "open", updatedAt: "r1", labels: [] } } }) as unknown as Task;
const show = (n: number) => flushSync(() => root.render(<TaskGithubPanel task={task(n)} readOnly={false} />));
const dialog = (id: string) => document.querySelector<HTMLDialogElement>(`dialog[data-testid=${id}], [data-testid=${id}] dialog, dialog:has([data-testid=${id}])`);
const button = (label: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(label));
async function choose(label: string) {
  await vi.waitFor(() => {
    if (!document.querySelector("[role=menuitem]")) flushSync(() => host.querySelector<HTMLButtonElement>('button[aria-label="GitHub actions"]')!.click());
    expect([...document.querySelectorAll("[role=menuitem]")].some((m) => m.textContent?.includes(label))).toBe(true);
  });
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.includes(label))!.click());
}

it("ein Kommentar für Issue 1 geht nach dem Wechsel nicht an Issue 2", async () => {
  show(1);
  await choose("Comment…");
  const area = document.querySelector("textarea")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Only for issue 1");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  show(2);
  expect(dialog("github-comment-dialog")?.open ?? false).toBe(false);
  expect(document.querySelector("textarea")?.value ?? "").toBe("");
  const post = button("Post to GitHub");
  if (post) flushSync(() => post.click());
  expect(github.comment).not.toHaveBeenCalled();
});

it("schließen, abbrechen, neu öffnen: die späte erste Antwort ersetzt die neuere nicht", async () => {
  const answers: ((title: string) => void)[] = [];
  github.review.mockImplementation(() => new Promise((done) => answers.push((title) => done({ issue: { title }, confirmCompletion: vi.fn() }))));
  show(1);
  await choose("Close issue…");
  flushSync(() => button("Cancel", dialog("github-close-dialog")!)!.click());
  await choose("Close issue…");
  expect(answers).toHaveLength(2);
  answers[1]!("Current title");
  await vi.waitFor(() => expect(document.body.textContent).toContain("“Current title” will be closed"));
  answers[0]!("Stale title");
  await new Promise((r) => setTimeout(r, 10));
  expect(document.body.textContent).toContain("“Current title” will be closed");
});

it("Workflow: vor dem Laden und nach einem Ladefehler speichern weder Knopf noch Tasten", async () => {
  let fail: (e: Error) => void = () => {};
  const agents = vi.fn((q: { op: string }) => (q.op === "workflow" ? new Promise((_, no) => { fail = no; }) : Promise.resolve()));
  flushSync(() => root.render(<WorkflowDialog client={{ agents } as never} snap={undefined} onClose={() => {}} />));
  const attempt = () => {
    flushSync(() => button("Save")!.click());
    flushSync(() => host.querySelector("[data-testid=tasks-workflow-dialog]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(agents.mock.calls.map(([q]) => q.op)).toEqual(["workflow"]);
  };
  attempt();
  fail(new Error("offline"));
  await vi.waitFor(() => expect(host.textContent).toContain("offline"));
  attempt();
});

it("C02-5: ein nicht abgeschickter Kommentar steht beim nächsten Öffnen wieder da, nach dem Senden nicht mehr", async () => {
  sessionStorage.clear();
  show(3);
  await choose("Comment…");
  const area = () => document.querySelector<HTMLTextAreaElement>("dialog[open] textarea")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), "Half a thought");
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });
  flushSync(() => button("Cancel", document.querySelector("dialog[open]")!)!.click());
  await choose("Comment…");
  expect(area().value).toBe("Half a thought");
  flushSync(() => button("Post to GitHub", document.querySelector("dialog[open]")!)!.click());
  await vi.waitFor(() => expect(github.comment).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(document.querySelector("dialog[open]")).toBeNull());
  await choose("Comment…");
  expect(area().value).toBe("");
});

it("ein stilles Issue: der Plan startet an der Aufgabe, einmal je Klick, und nur solange niemand angefangen hat", async () => {
  connectTaskGithub({} as never);
  const silent = (n: number, extra: object = {}, readOnly = false) => {
    const t = task(n);
    Object.assign(t.data, { state: "question", question: { text: "?", actionID: "github-triage", options: ["Plan a response", "File as note"] }, ...extra });
    flushSync(() => root.render(<TaskGithubPanel task={t} readOnly={readOnly} />));
  };
  silent(5, {}, true);
  expect(button("Plan a response")).toBeUndefined();
  silent(5);
  flushSync(() => button("Plan a response")!.click());
  await vi.waitFor(() => expect(host.textContent).toContain("The main agent is on it."));
  expect(answer).toHaveBeenCalledExactlyOnceWith("t5", "Plan a response");
  silent(5, { state: "understanding", question: undefined });
  expect(button("Plan a response")).toBeUndefined();
});
