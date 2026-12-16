// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, test } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import type { HomeItem, HomeList } from "@based/brain/home";
import { readZipEntries, zipEntryData } from "@based/core";
import { paperBrief, paperDocument, paperEpub } from "./paperBrief.js";

const nowMs = new Date(2026, 11, 16, 9, 30).getTime();
const list = (...items: HomeItem[]): HomeList => ({
  items, waiting: 0, groups: items.map(item => ({ id: item.group, label: item.group, items: [item] })),
});
const event: HomeItem = { key: "1", group: "today", kind: "event", title: "Design meeting", atMs: nowMs, endMs: nowMs + 1800000, canDone: true };
const snap: AgentSnapshot = {
  tasks: [], schedules: [], spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "private rules" } },
  projects: [{ id: "id-not-visible", name: "Photography", createdAt: 0, updatedAt: 0, data: { v: 1, status: "active", createdAt: 0, goal: "private goal" } }],
  runs: [],
};

function xml(text: string) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  expect(doc.querySelector("parsererror")?.textContent).toBeUndefined();
  return doc;
}

test("snapshot respects the displayed project, times, incomplete data and narrower scope", () => {
  const today = { ...event, projectID: snap.projects[0]!.id };
  const input = { list: list(today, { ...event, group: "tomorrow", title: "Tomorrow only", allDay: true }), nowMs, snap, capped: true };
  const full = paperBrief(input);
  const focus = paperBrief(input, true);
  today.title = "Updated after opening";
  expect(full.sections.map(s => s.heading)).toEqual(["today", "tomorrow", "Projects"]);
  expect(full.sections[1]?.rows[0]?.detail).toContain("All day");
  expect(full.note).toContain("incomplete");
  expect(focus.sections).toEqual([{ heading: "today", rows: [{ title: "Design meeting", detail: "09:30–10:00 · Calendar · Photography" }] }]);
  expect(paperDocument(focus)).not.toContain("Tomorrow only");
  expect(paperDocument(full)).not.toMatch(/private|id-not-visible|Updated after opening/);
});

test("EPUB has complete OCF metadata and resolvable navigation, with safe, self-contained XHTML", () => {
  const title = 'Fête 📷 & <img src="https://example.com" /> </strong><script>danger</script>\u001b\ud800';
  const brief = paperBrief({ list: list({ ...event, title, context: "private email body" }), nowMs });
  const { name, data, mime } = paperEpub(brief);
  expect(name).toBe("Based-Briefing-2026-12-16-0930.epub");
  const entries = readZipEntries(data);
  expect(entries[0]).toMatchObject({ path: "mimetype", method: 0, localHeaderOffset: 0 });
  expect([...data.slice(28, 30)]).toEqual([0, 0]);
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  expect(decode(data.slice(30, 38))).toBe("mimetype");
  expect(decode(data.slice(38, 58))).toBe(mime);
  const files = new Map(entries.map(entry => [entry.path, decode(zipEntryData(data, entry))]));
  expect(files.get("mimetype")).toBe("application/epub+zip");
  const container = xml(files.get("META-INF/container.xml")!);
  const opf = xml(files.get(container.querySelector("rootfile")!.getAttribute("full-path")!)!);
  expect(opf.querySelector("meta")?.textContent).toBe(new Date(nowMs).toISOString().replace(".000", ""));
  for (const item of opf.querySelectorAll("manifest item")) {
    const file = files.get("EPUB/" + item.getAttribute("href"));
    expect(file).toBeTruthy();
    xml(file!);
  }
  const nav = xml(files.get("EPUB/nav.xhtml")!);
  const content = xml(files.get("EPUB/brief.xhtml")!);
  expect(nav.querySelectorAll("a")).toHaveLength(brief.sections.length + 1);
  expect(content.getElementById(nav.querySelectorAll("a")[1]!.getAttribute("href")!.split("#")[1]!)).toBeTruthy();
  for (const doc of [content, xml(paperDocument(brief))]) {
    expect(doc.querySelector("strong")?.textContent).toEqual(title.slice(0, -2) + "��");
    expect(doc.querySelector("script, [src^='https']")).toBeNull();
    expect(doc.documentElement.textContent).not.toContain("private email body");
    expect(doc.querySelectorAll("img")).toHaveLength(1);
  }
});

test("an empty workspace gets a readable, valid document", () => {
  const empty = paperBrief({ list: list(), nowMs });
  expect(xml(paperDocument(empty)).documentElement.textContent).toContain("No items to show.");
  expect(readZipEntries(paperEpub(empty).data)).toHaveLength(6);
});

test("Home exports only the pending reply count and avoids a contradictory empty state", () => {
  const input = { list: list(), nowMs, waitingReplies: 3 };
  expect(paperBrief(input).note).toBe("3 email drafts to review in Based Mail.");
  expect(paperBrief({ ...input, waitingReplies: 1 }, true).note).toBe("1 email draft to review in Based Mail.");
  expect(paperBrief({ ...input, waitingReplies: 0 }).note).toBe("No items to show.");
});
