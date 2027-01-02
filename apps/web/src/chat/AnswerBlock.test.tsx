// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { later, mount, settle } from "../shell/testDom.js";
import { AnswerReply } from "./AnswerBlock.js";
import { fieldError, parseAnswerBlock, sortedRows } from "./answerBlockFormat.js";
import { AnswerMarkdown } from "./ChatMessages.js";

const table = "Table | Projects\nSource | Tasks\nName | Days\nNorth | 10\nWest | 2";
const form = "Form | Plan\nSource | Tasks\ntext | Project\nnumber | Hours\ndate | Due";
const markdown = (body: string, streaming = false, close = true) =>
  <AnswerMarkdown text={"```based_v1\n" + body + (close ? "\n```" : "")} streaming={streaming} />;

it("only activates a complete, validated fence and keeps source row identity while sorting", () => {
  const ui = mount(markdown(table, true));
  try {
    expect(ui.host.querySelector("table")).toBeNull();
    ui.render(markdown(table, false, false));
    expect(ui.host.querySelector("table")).toBeNull();
    ui.render(markdown(table + "\nOops"));
    expect(ui.host.querySelector("table")).toBeNull();
    ui.render(<AnswerMarkdown text={"```based_v1-preview\n" + table + "\n```"} streaming={false} />);
    expect(ui.host.querySelector("table")).toBeNull();
    ui.render(markdown(table));
    const north = ui.host.querySelector("tbody tr");
    expect(north?.textContent).toBe("North10");
    ui.press("Sort by Days");
    expect(ui.host.querySelector("tbody tr:last-child")).toBe(north);
    expect(ui.host.querySelector('[aria-sort="ascending"]')).toBeTruthy();
    ui.press("Sort by Days");
    expect(ui.host.querySelector("tbody tr")).toBe(north);
    expect(ui.text()).toContain("Source · Tasks");
    const rows = [["North", "10"], ["West", "2"]];
    expect(sortedRows(rows, 1, false)[0]?.index).toBe(1);
    expect(rows[0]?.[0]).toBe("North");
  } finally { ui.unmount(); }
});

it("keeps a failed reply, previews the actual message and locks after confirmation or reopening", async () => {
  const pending = later<boolean>();
  const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValue(pending.promise);
  const view = (answered: boolean) => <AnswerReply.Provider value={() => ({ key: "turn1", conversation: "Example", answered, send })}>
    {markdown(form)}
  </AnswerReply.Provider>;
  const ui = mount(view(false));
  try {
    ui.type("Project", "North");
    ui.type("Hours", "x");
    ui.type("Due", "2027-02-29");
    ui.press("Send reply");
    expect(ui.text()).toContain("Enter a number");
    expect(ui.text()).toContain("Enter a valid date");
    expect(send).not.toHaveBeenCalled();
    ui.type("Hours", "1.5");
    ui.type("Due", "2028-02-29");
    const message = "Plan\nProject: North\nHours: 1.5\nDue: 2028-02-29";
    expect(ui.text()).toContain("Reply to Example");
    expect(ui.text()).toContain(message);
    ui.press("Send reply");
    await settle();
    expect(ui.field("Project")?.value).toBe("North");
    expect(ui.text()).toContain("Couldn’t send");
    ui.press("Send reply");
    expect(send).toHaveBeenLastCalledWith(message);
    pending.resolve(true);
    await settle();
    expect(ui.text()).toContain("Answered");
    ui.render(null);
    ui.render(view(true));
    expect(ui.button("Send reply")).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
  } finally { ui.unmount(); }
});

it("renders units and inert source text, with no executable markup", () => {
  const ui = mount(markdown("Bars | Work | hours\nSource | <img src='https://example.test'>\nNorth | 3\nWest | 6"));
  try {
    expect(ui.host.querySelector("img")).toBeNull();
    expect(ui.host.querySelector<HTMLElement>(".answer-block-bar")?.style.width).toBe("50%");
    expect(ui.text()).toContain("3 hours");
    ui.render(markdown("Metric | Work | hours\nSource | Tasks\nTotal | 9"));
    expect(ui.text()).toContain("9 hours");
    ui.render(markdown(form));
    expect(ui.button("Copy reply")).toBeTruthy();
    expect(ui.button("Send reply")).toBeUndefined();
  } finally { ui.unmount(); }
});

it("bounds all blocks and requires valid choice sets", () => {
  const prefix = "Form | Plan\nSource | Tasks\n";
  const choices = parseAnswerBlock(prefix + "single | Priority | Low | High\nmultiple | Teams | East | West");
  if (choices?.kind !== "form") throw Error("missing choices");
  expect(fieldError(choices.fields[0]!, [])).toBeTruthy();
  expect(fieldError(choices.fields[1]!, ["East", "West"])).toBeUndefined();
  expect(fieldError(choices.fields[0]!, ["High", "Low"])).toBeTruthy();
  expect(fieldError(choices.fields[1]!, ["East", "East"])).toBeTruthy();
  expect(fieldError(choices.fields[1]!, ["Missing"])).toBeTruthy();
  for (const invalid of [table + "\nA | 1".repeat(41), table + "a".repeat(12000), prefix + "single | Priority | Low | Low",
    prefix + "run | Script", prefix + "text | Name\ntext | Name", "Bars | Work | hours\nSource | Tasks\nWest | -1"]) {
    expect(parseAnswerBlock(invalid)).toBeUndefined();
  }
});

