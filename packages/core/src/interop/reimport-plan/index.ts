// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abgleich vor einem sauberen Neuimport aus Notion: Der alte Import (Markdown & CSV) vergab frische Kennungen und keinen
// Fingerabdruck; `commitImport` kann seine Seiten deshalb nicht wiedererkennen. Diese reine Funktion vergleicht den alten
// Workspace mit einem neuen Test-Workspace und schlägt je Seite, Zeile und Datenbank vor, was mit ihr geschehen könnte.
// Sie ändert nichts, und es gibt hier absichtlich keinen Code, der den Plan ausführt. Im Zweifel `keep` oder `decide`.
import type { Block } from "../../model/records.js";
import { linkedPages } from "../../store/links.js";
import { HYBRID_PENDING_KEY } from "../notion-hybrid/structure.js";
import { ChangeFinder, classOf } from "./changes.js";
import { Matcher, type Match } from "./match.js";
import { Snapshot, unixMs, type Entity } from "./snapshot.js";
import type { ActionReason, ChangeClass, ChangeItem, Confidence, EntityKind, PlanAction, PlanEntry, PlanInput, PlanMatch, PlanWarning, ReimportPlan } from "./types.js";

export type * from "./types.js";

/** Meldungen und Vorschläge des Eingangs zeigen auf Seiten, tragen aber nichts, was man retten müsste. */
const PASSING = new Set(["notification", "suggestion"]);
const iso = (ms: number) => new Date(ms).toISOString();

