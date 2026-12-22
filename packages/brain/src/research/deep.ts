// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Deep Research im Chat (14. 12. 2026, nach Odysseus' src/deep_research.py, github.com/odysseus-dev/odysseus,
// AGPL-3.0-or-later; Ablauf und Prompts angelehnt, gekürzt und auf Based zugeschnitten): Plan mit Teilfragen →
// Runden aus Suchanfragen, Treffern und gelesenen Quellen → Zwischenstand → „reicht das?“ → Bericht mit nummerierten
// Quellen. Jeder Schritt wird eine Werkzeug-Karte im Chat (`toolUse`/`toolResult`), der Bericht die Antwort.
// Modellaufrufe gehen über `write` (ein Aufruf ohne Werkzeuge) und funktionieren so mit API-Modellen und Abo-Sitzungen.
import type { ChatEvent } from "../events.js";
import { formatHits, WEB_FETCH_TOOL, WEB_SEARCH_TOOL, type WebApi, type WebHit } from "./web.js";

export const RESEARCH_PLAN_TOOL = "research_plan";
export const RESEARCH_NOTES_TOOL = "research_notes";

export interface ResearchOptions {
  question: string;
  web: WebApi;
  write(system: string, prompt: string, signal: AbortSignal): Promise<string>;
  signal: AbortSignal;
  /** Höchstens so viele Such-Runden (Standard 2). */
  rounds?: number;
  /** Suchanfragen je Runde (Standard 3). */
  queries?: number;
  /** Neue Quellen, die je Runde gelesen werden (Standard 5). */
  reads?: number;
  /** Heutiges Datum für die Prompts (Standard: jetzt, ISO-Tag). */
  today?: string;
}

export interface ResearchSource { n: number; url: string; title: string; text: string }

const SYSTEM = "You are Based's research assistant. Follow the instructions exactly. Answer in the language of the research question.";
/** So viel Text je Quelle geht in einen Zwischenstand. */
const SOURCE_CHARS = 7_000;

const PLAN_PROMPT = (q: string, today: string) => `Today is ${today}. Before searching, analyze this research question and make a plan.

Question: ${q}

Return ONLY a JSON object:
{"sub_questions": ["3 to 5 specific sub-questions to investigate"], "success_criteria": "one sentence: what a complete answer contains"}`;

const QUERIES_PROMPT = (q: string, plan: string, notes: string, round: number, n: number, today: string) => `Today is ${today}. You plan web searches for a research task.

Question: ${q}

Research plan:
${plan}

What we know so far:
${notes || "(nothing yet)"}

Round ${round}. Write ${n} focused web search queries${round > 1 ? " that close the gaps in what we know so far; do not repeat earlier angles" : " that cover the sub-questions"}. Prefer queries that find primary and official sources.
Return ONLY a JSON array of strings, e.g. ["query one", "query two"].`;

const NOTES_PROMPT = (q: string, notes: string, findings: string) => `You keep evolving research notes.

Question: ${q}

Current notes:
${notes || "(none yet)"}

New sources from this round (each starts with its number in brackets):
${findings}

Integrate the new findings into the notes. Keep facts, numbers, dates and quotes; mark every claim with the number of its source in brackets, like [3]. Resolve contradictions or state them. Say plainly where evidence is weak or missing. Write only the updated notes, no preamble.`;

const STOP_PROMPT = (q: string, notes: string, round: number, max: number) => `Decide whether these research notes answer the question well enough.

Question: ${q}

Notes:
${notes}

Rounds done: ${round} of ${max}. Consider: are the key aspects covered, is there evidence from several sources, are primary sources there where they should exist?
Reply with ONLY "YES" or "NO", a dash and a one-sentence reason.`;

const REPORT_PROMPT = (q: string, notes: string, sources: string, today: string) => `Today is ${today}. Write a thorough research report that answers this question:

${q}

Research notes (claims marked with source numbers):
${notes}

Sources:
${sources}

Requirements:
- Start with a short summary (2–4 sentences) that answers the question directly.
- Then sections with ## headings; explain why things matter, compare, give context; include concrete numbers and dates.
- Do not set yourself a word, page or item target. Keep each point tight, but never shorten the report by leaving points out: the reader uses it as the full record and will not re-read the sources, so anything omitted is lost to them.
- Cite sources with their number in brackets right after the claim, like [2]. Use only the numbers listed above.
- Note where sources disagree, and say plainly where evidence is weak or missing instead of guessing.
- End with a short ## Conclusion.
- Do not add a source list; Based appends it.
- Write in the language of the question, in Markdown, no preamble.`;