it("never submits when selecting an option", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const send = vi.fn();
  const ui = mount(<AnswerReply.Provider value={() => ({ key: "choice", conversation: "Example", answered: false, send })}>
    {markdown("Form | Plan\nSource | Tasks\nsingle | Priority | Low | High\nmultiple | Teams | East | West")}
  </AnswerReply.Provider>);
  try {
    ui.press("Priority");
    await vi.waitFor(() => expect(ui.button("High")).toBeTruthy());
    ui.press("High");
    const checks = ui.host.querySelectorAll<HTMLElement>('input[type="checkbox"], [role="checkbox"]');
    expect(checks.length).toBeGreaterThanOrEqual(2);
    checks[0]!.click();
    await settle();
    expect(ui.text()).toContain("Priority: High\nTeams: East");
    expect(send).not.toHaveBeenCalled();
  } finally { ui.unmount(); vi.unstubAllGlobals(); }
});

it("does not reuse values or sort columns when another block replaces a copy-only answer", () => {
  const ui = mount(markdown(form));
  try {
    ui.type("Project", "North");
    ui.render(markdown("Form | New\nSource | Tasks\ntext | Project\ntext | Owner\ntext | City\ntext | Region"));
    expect(ui.field("Project")?.value).toBe("");
    ui.render(markdown("Table | Work\nSource | Tasks\nA | B | C\na | b | c\nd | e | f"));
    ui.press("Sort by C");
    ui.render(markdown(table));
    expect(ui.host.querySelector("tbody tr")?.textContent).toBe("North10");
    expect(ui.host.querySelector('[aria-sort="ascending"]')).toBeNull();
  } finally { ui.unmount(); }
});

it("leads to the first wrong answer and ties each message to its question", () => {
  const ui = mount(<AnswerReply.Provider value={() => ({ key: "errors", conversation: "Example", answered: false, send: vi.fn() })}>
    {markdown("Form | Plan\nSource | Tasks\ntext | Project\nnumber | Hours\nsingle | Priority | Low | High")}
  </AnswerReply.Provider>);
  try {
    ui.type("Project", "North");
    ui.press("Send reply");
    const hours = ui.field("Hours")!;
    expect(document.activeElement).toBe(hours);
    expect(hours.getAttribute("aria-invalid")).toBe("true");
    expect(ui.field("Project")!.getAttribute("aria-invalid")).not.toBe("true");
    const priority = ui.host.querySelector('[role="group"][aria-label="Priority"]')!;
    expect(document.getElementById(priority.getAttribute("aria-describedby")!)?.textContent).toBe("A response is required.");
    ui.type("Hours", "2");
    ui.press("Send reply");
    expect(document.activeElement).toBe(ui.button("Priority"));
  } finally { ui.unmount(); }
});

it("hands the focus to the confirmation, but never takes it from where the reader went", async () => {
  const view = (key: string, answered: boolean) => <><input aria-label="Composer" />
    <AnswerReply.Provider value={() => ({ key, conversation: "Example", answered, send: async () => true })}>
      {markdown("Form | Plan\nSource | Tasks\ntext | Project")}
    </AnswerReply.Provider></>;
  const ui = mount(view("one", false));
  const note = () => ui.host.querySelector<HTMLElement>('.answer-block > [role="status"]')!;
  const send = () => { ui.type("Project", "North"); ui.button("Send reply")!.focus(); ui.press("Send reply"); };
  try {
    const region = note();
    expect(region.textContent).toBe("");
    send();
    await settle();
    expect(note()).toBe(region);
    expect(region.textContent).toBe("Answered");
    expect(document.activeElement).toBe(region);

    ui.render(view("two", false));
    send();
    const composer = ui.host.querySelector<HTMLInputElement>('[aria-label="Composer"]')!;
    composer.focus();
    await settle();
    expect(note().textContent).toBe("Answered");
    expect(document.activeElement).toBe(composer);

    // Answered on another device while this form holds the focus, then reopened without it.
    ui.render(view("three", false));
    ui.field("Project")!.focus();
    ui.render(view("three", true));
    expect(document.activeElement).toBe(note());
    (document.activeElement as HTMLElement).blur();
    ui.render(view("four", true));
    expect(note().textContent).toBe("Answered");
    expect(document.activeElement).toBe(document.body);
  } finally { ui.unmount(); }
});
