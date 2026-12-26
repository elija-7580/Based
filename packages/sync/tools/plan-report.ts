// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Abgleichplan als lesbares Markdown, auf Deutsch: kein Teil der App-Oberfläche, sondern die Vorlage, anhand der
// der Besitzer entscheidet. Alles Gekürzte nennt seine Zahl; vollständig steht jeder Eintrag in plan.json.
import type { ChangeItem, PlanAction, PlanEntry, PlanWarning, ReimportPlan } from "@based/core";

const KIND: Record<PlanEntry["kind"], string> = { page: "Seiten", row: "Zeilen", template: "Vorlagen", database: "Datenbanken" };
const CHANGE: Record<PlanEntry["change"], string> = {
  unchanged: "unverändert", created: "in Based angelegt", text: "Text geändert", todo: "nur Häkchen", values: "nur Eigenschaftswerte",
  structure: "Spalten, Ansichten oder Titel", attached: "nur Kommentare, Favorit oder Verweise", unclear: "unklar",
};
const WHY: Record<PlanEntry["why"], string> = {
  unchangedAndMatched: "Unverändert und sicher zugeordnet", changesToCarry: "Sicher zugeordnet, mit Änderungen aus Based", createdInBased: "In Based angelegt",
  noMatch: "Kein Gegenstück in der neuen Fassung", ambiguousMatch: "Mehrere mögliche Gegenstücke", uncertainMatch: "Gegenstück vermutet, aber nicht sicher",
  unclearChange: "Unklar, ob der Unterschied aus Based oder aus Notion kommt", trashedInBased: "In Based gelöscht", freshContentPending: "Der neue Import hat den Inhalt noch nicht geladen",
};
const REASON: Record<PlanEntry["match"]["reasons"][number], string> = {
  sameID: "gleiche ID", notionID: "Notion-ID", notionLink: "Notion-ID in einem Link", title: "gleicher Titel", titlePrefix: "gekürzter Titel", parent: "gleicher Ort",
  database: "gleiche Datenbank", content: "ähnlicher Inhalt", values: "gleiche Werte", columns: "gleiche Spalten", rowTitles: "gleiche Zeilen", uniqueTitle: "Titel nur einmal vorhanden",
  lowOverlap: "Inhalt weicht stark ab", noEvidence: "kein Inhalt zum Gegenprüfen", elimination: "nur übrig geblieben", parentUncertain: "Ort nicht sicher zugeordnet",
  sameTitleTwice: "Titel mehrfach", candidatesTaken: "Gegenstück schon vergeben", tooManyCandidates: "zu viele gleiche Titel",
};
const ITEM: Record<ChangeItem["kind"], string> = {
  added: "neu", edited: "geändert", emptied: "geleert oder gelöscht", todo: "Häkchen", format: "Formatierung", value: "Wert", title: "Titel", icon: "Icon", cover: "Titelbild", pageSetting: "Seiteneinstellung",
  moved: "verschoben", comment: "Kommentar", favorite: "Favorit", home: "Startseite", reference: "Verweis aus einem anderen Bereich", column: "Spalte", view: "Ansicht", databaseTitle: "Titel der Datenbank",
};
const n = (x: number) => x.toLocaleString("de-DE");
const WARN: Record<PlanWarning["code"], (w: PlanWarning) => string> = {
  windowMissesImport: (w) => `**Das Zeitfenster passt vermutlich nicht:** Nur ${n(w.count ?? 0)} von ${n(Number(w.detail))} Einträgen sind darin entstanden. Der Plan ist so nicht brauchbar.`,
  outsideBurst: (w) => `${n(w.count ?? 0)} Einträge entstanden außerhalb des Fensters in derselben Minute (${w.detail}). War das ein weiterer Import, gelten sie hier zu Unrecht als „in Based angelegt“.`,
  stampsUnreliable: () => "Die meisten Records wurden nach dem Import neu gestempelt. Änderungen, die ihre Zeit nicht fortschreiben, sind deshalb nicht erkennbar.",
  deletionsAfterImport: (w) => `${n(w.count ?? 0)} Blöcke wurden nach dem Import endgültig gelöscht. Wo sie standen, ist nicht mehr feststellbar; in der neuen Fassung können sie wieder auftauchen.`,
  deletionsUnknown: () => "Die alte Datei enthält kein Verzeichnis der Löschungen (Archiv). Gelöschtes ist nicht erkennbar.",
  unreadableOld: (w) => `**${n(w.count ?? 0)} Records der alten Datei sind nicht lesbar** und fehlen im Plan (${w.detail}). Die alte Datei nicht löschen.`,
  unreadableFresh: (w) => `${n(w.count ?? 0)} Records der neuen Datei sind nicht lesbar (${w.detail}).`,
  freshPending: (w) => `Der neue Import ist nicht fertig: ${n(w.count ?? 0)} Seiten warten noch auf ihren Inhalt.`,
  orphanBlocks: (w) => `${n(w.count ?? 0)} alte Blöcke gehören zu keiner Seite mehr.`,
  orphanChanges: (w) => `**${n(w.count ?? 0)} davon wurden nach dem Import geschrieben** (Liste unten).`,
  databaseWithoutBlock: (w) => `${n(w.count ?? 0)} alte Datenbanken haben keinen Platz im Baum; ihre Zeilen sind im Plan.`,
};