/** Erstes JSON-Objekt bzw. -Array in einer Modellantwort (auch in ```json-Blöcken). */
export function firstJSON(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, "");
  for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
    const a = t.indexOf(open), b = t.lastIndexOf(close);
    if (a >= 0 && b > a) {
      try { return JSON.parse(t.slice(a, b + 1)); } catch { /* nächste Form */ }
    }
  }
  return undefined;
}

/** Suchanfragen aus der Modellantwort; ohne brauchbares JSON: Zeilen. */
export function queriesFrom(text: string, n: number): string[] {
  const j = firstJSON(text);
  const list = Array.isArray(j) ? j : j && typeof j === "object" && Array.isArray((j as { queries?: unknown }).queries) ? (j as { queries: unknown[] }).queries : text.split("\n");
  const out: string[] = [];
  for (const x of list) {
    const q = String(typeof x === "string" ? x : "").replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^["']|["'],?$/g, "").trim();
    if (q && q.length <= 200 && !out.includes(q)) out.push(q);
    if (out.length >= n) break;
  }
  return out;
}

/** Plan als lesbare Liste (für Karte und Prompts). */
export function planText(raw: string, question: string): string {
  const j = firstJSON(raw) as { sub_questions?: unknown; success_criteria?: unknown } | undefined;
  const subs = Array.isArray(j?.sub_questions) ? j!.sub_questions.filter((s): s is string => typeof s === "string" && s.trim() !== "") : [];
  if (!subs.length) return raw.trim() || `- ${question}`;
  const lines = subs.map((s) => `- ${s.trim()}`);
  if (typeof j?.success_criteria === "string" && j.success_criteria.trim()) lines.push("", `Complete when: ${j.success_criteria.trim()}`);
  return lines.join("\n");
}

/** Adressen gleich behandeln, die nur in Anker, Tracking-Parametern oder Schrägstrich am Ende abweichen. */
export function sameSource(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$|ref_)/i.test(k)) u.searchParams.delete(k);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + (u.search || "")).toLowerCase();
  } catch {
    return url;
  }
}

