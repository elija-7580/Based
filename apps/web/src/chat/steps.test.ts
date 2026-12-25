// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { ChatPart } from "@based/brain";
import { approvalDetail, basedTool, groupSteps, isReadStep, stepLabel, stepPage, stepTarget, targetName } from "./steps.js";

const tool = (id: string, toolName: string, extra: Partial<ChatPart> = {}): ChatPart =>
  ({ id, kind: "tool", text: "", toolName, detail: "", status: "done", provisional: false, ...extra });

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
    const twice = [tool("1", "pwd; ls", { status: "failed", input: { kind: "execute" } }), tool("2", "pwd; ls", { status: "failed", input: { kind: "execute" } }), tool("3", "make", { status: "failed", input: { kind: "execute" } })];
    expect(groupSteps(twice).map((g) => g.parts.length)).toEqual([2, 1]);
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
