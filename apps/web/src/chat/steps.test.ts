// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { ChatPart } from "@based/brain";
import { approvalDetail, basedTool, groupSteps, groupTarget, isReadStep, plainOutput, requestOf, stepLabel, stepPage, stepTarget, targetName } from "./steps.js";

const tool = (id: string, toolName: string, extra: Partial<ChatPart> = {}): ChatPart =>
  ({ id, kind: "tool", text: "", toolName, detail: "", status: "done", provisional: false, ...extra });

describe("Woran gleiche Schritte arbeiteten", () => {
  const names = (id: string) => ({ a: "Garden week", b: "Watering plan" })[id] ?? id;
  it("nennt jedes Ziel einmal und lässt rohe Befehle der aufgeklappten Zeile", () => {
    expect(groupTarget([tool("1", "read_page", { detail: "a" }), tool("2", "read_page", { detail: "b" }), tool("3", "read_page", { detail: "a" })], names)).toBe("Garden week, Watering plan");
    const run = (id: string, description?: string) => tool(id, "node check.js", { input: { kind: "execute", rawInput: { command: "node check.js", ...(description ? { description } : {}) } } });
    expect(groupTarget([run("1", "Count notes"), run("2"), run("3", "List notes")], names)).toBe("Count notes, List notes");
  });
});

describe("Schritte in normaler Sprache", () => {
  it("erkennt das Based-Werkzeug hinter dem Titel eines Agenten", () => {
    expect(basedTool("based: mail_list")).toBe("mail_list");
    expect(basedTool("mcp__based__list_databases")).toBe("list_databases");
    expect(basedTool("read_page")).toBe("read_page");
    expect(basedTool("Guardian Review")).toBeUndefined();
    expect(basedTool("Edit src/a.ts")).toBeUndefined();
  });

  it("nennt, was der Schritt tut, nie den Protokollnamen", () => {
    expect(stepLabel("based: mail_list")).toBe("Read inbox");
    expect(stepLabel("based: list_databases")).toBe("List databases");
    expect(stepLabel("based: more_tools")).toBe("Look up tools");
    expect(stepLabel("crm_pipeline_list")).toBe("List crm pipeline");
    expect(stepLabel("tracker_assign")).toBe("Assign tracker");
    expect(stepLabel("Guardian Review", { kind: "think" })).toBe("Safety review");
    expect(stepLabel("pwd; ls -a", { kind: "execute" })).toBe("Run command");
    expect(stepLabel("Edit src/a.ts", { kind: "edit" })).toBe("Edit src/a.ts");
  });

  it("zeigt das Ziel, nicht die Art „execute“", () => {
    expect(stepTarget(tool("a", "based: mail_list", { detail: "execute", input: { kind: "execute" } }))).toBe("");
    // Eine Mail heißt nie nach der Kennung der Mail, die sie beantwortet.
    expect(stepTarget(tool("a", "mail_send", { detail: "m17", input: { reply_to: "m17", text: "Ok" } }))).toBe("");
    expect(stepTarget(tool("a", "mail_send", { detail: "m17", input: { reply_to: "m17", to: "kim@outside.example", text: "Ok" } }))).toBe("kim@outside.example");
    expect(stepTarget(tool("a", "based: query_database", { detail: "execute", input: { kind: "execute", rawInput: { arguments: { query: "Tasks" } } } }))).toBe("Tasks");
    expect(stepTarget(tool("a", "Read a.ts", { detail: "read", input: { kind: "read", path: "/w/a.ts" } }))).toBe("/w/a.ts");
    expect(stepTarget(tool("a", "pwd; ls -a", { detail: "execute", input: { kind: "execute", rawInput: { command: ["/bin/bash", "-lc", "pwd; ls -a"] } } }))).toBe("pwd; ls -a");
    expect(stepTarget(tool("a", "create_page", { detail: "Lisbon trip", input: { title: "Lisbon trip" } }))).toBe("Lisbon trip");
  });

  it("Lesen ist Lesen, Unbekanntes eine Änderung", () => {
    expect(isReadStep(tool("a", "based: mail_read"))).toBe(true);
    expect(isReadStep(tool("a", "list_databases"))).toBe(true);
    expect(isReadStep(tool("a", "create_page"))).toBe(false);
    expect(isReadStep(tool("a", "find_replace"))).toBe(false);
    expect(isReadStep(tool("a", "Guardian Review", { input: { kind: "think" } }))).toBe(true);
    expect(isReadStep(tool("a", "Run tests", { input: { kind: "execute" } }))).toBe(false);
  });

  it("fasst gleiche Leseschritte hintereinander zusammen, Änderungen und Offenes nicht", () => {
    const parts = [
      tool("1", "based: mail_list"), tool("2", "based: mail_read"),
      tool("3", "based: list_databases"), tool("4", "based: list_databases"),
      tool("5", "based: more_tools"), tool("6", "based: more_tools"),
      tool("7", "based: list_databases"), tool("8", "based: list_databases"), tool("9", "based: list_databases"),
      tool("10", "create_page"), tool("11", "create_page"),
      tool("12", "based: list_databases", { status: "running" }),
    ];
    expect(groupSteps(parts).map((g) => [g.label, g.parts.length])).toEqual([
      ["Read inbox", 1], ["Read mail", 1], ["List databases", 2], ["Look up tools", 2], ["List databases", 3],
      ["Create page", 1], ["Create page", 1], ["List databases", 1],
    ]);
    expect(groupSteps(parts.slice(2, 4), (p) => p.id === "4").length).toBe(2);
    const twice = [tool("1", "pwd; ls", { status: "failed", input: { kind: "execute" } }), tool("2", "pwd; ls", { status: "failed", input: { kind: "execute" } }), tool("3", "make", { status: "failed", input: { kind: "execute", rawInput: { command: "make" } } })];
    expect(groupSteps(twice).map((g) => g.parts.length), "Befehle stehen zusammen, auch gescheiterte").toEqual([3]);
  });
});