/** `[n]` und `[n, m]` im Bericht werden Links zur Quelle; dazu die Liste „Sources“. */
export function linkCitations(report: string, sources: readonly Pick<ResearchSource, "n" | "url" | "title">[]): string {
  const byN = new Map(sources.map((s) => [s.n, s]));
  const body = report.replace(/\[(\d+(?:\s*[,;]\s*\d+)*)\](?!\()/g, (m, list: string) => {
    const ns = list.split(/[,;]/).map((x) => Number(x.trim()));
    if (!ns.every((n) => byN.has(n))) return m;
    return ns.map((n) => `[[${n}]](${byN.get(n)!.url})`).join("");
  });
  const cited = sources.filter((s) => body.includes(`[[${s.n}]](`));
  const list = (cited.length ? cited : sources).map((s) => `${s.n}. [${(s.title || s.url).replace(/[[\]]/g, "")}](${s.url})`);
  return list.length ? `${body.trim()}\n\n## Sources\n\n${list.join("\n")}` : body.trim();
}

const isAbort = (signal: AbortSignal) => signal.aborted;

/**
 * Eine Recherche als Ereignisstrom. Endet mit `text` (Bericht) und `result`; bei Abbruch oder Fehler mit `failed`.
 * Eine fehlgeschlagene Suche oder Seite bricht nichts ab (sie steht als Fehler auf ihrer Karte).
 */
export async function* runResearch(o: ResearchOptions): AsyncGenerator<ChatEvent> {
  const { question, web, signal } = o;
  const rounds = Math.max(1, Math.min(4, o.rounds ?? 2));
  const perRound = Math.max(1, Math.min(6, o.queries ?? 3));
  const reads = Math.max(1, Math.min(8, o.reads ?? 5));
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  let seq = 0;
  const id = () => `research-${++seq}`;
  const sources: ResearchSource[] = [];
  const seen = new Set<string>();
  const searched = new Set<string>();
  const ask = (prompt: string) => o.write(SYSTEM, prompt, signal);

  yield { type: "started", model: "research" };
  try {
    // 1. Plan
    const planID = id();
    yield { type: "toolUse", id: planID, name: RESEARCH_PLAN_TOOL, input: { question } };
    const plan = planText(await ask(PLAN_PROMPT(question, today)), question);
    yield { type: "toolResult", id: planID, output: plan, isError: false };

    let notes = "";
    for (let round = 1; round <= rounds; round++) {
      if (isAbort(signal)) break;
      // 2. Suchanfragen
      const queries = queriesFrom(await ask(QUERIES_PROMPT(question, plan, notes, round, perRound, today)), perRound).filter((q) => !searched.has(q.toLowerCase()));
      if (!queries.length && round === 1) queries.push(question.slice(0, 200));
      const hits: WebHit[] = [];
      for (const q of queries) {
        if (isAbort(signal)) break;
        searched.add(q.toLowerCase());
        const sid = id();
        yield { type: "toolUse", id: sid, name: WEB_SEARCH_TOOL, input: { query: q } };
        try {
          const found = await web.search(q, 6, signal);
          hits.push(...found);
          yield { type: "toolResult", id: sid, output: formatHits(q, found), isError: false };
        } catch (e) {
          yield { type: "toolResult", id: sid, output: `Web search failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
        }
      }
      // 3. Neue Quellen lesen (die ersten Treffer je Anfrage zuerst, dann der Rest)
      const fresh: WebHit[] = [];
      for (const h of hits) {
        const key = sameSource(h.url);
        if (seen.has(key)) continue;
        seen.add(key);
        fresh.push(h);
      }
      const roundSources: ResearchSource[] = [];
      for (const h of fresh.slice(0, reads)) {
        if (isAbort(signal)) break;
        const fid = id();
        yield { type: "toolUse", id: fid, name: WEB_FETCH_TOOL, input: { url: h.url } };
        try {
          const page = await web.fetch(h.url, signal);
          const text = page.text.trim() || h.snippet;
          const src: ResearchSource = { n: sources.length + 1, url: page.url || h.url, title: page.title || h.title, text };
          sources.push(src);
          roundSources.push(src);
          yield { type: "toolResult", id: fid, output: `[${src.n}] ${src.title}\n${src.url}\n\n${text.slice(0, 600)}${text.length > 600 ? "…" : ""}`, isError: false };
        } catch (e) {
          yield { type: "toolResult", id: fid, output: `Couldn't read this page: ${e instanceof Error ? e.message : String(e)}`, isError: true };
          if (h.snippet) {
            const src: ResearchSource = { n: sources.length + 1, url: h.url, title: h.title, text: h.snippet };
            sources.push(src);
            roundSources.push(src);
          }
        }
      }
      if (isAbort(signal)) break;
      // 4. Zwischenstand
      if (roundSources.length) {
        const nid = id();
        yield { type: "toolUse", id: nid, name: RESEARCH_NOTES_TOOL, input: { round, sources: roundSources.length } };
        const findings = roundSources.map((s) => `[${s.n}] ${s.title}\n${s.url}\n${s.text.slice(0, SOURCE_CHARS)}`).join("\n\n---\n\n");
        notes = (await ask(NOTES_PROMPT(question, notes, findings))).trim() || notes;
        yield { type: "toolResult", id: nid, output: notes, isError: false };
      }
      // 5. Reicht das?
      if (round < rounds && sources.length) {
        const verdict = await ask(STOP_PROMPT(question, notes, round, rounds));
        if (/^\W*(YES|JA)\b/i.test(verdict.trim())) break;
      }
    }
    if (isAbort(signal)) {
      yield { type: "failed", message: "Stopped", stopped: true };
      return;
    }
    if (!sources.length) {
      const text = "I couldn't find or read any web sources for this question, so there is no report. Check that your Based server can reach the internet, or try a more specific question.";
      yield { type: "text", text };
      yield { type: "result", text, isError: true };
      return;
    }
    // 6. Bericht
    const list = sources.map((s) => `[${s.n}] ${s.title} – ${s.url}`).join("\n");
    const report = linkCitations((await ask(REPORT_PROMPT(question, notes, list, today))).trim(), sources);
    yield { type: "text", text: report };
    yield { type: "result", text: report, isError: false };
  } catch (e) {
    yield isAbort(signal) ? { type: "failed", message: "Stopped", stopped: true } : { type: "failed", message: e instanceof Error ? e.message : String(e) };
  }
}
