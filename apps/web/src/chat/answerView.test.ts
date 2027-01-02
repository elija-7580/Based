// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { ChatTurnBuilder, type ChatPart } from "@based/brain";
import { describe, expect, it } from "vitest";
import { activityOf } from "./answerView.js";

let n = 0;
const tool = (toolName: string, detail: string, status: ChatPart["status"] = "done", extra: Partial<ChatPart> = {}): ChatPart =>
  ({ id: `s${n++}`, kind: "tool", text: "", toolName, detail, status, provisional: false, ...extra });
const command = (purpose: string, status: ChatPart["status"] = "done"): ChatPart =>
  tool("node check.js", "", status, { input: { kind: "execute", rawInput: { command: "node check.js", description: purpose } } });
const seen = (parts: ChatPart[], { active = false, reconnecting = false } = {}) => activityOf(Object.assign(new ChatTurnBuilder(), { parts }), active, reconnecting, "");

describe("Die Zeile über einer Antwort", () => {
  it("sagt danach, was getan wurde, nicht wie viele Schritte es waren", () => {
    expect(seen([tool("read_page", "a"), tool("read_page", "b"), command("Count notes")])).toMatchObject({ label: "Read 2 pages, 1 command", target: "", missed: 0 });
    expect(seen([tool("read_page", "a")])).toMatchObject({ label: "Read page", target: "a" });
  });

  it("nennt beim Arbeiten den laufenden Schritt und daneben, was schon erledigt ist", () => {
    expect(seen([tool("read_page", "a"), tool("read_page", "b"), tool("search", "soil", "running")], { active: true }))
      .toMatchObject({ target: "soil", done: "Read 2 pages", pending: false });
    expect(seen([tool("search", "soil", "running")], { active: true })!.done).toBeUndefined();
  });

  it("unterscheidet einen nachgeholten Fehlschlag von einem offenen", () => {
    expect(seen([command("Count notes", "failed"), command("Count notes")])).toMatchObject({ missed: 0, retried: 1 });
    expect(seen([command("Count notes", "failed"), command("List notes")])).toMatchObject({ missed: 1, retried: 0 });
  });

  it("bleibt bei reinen Änderungen und beim Nachdenken ohne Zählung", () => {
    expect(seen([tool("create_page", "New", "done", { undo: "x:1" })])).toMatchObject({ label: "Details", canExpand: false });
    expect(seen([{ id: "t", kind: "thinking", text: "Hm", toolName: "", detail: "", status: "done", provisional: false }])).toMatchObject({ label: "Thought", canExpand: true });
    expect(seen([])).toBeUndefined();
  });

  it("geht eine Freigabe vor, steht kein Ziel eines anderen Schritts daneben", () => {
    expect(seen([tool("read_page", "a", "running"), tool("create_page", "New", "waiting")], { active: true })).toMatchObject({ label: "Needs approval", pending: true });
  });
});