/** Alle Kennungen, die in einem Record außerhalb der Seiten stehen (Felder und `based://…/<id>`-Links). */
function mentioned(b: Block, known: ReadonlyMap<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const id of linkedPages(b)) if (known.has(id)) out.add(id);
  const walk = (v: unknown, depth: number) => {
    if (depth > 12) return;
    if (typeof v === "string") {
      if (known.has(v)) out.add(v);
      else if (v.includes("based://")) for (const m of v.matchAll(/based:\/\/[a-z]+\/([^\s)"\]?#]+)/gi)) if (known.has(m[1]!)) out.add(m[1]!);
    } else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(b.props, 0);
  walk(b.text, 0);
  return out;
}

/** Was außerhalb der Seite an ihr hängt: Kommentare, Favorit, Startseite, Verweise anderer Bereiche. */
function attachments(old: Snapshot): Map<string, ChangeItem[]> {
  const out = new Map<string, ChangeItem[]>();
  const put = (id: string, item: ChangeItem) => { const l = out.get(id); if (l) l.push(item); else out.set(id, [item]); };
  for (const b of old.others) {
    if (b.trashedAt !== undefined || PASSING.has(b.type)) continue;
    const props = (b.props ?? {}) as Record<string, unknown>;
    const comment = (b.type === "pageComment" ? props.pageComment : b.type === "taskComment" ? props.comment : undefined) as { pageID?: string; rowID?: string; body?: unknown } | undefined;
    for (const id of mentioned(b, old.entities)) {
      const about = comment !== undefined && (comment.pageID === id || comment.rowID === id);
      put(id, { kind: about ? "comment" : "reference", id: b.id, type: b.type, ...(about && typeof comment.body === "string" ? { old: comment.body } : {}), at: iso(unixMs(b.updatedAt)) });
    }
  }
  for (const id of old.workspace?.favorites ?? []) if (old.entities.has(id)) put(id, { kind: "favorite" });
  const home = old.workspace?.homePageID;
  if (home !== undefined && old.entities.has(home)) put(home, { kind: "home" });
  return out;
}

function decide(e: Entity, m: Match, c: { change: ChangeClass; items: ChangeItem[]; uncertain: ChangeItem[] }, pending: boolean): [PlanAction, ActionReason] {
  if (c.change === "created") return ["keep", "createdInBased"];
  if (e.trashed) return m.candidateCount > 0 ? ["decide", "trashedInBased"] : ["keep", "trashedInBased"];
  if (m.confidence === "none") return ["keep", "noMatch"];
  if (m.confidence === "ambiguous") return ["decide", "ambiguousMatch"];
  if (pending) return ["decide", "freshContentPending"];
  if (m.confidence === "likely") return ["decide", "uncertainMatch"];
  if (c.uncertain.length > 0) return ["decide", "unclearChange"];
  return c.items.length > 0 ? ["carryOver", "changesToCarry"] : ["replaceable", "unchangedAndMatched"];
}

/** Vergleicht beide Workspaces und schlägt je altem Eintrag eine Aktion vor. Liest nur. */
export function planReimport(input: PlanInput): ReimportPlan {
  const { window } = input;
  if (!(window.start < window.end)) throw new RangeError("The import window must start before it ends.");
  const old = new Snapshot(input.old), fresh = new Snapshot(input.fresh);
  const warnings: PlanWarning[] = [];
  const warn = (code: PlanWarning["code"], count?: number, detail?: string) => { warnings.push({ code, ...(count !== undefined ? { count } : {}), ...(detail !== undefined ? { detail } : {}) }); };

  const deletions = (input.old.deletions ?? []).filter((d) => d.kind === "block" && d.at !== undefined && d.at > window.end).map((d) => d.at!);
  const finder = new ChangeFinder(old, fresh, (): Matcher => matcher, window, deletions);
  const matcher = new Matcher(old, fresh, (e) => finder.inWindow(e.block), (e) => finder.touched(e.block) !== undefined).run();

  const hanging = attachments(old);
  const place = (id: string) => ({ id, title: fresh.entities.get(id)!.title, path: fresh.path(id) });
  const entries = new Map<string, PlanEntry>();
  const none: Match = { confidence: "none", reasons: [], candidates: [], candidateCount: 0 };
  for (const e of old.entities.values()) {
    const created = !finder.inWindow(e.block);
    let m = matcher.result.get(e.id);
    if (!m) {
      // In Based angelegt oder gelöscht: kein Anwärter, aber ein gleicher Titel in der neuen Fassung gehört gemeldet.
      const same = matcher.sameTitle(e);
      m = same.length > 0 ? { confidence: "none", reasons: ["title"], candidates: same.slice(0, 10), candidateCount: same.length } : none;
    }
    const f = m.id === undefined ? undefined : fresh.entities.get(m.id);
    const c = created ? { change: "created" as ChangeClass, items: [], uncertain: [], bulkOnly: false, oldLinesMissing: 0 } : finder.of(e, f);
    const items = [...c.items, ...(hanging.get(e.id) ?? [])];
    const change = created ? "created" : classOf(items, c.uncertain);
    const pending = f !== undefined && (f.block as Record<string, unknown>)[HYBRID_PENDING_KEY] !== undefined;
    const [action, why] = decide(e, m, { change, items, uncertain: c.uncertain }, pending);
    const match: PlanMatch = { confidence: m.confidence, reasons: m.reasons };
    if (f) Object.assign(match, place(f.id));
    if (m.coverage !== undefined) match.coverage = Math.round(m.coverage * 100) / 100;
    if (m.values !== undefined) match.values = Math.round(m.values * 100) / 100;
    if (!f && m.candidateCount > 0) { match.candidates = m.candidates.slice(0, 10).map(place); match.candidateCount = m.candidateCount; }
    const entry: PlanEntry = {
      id: e.id, kind: e.kind, title: e.title, path: old.path(e.id), createdAt: iso(unixMs(e.block.createdAt)), updatedAt: iso(unixMs(e.block.updatedAt)),
      match, change, items, uncertain: c.uncertain, action, why,
    };
    if (e.trashed) entry.trashed = true;
    if (c.bulkOnly) entry.bulkOnly = true;
    if (c.oldLinesMissing > 0) entry.oldLinesMissing = c.oldLinesMissing;
    if (m.confidence === "ambiguous") entry.group = `${e.kind}:${e.loose || "untitled"}`;
    entries.set(e.id, entry);
  }

  const byFresh = new Map<string, PlanEntry[]>();
  for (const e of entries.values()) if (e.match.id !== undefined) { const l = byFresh.get(e.match.id); if (l) l.push(e); else byFresh.set(e.match.id, [e]); }
  for (const l of byFresh.values()) if (l.length > 1) for (const e of l) e.pairedWith = l.filter((x) => x !== e).map((x) => x.id);

  // Nichts Bleibendes darf mit einer ersetzten Seite darüber verschwinden.
  const goes = (e: PlanEntry | undefined) => e?.action === "replaceable" || e?.action === "carryOver";
  for (const e of entries.values()) {
    if (goes(e)) continue;
    const above = entries.get(old.entities.get(e.id)!.parent ?? "");
    if (above?.match.id !== undefined) e.freshParent = above.match.id;
    const seen = new Set<string>();
    for (let up = above; up && goes(up) && !seen.has(up.id); up = entries.get(old.entities.get(up.id)!.parent ?? "")) { seen.add(up.id); (up.holds ??= []).push(e.id); }
  }

  const linkRemaps: ReimportPlan["linkRemaps"] = [];
  for (const e of old.entities.values()) {
    const entry = entries.get(e.id)!;
    // Was ganz ersetzt wird, braucht keine Umleitung; aus Übernommenem zählen nur die geänderten Blöcke.
    const carried = new Set(goes(entry) ? entry.items.map((i) => i.id) : []);
    if (entry.action === "replaceable") continue;
    for (const b of [e.block, ...e.lines.map((l) => l.block)]) {
      if (goes(entry) && !carried.has(b.id)) continue;
      const targets = linkedPages(b);
      for (const v of Object.values(b.values ?? {})) for (const id of (v as { relation?: { _0?: string[] } }).relation?._0 ?? []) targets.add(id);
      for (const id of targets) {
        const to = entries.get(id);
        if (goes(to) && to!.match.id !== undefined) linkRemaps.push({ from: e.id, block: b.id, old: id, fresh: to!.match.id });
      }
    }
  }

  const orphanItems = old.orphans.flatMap((b): ChangeItem[] => {
    const at = finder.touched(b), l = at === undefined ? undefined : old.line(b);
    return l && l.key !== "" ? [{ kind: finder.inWindow(b) ? "edited" : "added", id: b.id, type: b.type, old: l.text, at: iso(at!) }] : [];
  });

  const list = [...entries.values()];
  const inside = list.filter((e) => e.change !== "created").length;
  if (list.length > 0 && inside / list.length < 0.5) warn("windowMissesImport", inside, `${list.length}`);
  for (const [at, n] of bursts(list.filter((e) => e.change === "created"))) warn("outsideBurst", n, iso(at));
  if (!finder.stampsReliable) warn("stampsUnreliable");
  if (input.old.deletions === undefined) warn("deletionsUnknown");
  else if (deletions.length > 0) warn("deletionsAfterImport", deletions.length);
  for (const [code, l] of [["unreadableOld", input.old.unreadable], ["unreadableFresh", input.fresh.unreadable]] as const) if (l && l.length > 0) warn(code, l.length, l.slice(0, 5).map((x) => `${x.kind} ${x.id}`).join(", "));
  const pending = [...fresh.entities.values()].filter((e) => (e.block as Record<string, unknown>)[HYBRID_PENDING_KEY] !== undefined).length;
  if (pending > 0) warn("freshPending", pending);
  if (old.orphans.length > 0) warn("orphanBlocks", old.orphans.length);
  if (orphanItems.length > 0) warn("orphanChanges", orphanItems.length);
  if (old.databasesWithoutBlock.length > 0) warn("databaseWithoutBlock", old.databasesWithoutBlock.length);

  const others: Record<string, number> = {};
  for (const b of old.others) others[b.type] = (others[b.type] ?? 0) + 1;
  return {
    version: 1,
    window: { start: iso(window.start), end: iso(window.end) },
    entries: list,
    freshOnly: [...fresh.entities.values()].filter((e) => !e.trashed && !byFresh.has(e.id)).map((e) => ({ kind: e.kind, ...place(e.id) })),
    linkRemaps,
    bulkEdits: finder.bulk.map((b) => ({ at: iso(b.at), entries: b.entries })),
    orphanItems,
    others,
    counts: count(list, old.records, fresh.records),
    warnings,
  };
}

/** Minuten, in denen außerhalb des Fensters viele Einträge entstanden: vermutlich ein weiterer Import. */
function bursts(created: PlanEntry[]): [number, number][] {
  const perMinute = new Map<number, number>();
  for (const e of created) { const t = Math.floor(Date.parse(e.createdAt) / 60_000) * 60_000; perMinute.set(t, (perMinute.get(t) ?? 0) + 1); }
  return [...perMinute].filter(([, n]) => n >= 25).sort((a, b) => a[0] - b[0]).slice(0, 10);
}

function count(entries: PlanEntry[], old: number, fresh: number): ReimportPlan["counts"] {
  const kinds: EntityKind[] = ["page", "row", "template", "database"];
  const per = <K extends string>(keys: readonly K[]) => Object.fromEntries(kinds.map((k) => [k, Object.fromEntries(keys.map((x) => [x, 0]))])) as Record<EntityKind, Record<K, number>>;
  const actions = per<PlanAction>(["replaceable", "carryOver", "keep", "decide"]);
  const changes = per<ChangeClass>(["unchanged", "created", "text", "todo", "values", "structure", "attached", "unclear"]);
  const confidence: Record<Confidence, number> = { sure: 0, likely: 0, ambiguous: 0, none: 0 };
  for (const e of entries) { actions[e.kind][e.action] += 1; changes[e.kind][e.change] += 1; confidence[e.match.confidence] += 1; }
  return { actions, changes, confidence, records: { old, fresh } };
}