const LIMIT = 200;
const cut = (s: string, max: number) => { const t = s.replace(/\s+/g, " ").trim(); const c = [...t]; return c.length > max ? c.slice(0, max).join("") + " …" : t; };
/** Titel und Texte stammen aus fremdem Inhalt: Markdown und HTML darin sollen nichts auslösen. */
const esc = (s: string, max = 160) => cut(s, max).replace(/[\\`*_[\]<>|#]/g, "\\$&") || "(ohne Text)";
const name = (e: { title: string; path: string }) => `**${e.title.trim() === "" ? "Ohne Titel" : esc(e.title)}**${e.path === "" ? "" : ` (${esc(e.path)})`}`;
const day = (iso: string) => iso.slice(0, 16).replace("T", " ") + " UTC";

function item(i: ChangeItem): string {
  const what = ITEM[i.kind] + (i.name !== undefined && i.name !== "deletedBlocks" ? ` „${esc(i.name, 80)}“` : "");
  if (i.name === "deletedBlocks") return `${what}: ${i.fresh} Zeilen stehen nur in der neuen Fassung`;
  if (i.kind === "view") return `${what} ${i.old === "added" ? "angelegt" : "geändert"}`;
  const old = i.old === undefined ? "" : i.old === "" ? ": in Based leer" : `: ${esc(i.old, 400)}`;
  return what + old + (i.fresh === undefined ? "" : ` (neue Fassung: ${esc(i.fresh, 400)})`);
}

function detail(e: PlanEntry): string[] {
  const out: string[] = [];
  const m = e.match;
  const measures = [m.coverage !== undefined ? `Text ${Math.round(m.coverage * 100)} %` : "", m.values !== undefined ? `Werte ${Math.round(m.values * 100)} %` : ""].filter((x) => x !== "").join(", ");
  if (m.id !== undefined) out.push(`Gegenstück: ${name({ title: m.title ?? "", path: m.path ?? "" })}, ${m.reasons.map((r) => REASON[r]).join(", ")}${measures ? ` (${measures})` : ""}`);
  else if (m.candidates && m.candidates.length > 0) out.push(`${n(m.candidateCount ?? m.candidates.length)} mögliche: ${m.candidates.slice(0, 3).map(name).join("; ")}${(m.candidateCount ?? 0) > 3 ? " …" : ""}`);
  for (const i of e.items) out.push(item(i));
  for (const i of e.uncertain) out.push("Offen: " + item(i));
  if (e.holds) out.push(`Darunter liegen ${n(e.holds.length)} Einträge, die bleiben oder offen sind: vorher umhängen`);
  return out;
}

export function planMarkdown(plan: ReimportPlan): string {
  const out: string[] = ["# Abgleich: alter Notion-Import und neuer Import", ""];
  const { actions, changes } = plan.counts;
  out.push("Dies ist nur ein Vorschlag. Es wurde nichts geändert, und ohne dein Ja passiert nichts.", "",
    `Alter Import: ${day(plan.window.start)} bis ${day(plan.window.end)}. Verglichen wurden ${n(plan.entries.length)} alte Einträge.`, "");
  out.push("## Übersicht", "", "| | ersetzbar | ersetzen und übernehmen | bleibt | entscheiden |", "|---|---:|---:|---:|---:|");
  const kinds = (["page", "row", "template", "database"] as const).filter((k) => Object.values(actions[k]).some((x) => x > 0));
  for (const k of kinds) out.push(`| ${KIND[k]} | ${n(actions[k].replaceable)} | ${n(actions[k].carryOver)} | ${n(actions[k].keep)} | ${n(actions[k].decide)} |`);
  const classes = Object.keys(CHANGE) as PlanEntry["change"][];
  out.push("", "Was sich seit dem alten Import geändert hat:", "", `| | ${kinds.map((k) => KIND[k]).join(" | ")} |`, `|---|${kinds.map(() => "---:|").join("")}`);
  for (const c of classes) if (kinds.some((k) => changes[k][c] > 0)) out.push(`| ${CHANGE[c]} | ${kinds.map((k) => n(changes[k][c])).join(" | ")} |`);
  out.push("");

  if (plan.warnings.length > 0) out.push("## Zuerst lesen", "", ...plan.warnings.map((w) => "- " + WARN[w.code](w)), "");
  if (plan.bulkEdits.length > 0) out.push("## Sammeländerungen", "", "Viele Einträge in kurzer Zeit geändert, vermutlich nicht von Hand:", "", ...plan.bulkEdits.slice(0, 50).map((b) => `- ${day(b.at)}: ${n(b.entries)} Einträge`), ...(plan.bulkEdits.length > 50 ? [`- … und ${n(plan.bulkEdits.length - 50)} weitere`] : []), "");

  const of = (a: PlanAction) => plan.entries.filter((e) => e.action === a);
  const full = (e: PlanEntry) => { out.push(`- ${name(e)}: ${CHANGE[e.change]}${e.trashed ? ", im Papierkorb" : ""}`); for (const d of detail(e)) out.push("  - " + d); };
  const more = (all: number) => { if (all > LIMIT) out.push(`- … und ${n(all - LIMIT)} weitere, alle in plan.json`); };

  const carry = of("carryOver");
  out.push(`## Ersetzen und Änderungen übernehmen (${n(carry.length)})`, "");
  if (carry.length === 0) out.push("Keine.");
  carry.forEach(full);
  out.push("");

  const open = of("decide");
  out.push(`## Bitte entscheiden (${n(open.length)})`, "");
  if (open.length === 0) out.push("Keine.");
  for (const why of Object.keys(WHY) as PlanEntry["why"][]) {
    const l = open.filter((e) => e.why === why);
    if (l.length === 0) continue;
    out.push(`### ${WHY[why]} (${n(l.length)})`, "");
    // Geändertes immer ganz zeigen; Unverändertes je Titelgruppe, denn darüber lässt sich gemeinsam entscheiden.
    const loud = l.filter((e) => e.items.length + e.uncertain.length > 0), calm = l.filter((e) => e.items.length + e.uncertain.length === 0);
    loud.forEach(full);
    const groups = new Map<string, PlanEntry[]>();
    for (const e of calm) { const k = e.group ?? e.id; const g = groups.get(k); if (g) g.push(e); else groups.set(k, [e]); }
    for (const g of [...groups.values()].sort((a, b) => b.length - a.length).slice(0, LIMIT)) {
      if (g.length === 1) { full(g[0]!); continue; }
      const places = [...new Set(g.map((e) => e.path || "ganz oben"))];
      out.push(`- **${g[0]!.title.trim() === "" ? "Ohne Titel" : esc(g[0]!.title)}**: ${n(g.length)} alte ${KIND[g[0]!.kind]} mit diesem Titel, unverändert (${places.slice(0, 3).map((p) => esc(p)).join("; ")}${places.length > 3 ? " …" : ""})`);
    }
    if (groups.size > LIMIT) out.push(`- … und ${n(groups.size - LIMIT)} weitere Titel, alle in plan.json`);
    out.push("");
  }

  const keep = of("keep");
  out.push(`## Bleibt (${n(keep.length)})`, "");
  if (keep.length === 0) out.push("Keine.");
  for (const why of ["createdInBased", "noMatch", "trashedInBased"] as const) {
    const l = keep.filter((e) => e.why === why);
    if (l.length === 0) continue;
    out.push(`### ${WHY[why]} (${n(l.length)})`, "");
    const loud = l.filter((e) => e.items.length + e.uncertain.length > 0);
    loud.forEach(full);
    const calm = l.filter((e) => e.items.length + e.uncertain.length === 0);
    calm.slice(0, LIMIT).forEach(full);
    more(calm.length);
    out.push("");
  }

  const gone = of("replaceable");
  out.push(`## Ersetzbar (${n(gone.length)})`, "", "Unverändert und sicher zugeordnet. Zeilen und lose Zeilenseiten stehen je Ort zusammen, Seiten und Datenbanken einzeln.", "");
  const singles = gone.filter((e) => e.kind === "database" || (e.kind === "page" && !e.pairedWith)), grouped = new Map<string, number>();
  for (const e of gone) if (!singles.includes(e)) { const k = `${KIND[e.kind]}\u0000${e.match.path ?? ""}`; grouped.set(k, (grouped.get(k) ?? 0) + 1); }
  for (const [k, count] of [...grouped].sort((a, b) => b[1] - a[1])) { const [kind, path] = k.split("\u0000") as [string, string]; out.push(`- ${esc(path || "ganz oben")}: ${n(count)} ${kind === KIND.page ? "lose Zeilenseiten" : kind}`); }
  for (const e of singles) out.push(`- ${name(e)} → ${name({ title: e.match.title ?? "", path: e.match.path ?? "" })}${e.oldLinesMissing ? `; ${n(e.oldLinesMissing)} alte Zeilen stehen dort nicht` : ""}${e.holds ? `; ${n(e.holds.length)} Einträge darunter vorher umhängen` : ""}`);
  out.push("");

  if (plan.orphanItems.length > 0) out.push(`## Geändertes ohne Seite (${n(plan.orphanItems.length)})`, "", ...plan.orphanItems.map((i) => "- " + item(i)), "");
  const others = Object.entries(plan.others).sort((a, b) => b[1] - a[1]);
  out.push("## Sonst", "",
    `- ${n(plan.freshOnly.length)} Einträge gibt es nur in der neuen Fassung.`,
    `- ${n(plan.linkRemaps.length)} Verweise aus Bleibendem zeigen auf Einträge, die ersetzt würden, und müssten umgestellt werden.`,
    `- ${n(plan.entries.reduce((x, e) => x + (e.action === "replaceable" ? e.oldLinesMissing ?? 0 : 0), 0))} unveränderte alte Textzeilen auf ersetzbaren Seiten stehen nicht wörtlich in der neuen Fassung.`,
    ...(others.length > 0 ? [`- Nicht Teil des Plans und unberührt: ${others.map(([k, v]) => `${n(v)} ${esc(k)}`).join(", ")}.`] : []), "");
  return out.join("\n");
}