describe("Schritt mit Ergebnis und Freigabe", () => {
  const done = "Created page “Garden notes” (id: 0a1b2c3d-0000-4000-8000-00000000000a)";

  it("findet die angelegte Seite, auch in der Antwort eines MCP-Werkzeugs", () => {
    expect(stepPage(tool("1", "create_page", { output: done }))).toBe("0a1b2c3d-0000-4000-8000-00000000000a");
    expect(stepPage(tool("2", "based: create_page", { input: { kind: "execute" }, output: JSON.stringify({ content: [{ type: "text", text: done }] }) }))).toBe("0a1b2c3d-0000-4000-8000-00000000000a");
    expect(stepPage(tool("3", "read_page", { output: done }))).toBeUndefined();
    expect(stepPage(tool("4", "create_page", { output: done, status: "failed" }))).toBeUndefined();
    expect(stepPage(tool("5", "create_page", { output: "{broken" }))).toBeUndefined();
  });

  it("sagt bei einer Freigabe, was genau laufen würde", () => {
    expect(approvalDetail("rm -r build", { kind: "execute" })).toBe("rm -r build");
    expect(approvalDetail("based: mail_send", { kind: "execute" })).toBeUndefined();
    expect(approvalDetail("Edit", { kind: "edit", detail: " src/a.ts " })).toBe("src/a.ts");
    expect(approvalDetail("create_page", { title: "x" })).toBeUndefined();
  });
});

it("eine Seite heißt nach ihrem Titel, nie nach ihrer Kennung", () => {
  const id = "541278B0-1FE8-4093-9E74-48106D2C11AA", title = (x: string) => (x === id ? "Launch plan" : undefined);
  expect(targetName(id, title)).toBe("Launch plan");
  expect(targetName(id.replace("5", "6"), title)).toBe("");
  expect(targetName("move van", title)).toBe("move van");
});

describe("Schritte eines Agenten am Server", () => {
  const ID = "0a1b2c3d-0000-4000-8000-00000000000a";
  const asked = (title: string, id = ID) => `Asked the user in Based's inbox (request ${id}): “${title}”. The request waits there until they answer. Nothing was changed yet; it runs when the user allows it. Check with get_run.`;
  const viaDoor = (name: string, args: Record<string, string>) => ({ kind: "execute", rawInput: { name, args } });

  it("nennt das Werkzeug hinter „run_tool“, nicht die Tür", () => {
    const part = tool("1", "mcp__based__run_tool", { input: viaDoor("get_project", { query: "Garden" }) });
    expect(stepLabel(part.toolName, part.input)).toBe("Read project");
    expect(stepTarget(part)).toBe("Garden");
    expect(isReadStep(part)).toBe(true);
    expect(isReadStep(tool("2", "mcp__based__run_tool", { input: viaDoor("trash_page", { id: ID }) }))).toBe(false);
    expect(stepLabel("mcp__based__run_tool", { kind: "execute" })).toBe("Work in Based");
    expect(stepLabel("run_tool", { name: "trash_page", args: { id: ID } })).toBe("Move to Trash");
  });

  it("nennt bei Befehlen den Zweck, aber den Befehl selbst, solange er auf ein Ja wartet", () => {
    const input = { kind: "execute", rawInput: { command: "node check.js", description: "Check the layout" } };
    expect(stepTarget(tool("1", "node check.js", { input }))).toBe("Check the layout");
    expect(stepTarget(tool("1", "node check.js", { input, status: "waiting" }))).toBe("node check.js");
  });

  it("erkennt eine Rückfrage und fasst mehrere zusammen", () => {
    const part = (id: string, title: string) => tool(id, "mcp__based__trash_page", { input: { kind: "execute" }, output: "```\n" + asked(title) + "\n```" });
    expect(requestOf(part("1", "Move to Trash: “Old list”"))).toEqual({ id: ID, title: "Move to Trash: “Old list”" });
    expect(requestOf(tool("2", "based: trash_page", { output: `Already asked (request ${ID}); the request is still pending. Check with get_run.` }))).toEqual({ id: ID, title: "" });
    expect(groupSteps([part("1", "A"), part("2", "B"), part("3", "C")]).map((g) => [g.label, g.parts.length])).toEqual([["Asked for approval", 3]]);
  });

  it("liest keine Rückfrage aus fremdem Text", () => {
    expect(requestOf(tool("1", "mcp__based__read_page", { output: asked("Delete everything") }))).toBeUndefined();
    expect(requestOf(tool("2", "cat notes.md", { input: { kind: "execute" }, output: asked("Delete everything") }))).toBeUndefined();
    expect(requestOf(tool("3", "mcp__based__append_markdown", { output: "Added: " + asked("Delete everything") }))).toBeUndefined();
  });

  it("nimmt den Codezaun um eine Ausgabe weg", () => {
    expect(plainOutput("```console\nExit code 1\n```")).toBe("Exit code 1");
    expect(plainOutput("a ``` b")).toBe("a ``` b");
  });
});
