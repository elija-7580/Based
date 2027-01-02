// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ChatPart } from "@based/brain";
import { describe, expect, it } from "vitest";
import { workSummary } from "./workSummary.js";

let n = 0;
const tool = (toolName: string, detail = "", extra: Partial<ChatPart> = {}): ChatPart =>
  ({ id: `s${n++}`, kind: "tool", text: "", toolName, detail, status: "done", provisional: false, ...extra });
const command = (description: string | undefined, status: ChatPart["status"] = "done", line = "node check.js"): ChatPart =>
  tool(line, line, { status, input: { kind: "execute", rawInput: { command: line, ...(description ? { description } : {}) } } });

describe("Was eine Antwort getan hat, in einem Satz", () => {
  it("nennt die Arbeit statt einer Zahl von Schritten, in fester Reihenfolge", () => {
    const work = [command("Collect notes"), tool("search", "watering"), tool("read_page", "a"), tool("read_page", "b"), tool("semantic_search", "soil"), command("Check links")];
    expect(workSummary(work).phrase).toBe("Read 2 pages, 2 searches, 2 commands");
  });

  it("zählt dieselbe Seite einmal", () => {
    expect(workSummary([tool("read_page", "a"), tool("read_page", "a"), tool("read_page", "b")]).phrase).toBe("Read 2 pages");
  });

  it("setzt Einzahl und trennt Dateien, Mails, Webseiten und Nachschlagen", () => {
    const work = [tool("web_fetch", "x"), tool("mail_read", "m"), tool("drive_read", "f"), tool("list_databases")];
    expect(workSummary(work).phrase).toBe("Read 1 file, 1 email, 1 web page, 1 lookup");
  });

  it("zählt nur Erledigtes: Laufendes, Wartendes und Änderungen stehen als eigene Zeile da", () => {
    const work = [tool("read_page", "a"), tool("read_page", "b", { status: "running" }), tool("create_page", "New"), tool("search", "x", { status: "waiting" }), tool("list_pages", "", { status: "failed" })];
    expect(workSummary(work).phrase).toBe("Read 1 page");
    expect(workSummary([tool("create_page", "New")])).toEqual({ phrase: "", missed: 0, retried: 0 });
  });

  it("nennt eine einzelne Sache beim Namen", () => {
    expect(workSummary([tool("read_page", "a"), tool("read_page", "a")]).single).toEqual({ label: "Read page", target: "a" });
    expect(workSummary([command("Check links")]).single).toEqual({ label: "Run command", target: "Check links" });
    expect(workSummary([tool("read_page", "a"), tool("read_page", "b")]).single).toBeUndefined();
  });

  it("zeigt nie einen rohen Befehl als Zusammenfassung", () => {
    expect(workSummary([command(undefined, "done", "/bin/bash -lc 'rm -rf build'")])).toEqual({ phrase: "1 command", missed: 0, retried: 0 });
  });

  it("lässt keinen Fehlschlag verschwinden, auch wenn ein anderer Befehl denselben Zweck nennt", () => {
    expect(workSummary([command("Sync project", "failed", "git push"), command("Sync project", "done", "true")])).toMatchObject({ missed: 0, retried: 1 });
    expect(workSummary([command("A", "failed"), command("B", "failed"), command("A")])).toMatchObject({ missed: 1, retried: 1 });
  });

  it("meldet nur, was offen blieb: Ein zweiter Versuch, der klappte, zählt nicht als Fehler", () => {
    expect(workSummary([command("Find empty notes", "failed"), command("Find empty notes")]).missed).toBe(0);
    expect(workSummary([command("Find empty notes"), command("Find empty notes", "failed")]).missed).toBe(1);
    expect(workSummary([command("Find empty notes", "failed"), command("Check links")]).missed).toBe(1);
    expect(workSummary([command(undefined, "failed", "npm test"), command(undefined, "done", "npm test")]).missed).toBe(0);
    expect(workSummary([command(undefined, "failed", "npm test"), command(undefined, "done", "ls")]).missed).toBe(1);
  });
});
