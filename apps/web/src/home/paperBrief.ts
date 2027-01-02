// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "@based/brain";
import { approvalText, homeItemTime, type HomeItem, type HomeList } from "@based/brain/home";
import { crc32, writeZip } from "@based/core";
import mark from "../../../../docs/design/logo/based-mark.svg?raw";
import { mailBriefLabel } from "./mailBrief.js";
import { projectFlow } from "./branches.js";

export interface BriefInput {
  list: HomeList;
  snap?: AgentSnapshot;
  nowMs: number;
  capped?: boolean;
  waitingReplies?: number;
}
type Row = { title: string; detail: string };
type Section = { heading: string; rows: Row[] };
export interface PaperBrief {
  when: Date;
  title: string;
  stamp: string;
  note: string;
  sections: Section[];
}

const labels = {
  approval: "Approval", question: "Question", stale: "Review", running: "Running", queued: "Queued",
  due: "Task", event: "Calendar", finished: "Result", notification: "Notification",
};

function time(item: HomeItem, now: number): string {
  const at = homeItemTime(item, now);
  if (item.allDay) return [at, "All day"].filter(Boolean).join(" · ");
  if (item.kind !== "event" || !item.endMs || item.endMs <= item.atMs) return at;
  const end = new Date(item.endMs);
  const sameDay = end.toDateString() === new Date(item.atMs).toDateString();
  return at + "–" + homeItemTime({ kind: "event", group: sameDay ? "today" : "week", atMs: item.endMs }, now);
}

// Capture only display fields. The export must never contain a hidden copy of a run, tool arguments,
// notification body or project configuration. Preview and both file formats use the same frozen rows.
export function paperBrief({ list, snap, nowMs, capped, waitingReplies = 0 }: BriefInput, focus = false): PaperBrief {
  const when = new Date(nowMs);
  const projects = new Map(snap?.projects.map(p => [p.id, p.name]));
  const runs = new Map(snap?.runs.map(r => [r.id, r.data.projectID]));
  const sections: Section[] = [];
  for (const group of list.groups) {
    if (focus && !["needs", "review", "running", "overdue", "today", "queued"].includes(group.id)) continue;
    const rows = group.items.filter(item => item.kind !== "more").map(item => {
      const project = item.projectID ?? (item.runID && runs.get(item.runID));
      const label = item.needs?.kind === "approval" ? approvalText(item.needs.tool)
        : item.card?.state === "failed" ? "Stopped" : labels[item.kind as keyof typeof labels];
      const detail = [time(item, nowMs), label, project && projects.get(project)].filter(Boolean).join(" · ");
      return { title: item.title, detail };
    });
    if (rows.length) sections.push({ heading: group.label, rows });
  }
  if (!focus && snap) {
    const rows = projectFlow(snap, list).map(p => ({ title: p.name, detail: p.status }));
    if (rows.length) sections.push({ heading: "Projects", rows });
  }
  return {
    when, sections,
    title: focus ? "Today & pending" : "Home briefing",
    stamp: when.toLocaleString("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }),
    note: [waitingReplies > 0 ? mailBriefLabel(waitingReplies) + " in Based Mail." : !sections.length && "No items to show.", capped && "The due task list is incomplete. Check Tasks for all deadlines."].filter(Boolean).join(" "),
  };
}

// XML 1.0 excludes isolated surrogate halves and some control characters present in copied titles.
function escapeText(value: string): string {
  return value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "�")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export const paperLogo = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(mark);
const sheet = `
  body { margin: 0 auto; max-width: 38em; line-height: 1.45; overflow-wrap: anywhere; }
  h1, h2, p { margin: 0; }
  h1, h2 { break-after: avoid; page-break-after: avoid; }
  h1 { font-size: 1.45em; }
  h1 img { width: 1em; height: 1em; vertical-align: middle; }
  h2 { margin-top: 1.4em; font-size: 1.12em; border-bottom: thin solid; }
  .row { margin-top: .65em; break-inside: avoid; page-break-inside: avoid; }
  @page { margin: 14mm; }
  @media print { body { font-family: sans-serif; font-size: 12pt; } }
`;

function xhtml(title: string, body: string): string {
  return `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head><title>${escapeText(title)}</title><style type="text/css">${sheet}</style></head>
<body>${body}</body></html>`;
}

export function paperDocument(brief: PaperBrief, logo = paperLogo): string {
  return xhtml(brief.title, `<h1><img src="${logo}" alt="" /> Based · ${escapeText(brief.title)}</h1>
<p>${escapeText(brief.stamp)}</p>${brief.note ? "<p>" + escapeText(brief.note) + "</p>" : ""}
${brief.sections.map((section, index) => `<section id="s${index}"><h2>${escapeText(section.heading)}</h2>
${section.rows.map(row => `<p class="row"><strong>${escapeText(row.title)}</strong><br />${escapeText(row.detail)}</p>`).join("\n")}
</section>`).join("\n")}`);
}

// EPUB 3.3. OCF requires an uncompressed mimetype first, with no BOM, extra field or line ending.
// All artwork is bundled. There are no remote references, scripts, forms or access tokens.
export function paperEpub(brief: PaperBrief) {
  const { when, sections } = brief;
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = [when.getFullYear(), pad(when.getMonth() + 1), pad(when.getDate())].join("-");
  const title = "Based · " + brief.title + " · " + day;
  const modified = when.toISOString().split(".")[0] + "Z";
  const encode = (text: string) => new TextEncoder().encode(text);
  const body = encode(paperDocument(brief, "mark.svg"));
  const id = "based-" + when.getTime() + "-" + crc32(body);
  const mime = "application/epub+zip";
  const container = `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  const opf = `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">${id}</dc:identifier><dc:title>${escapeText(title)}</dc:title><dc:language>en</dc:language>
<meta property="dcterms:modified">${modified}</meta></metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="brief" href="brief.xhtml" media-type="application/xhtml+xml"/>
<item id="logo" href="mark.svg" media-type="image/svg+xml"/>
</manifest><spine><itemref idref="brief"/></spine></package>`;
  const nav = xhtml(title, `<nav epub:type="toc"><h1>Contents</h1><ol>
<li><a href="brief.xhtml">${escapeText(brief.title)}</a></li>
${sections.map((section, index) => `<li><a href="brief.xhtml#s${index}">${escapeText(section.heading)}</a></li>`).join("\n")}
</ol></nav>`);
  const data = writeZip([
    { path: "mimetype", data: encode(mime), compress: false },
    { path: "META-INF/container.xml", data: encode(container) },
    { path: "EPUB/package.opf", data: encode(opf) },
    { path: "EPUB/nav.xhtml", data: encode(nav) },
    { path: "EPUB/brief.xhtml", data: body },
    { path: "EPUB/mark.svg", data: encode(mark) },
  ], when);
  const name = "Based-Briefing-" + day + "-" + pad(when.getHours()) + pad(when.getMinutes()) + ".epub";
  return { name, mime, data, summary: title };
}
