// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Agent Brain (BSD-541): Abruf mit Relationen, Profil, Skills, Tatsachen merken. Alles liegt in gewöhnlichen Seiten.
import { isPageLike, isTrashed, plainText, putMarkdownBlocks, sortKeys } from "@based/core";
import { DEVLOG_TITLE, LOG_KINDS, PAGE_LINK } from "../agentbrain/store.js";
import { competingMemories } from "../memory/decisions.js";
import { MEMORY_KINDS, looksSensitive } from "../memory/suggestions.js";
import { Recall } from "../recall/recall.js";
import { needStr, obj, offsetSchema, optNum, optStr, pageID, str, ToolError, type Args, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";
import { agentsWorkFreely } from "./requests.js";

/** `saved_by` aus den Argumenten (setzt `attributeMemories` in Agenten-Läufen). */
function savedBy(v: Args[string] | undefined): { id: string; name: string } | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  return typeof o.id === "string" && o.id && typeof o.name === "string" ? { id: o.id, name: o.name } : undefined;
}

/** Verbundene App in `saved_by` (setzt der MCP-Server aus der Anmeldung, nie der Client). */
function savedByApp(v: Args[string] | undefined): string | undefined {
  const app = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>).app : undefined;
  return typeof app === "string" && app.trim() ? app.trim() : undefined;
}

/** So viele Merksätze nimmt ein `remember`-Aufruf mit `facts` höchstens. */
export const MEMORY_BATCH_MAX = 20;

export function brainTools(ctx: ToolCtx): ToolDef[] {
  const titleOf = (id: string): string => `“${plainText(ctx.store.blocks.get(id)?.text ?? []).trim() || "Untitled"}”`;
  const { store } = ctx;
  return [
    {
      group: "brain", write: false,
      spec: {
        name: "recall",
        description:
          "Start here for memories, pages and rows with passages, block ids, neighbours and links between hits. Use a question or keywords. Pass a page id in `about` to focus on that page, with an empty query for its surroundings.",
        inputSchema: obj({ query: str("What you need to know; may be empty together with `about`"), about: str("Page id to search around"), limit: { type: "integer", minimum: 1, maximum: 30, description: "Max pages (default 8)" } }, []),
      },
      run: async (a) => {
        const query = optStr(a, "query") ?? "";
        const about = optStr(a, "about");
        if (about !== undefined) ctx.page(about, true);
        if (!query.trim() && about === undefined) throw new ToolError("Give a query, or `about` with a page id.");
        return Recall.format(await ctx.recall().run(query, { about, limit: typeof a.limit === "number" ? a.limit : undefined }));
      },
    },
    {
      group: "brain", write: false,
      spec: {
        name: "related",
        description: "A page's neighbours with ids, grouped by kind of link: database relations (with the column name, both directions), mentions and backlinks, parent, sub-pages.",
        inputSchema: obj({ id: pageID, limit: { type: "integer", minimum: 1, maximum: 100, description: "Max per kind (default 20)" }, depth: { type: "integer", minimum: 1, maximum: 3 } }, ["id"]),
      },
      run: (a) => {
        const id = needStr(a, "id");
        ctx.page(id, true);
        const groups = new Map<string, string[]>();
        for (const nb of ctx.graph().neighbors(id, typeof a.limit === "number" ? a.limit : 20)) {
          const key = nb.kind === "relation" ? (nb.out ? `Relation “${nb.label ?? "related"}”` : `Related from (“${nb.label ?? "related"}”)`) : nb.kind === "mention" ? (nb.out ? "Mentions" : "Mentioned by") : nb.kind === "parent" ? "In" : "Sub-pages";
          const list = groups.get(key) ?? [];
          list.push(ctx.line(nb.id));
          groups.set(key, list);
        }
        if (groups.size === 0) return "No connections.";
        const out = [...groups].map(([k, lines]) => `${k}:\n${lines.join("\n")}`);
        // Weiter weg (Graph-Ansicht um die Seite): Breitensuche, je Schritt höchstens 30 neue Seiten mit „via“
        const depth = typeof a.depth === "number" ? Math.min(3, Math.max(1, Math.floor(a.depth))) : 1;
        const seen = new Set([id]);
        let frontier = [id];
        for (let step = 1; step <= depth; step++) {
          const next: string[] = [];
          const lines: string[] = [];
          for (const from of frontier) {
            for (const nb of ctx.graph().neighbors(from, 50)) {
              if (seen.has(nb.id)) continue;
              seen.add(nb.id);
              next.push(nb.id);
              if (step > 1 && lines.length < 30) lines.push(`${ctx.line(nb.id)} — via ${titleOf(from)}`);
            }
          }
          if (step > 1) out.push(lines.length ? `${step} steps away:\n${lines.join("\n")}${next.length > lines.length ? `\n… ${next.length - lines.length} more` : ""}` : `${step} steps away: none`);
          frontier = next;
        }
        return out.join("\n\n");
      },
    },
    {
      group: "brain", write: false,
      spec: {
        name: "about_me",
        description: "Profile and preferences, or view=memories for paged active memories with ids to correct via remember(replaces).",
        inputSchema: obj({
          view: { type: "string", enum: ["profile", "memories"] },
          type: { type: "string", enum: [...MEMORY_KINDS] }, about: str("Filter by linked page id."),
          agent_id: { type: "string", minLength: 1, description: "Only memories saved by this agent ID." },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20" }, offset: offsetSchema,
        }),
      },
      run: (a) => {
        const brain = ctx.brain();
        if (a.view === "memories") {
          const about = optStr(a, "about");
          if (about !== undefined) ctx.page(about);
          const offset = optNum(a, "offset", 0), limit = optNum(a, "limit", 20);
          const readable = brain.activeMemories(), rivals = competingMemories(readable);
          const active = readable.filter((m) => (!a.agent_id || a.agent_id === m.by) && (!a.type || a.type === m.kind) && (!about || m.about?.includes(about)));
          const memories = active.slice(offset, offset + limit).map((m) => ({
            id: m.id, fact: m.title, type: m.kind, ...(m.by ? { agent_id: m.by } : {}), about: m.about ?? [], has_detail: !!m.body.trim(),
            // Same heading, different fact: the client has to ask which case applies.
            ...(rivals.has(m.id) ? { check_scope_with: rivals.get(m.id)!.map((r) => r.id) } : {}),
          }));
          return JSON.stringify({ memories, total: active.length, nextOffset: offset + limit < active.length ? offset + limit : null });
        }
        if (["agent_id", "type", "about", "limit", "offset"].some((key) => a[key] !== undefined)) throw new ToolError("Use view=memories for filters and pagination.");
        // Die Vorlage („## Role“ …) ohne eigenen Text ist kein Profil.
        const raw = brain.about().trim();
        const about = raw.split("\n").some((l) => l.trim() && !/^#{1,6}\s/.test(l.trim())) ? raw : "";
        const readable = brain.activeMemories(), rivals = competingMemories(readable);
        const prefs = readable.filter((m) => m.kind === "Decision" || m.kind === "Profile" || m.kind === "Preference").sort((a, b) => Number(b.own === true) - Number(a.own === true)).slice(0, 25);
        const out = [about ? `# About me\n${about}` : "", prefs.length ? `# Profile and preferences\n${prefs.map((m) => `- ${m.title} (${m.kind}; id: ${m.id})${rivals.has(m.id) ? " Check the scope, saved with different facts." : ""}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
        return out || "Nothing saved about the user yet.";
      },
    },
    {
      group: "brain", write: false,
      spec: { name: "list_skills", description: "The user's skills (reusable instructions) that are switched on, with their descriptions. Load one with `load_skill` before following it.", inputSchema: obj({}) },
      run: () => {
        const skills = ctx.brain().skills(true);
        return skills.length ? skills.map((sk) => `- ${sk.name}${sk.description ? ` — ${sk.description}` : ""}`).join("\n") : "No skills yet.";
      },
    },
    {
      group: "brain", write: false,
      spec: { name: "load_skill", description: "The full instructions of one skill, by name.", inputSchema: obj({ name: { type: "string", minLength: 1 } }, ["name"]) },
      run: (a) => {
        const name = needStr(a, "name");
        const sk = ctx.brain().skillByName(name);
        if (!sk || !sk.enabled) throw new ToolError(`No skill named “${name}”. Skills: ${ctx.brain().skills(true).map((x) => x.name).join(", ") || "(none)"}`);
        return `# Skill: ${sk.name}\n${sk.description}\n\n${sk.body}`;
      },
    },
    {
      // Im Lauf eines Agenten fängt der Host den Aufruf ab (`WorkspaceTools.callForRun`, apps/server/src/mcp.ts).
      group: "brain", write: false,
      spec: {
        name: "use_decision",
        description:
          "Only inside an agent run: rely on something the user already decided, so a reversible change it covers runs without asking again. " +
          "Pass the decision's id from “What the user decided” and the tool you are about to call, then call that tool. It never covers sending, publishing, deleting, money or access.",
        inputSchema: obj({ decision: { type: "string", minLength: 1 }, tool: { type: "string", minLength: 1, maxLength: 80, description: "Tool you call next, e.g. create_page" } }, ["decision", "tool"]),
      },
      run: () => { throw new ToolError("This works only inside an agent run. Make the change; if it needs permission, the user is asked."); },
    },
    {
      group: "brain", write: true,
      spec: {
        name: "remember",
        description:
          "Save one durable fact about the user, their projects or people as a memory (one self-contained sentence). Call `recall` first. " +
          "Duplicates are skipped. If a fact changed, pass the old memory's id as `replaces`. Private facts (health, money) wait for the user's review.",
        inputSchema: obj({
          fact: { type: "string", minLength: 1, maxLength: 2000 },
          type: { type: "string", enum: [...MEMORY_KINDS], description: "Decision (the user settled it), Profile, Preference, Work, People or Notes (default Notes)" },
          about: { type: "array", maxItems: 10, items: { type: "string" }, description: "Ids of the pages this fact concerns (person, project, topic)" },
          source: str("Id of the page the fact comes from"),
          replaces: str("Active memory id to supersede. Keeps type and page links unless supplied."),
          detail: { type: "string", maxLength: 4000, description: "More context as Markdown" },
          facts: { type: "array", minItems: 1, maxItems: MEMORY_BATCH_MAX, items: { type: "object" }, description: "Several at once: objects with the same fields" },
          saved_by: { type: "object" }, // setzt attributeMemories in Agenten-Läufen
        }, []),
      },
      run: (a) => {
        const one = (a: Args): string => {
        const fact = needStr(a, "fact");
        const detail = optStr(a, "detail");
        const replaces = optStr(a, "replaces");
        const previous = replaces === undefined ? undefined : ctx.brain().activeMemories().find((m) => m.id === replaces);
        if (replaces !== undefined && !previous) {
          throw new ToolError("Only an active memory can be replaced. Refresh about_me with view=memories.");
        }
        const kind = (optStr(a, "type") as (typeof MEMORY_KINDS)[number] | undefined) ?? previous?.kind;
        const about = Array.isArray(a.about) ? a.about as string[] : previous?.about?.filter((id) =>
          isPageLike(store.blocks.get(id)) && !isTrashed(store, id));
        const r = ctx.brain().remember({
          fact, kind, about, source: optStr(a, "source"), replaces, detail,
          review: looksSensitive(`${fact} ${detail ?? ""}`), by: savedBy(a.saved_by), app: savedByApp(a.saved_by),
        });
        if (r.outcome === "duplicate") return `Already remembered: “${r.title}” (id: ${r.id}). Nothing added.`;
        if (r.outcome === "linked") return `Already remembered: “${r.title}” (id: ${r.id}). Added the new links.`;
        return `Remembered (id: ${r.id})${r.status === "To review" ? " as “To review”: it looks private, so it only counts once the user sets it to Active in Based" : ""}${replaces ? `; the old memory is now Superseded` : ""}.`;
        };
        if (a.facts === undefined) return one(a);
        // Gesammelte Merksätze eines Laufs (eine Freigabe für alle): jeder für sich, einer mit Fehler hält die anderen nicht auf.
        if (!Array.isArray(a.facts) || a.facts.length === 0 || a.facts.length > MEMORY_BATCH_MAX) throw new ToolError(`facts needs 1 to ${MEMORY_BATCH_MAX} entries.`);
        return a.facts.map((f, i) => {
          if (f === null || typeof f !== "object" || Array.isArray(f)) return `${i + 1}. Skipped: not an object with a fact.`;
          try {
            const own = (f as Args).detail;
            const detail = [typeof own === "string" ? own : "", typeof a.detail === "string" ? a.detail : ""].filter(Boolean).join("\n\n");
            return `${i + 1}. ${one({ ...(f as Args), saved_by: a.saved_by, ...(detail ? { detail } : {}) } as Args)}`;
          } catch (e) {
            if (e instanceof ToolError) return `${i + 1}. Not saved: ${e.message}`;
            throw e;
          }
        }).join("\n");
      },
    },
    {
      group: "brain", write: true,
      spec: {
        name: "add_log",
        description:
          "Write one entry into the user's “Dev Log” (a database in the Agent Brain): what was done, decided or found in this session, so it can be found again with `recall`. " +
          "One entry per piece of work, not per step. Durable facts about the user still go to `remember`.",
        inputSchema: obj({
          title: { type: "string", minLength: 1, maxLength: 200, description: "One line that says what happened" },
          text: { type: "string", maxLength: 20000, description: "The entry as Markdown: what changed, why, what is open, links and commit ids" },
          project: { type: "string", maxLength: 80, description: "Project or repository name (a new one is added to the list)" },
          kind: { type: "string", enum: [...LOG_KINDS], description: "Session (default), Decision, Bug, Release or Note" },
          date: str("Day of the work as YYYY-MM-DD (default: today)"),
          about: { type: "array", maxItems: 10, items: { type: "string" }, description: "Ids of pages this entry concerns" },
        }, ["title"]),
      },
      run: (a) => {
        const title = needStr(a, "title").replace(/\s+/g, " ").trim();
        if (!title) throw new ToolError("Give the entry a title.");
        const date = optStr(a, "date")?.trim();
        if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ToolError("`date` must look like 2026-12-02.");
        const about = Array.isArray(a.about) ? [...new Set(a.about as string[])] : [];
        for (const id of about) ctx.page(id);
        const project = optStr(a, "project")?.replace(/\s+/g, " ").trim();
        const db = ctx.brain().devLog(true)!;
        // Der Tag steht im Record (docs/data-format.md): ohne Angabe der Kalendertag des schreibenden Geräts.
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        const id = ctx.databases.addRow(db, { Date: date ?? today, Kind: optStr(a, "kind") ?? "Session", ...(project ? { Project: project } : {}) }, title);
        const body = [optStr(a, "text")?.trim() ?? "", about.length ? `About: ${about.map((p) => `[${(ctx.title(p) || "Untitled").replace(/[[\]]/g, "")}](${PAGE_LINK}${p})`).join(", ")}` : ""].filter(Boolean).join("\n\n");
        const blocks = body ? ctx.markdown(body) : [];
        if (blocks.length > 0) store.transact("Agent: log", (tx) => putMarkdownBlocks(store, tx, blocks, "b:" + id, sortKeys(store, "b:" + id, { kind: "end" }, blocks.length)));
        return `Logged “${title}” (id: ${id}) in “${DEVLOG_TITLE}”.`;
      },
    },
    {
      group: "brain", write: false,
      spec: {
        name: "read_skill_file",
        description: "Files of a skill besides its instructions (scripts, references, templates). Without `file`: the list; with `file`: its text.",
        inputSchema: obj({ name: { type: "string", minLength: 1 }, file: { type: "string" } }, ["name"]),
      },
      run: (a) => {
        const sk = ctx.brain().skillByName(needStr(a, "name"));
        if (!sk) throw new ToolError(`No skill named “${needStr(a, "name")}”. Skills: ${ctx.brain().skills().map((x) => x.name).join(", ") || "(none)"}`);
        const files = ctx.brain().exportSkill(sk.id)?.files ?? {};
        const names = Object.keys(files).filter((n) => n !== "SKILL.md");
        const file = optStr(a, "file");
        if (file === undefined) return names.length ? names.map((n) => `- ${n} (${files[n]!.length} bytes)`).join("\n") : "This skill has no extra files.";
        const data = files[file];
        if (!data || file === "SKILL.md") throw new ToolError(`No file “${file}” in this skill. Files: ${names.join(", ") || "(none)"}`);
        if (data.includes(0)) throw new ToolError(`“${file}” is not a text file.`);
        return new TextDecoder().decode(data);
      },
    },
    {
      group: "brain", write: true,
      // Skills sind Anweisungen, denen Agenten später folgen: ohne „Work freely“ entscheidet der Mensch (Entscheidung 3).
      ask: (a) => {
        const name = needStr(a, "name").trim();
        const known = ctx.brain().skillByName(name);
        if (optStr(a, "body") === undefined && !known) throw new ToolError(`No skill named “${name}”; give a body to create it.`);
        if (agentsWorkFreely(store)) return undefined;
        return optStr(a, "body") === undefined ? `${a.enabled === false ? "Switch off" : "Switch on"} the skill “${name}”` : `${known ? "Change" : "Add"} the skill “${name}”`;
      },
      spec: {
        name: "save_skill",
        description: "Add or change a skill (reusable instructions agents can load), or switch one on or off. Unless the user lets agents work freely, this asks them in Based's inbox first.",
        inputSchema: obj({ name: { type: "string", minLength: 1, maxLength: 80 }, description: str("One sentence: when to use it"), body: str("The instructions (Markdown)"), enabled: { type: "boolean" } }, ["name"]),
      },
      run: (a) => {
        const name = needStr(a, "name").trim();
        const brain = ctx.brain();
        const body = optStr(a, "body");
        if (body === undefined) {
          const sk = brain.skillByName(name);
          if (!sk) throw new ToolError(`No skill named “${name}”.`);
          if (typeof a.enabled !== "boolean") return "Nothing to change.";
          brain.setSkillEnabled(sk.id, a.enabled);
          return `Skill “${sk.name}” is ${a.enabled ? "on" : "off"}.`;
        }
        const old = brain.skillByName(name);
        const r = brain.saveSkill({ name, description: optStr(a, "description") ?? old?.description ?? "", body, ...(old?.extraFrontmatter ? { extraFrontmatter: old.extraFrontmatter } : {}), ...(typeof a.enabled === "boolean" ? { enabled: a.enabled } : {}) });
        return `${r.created ? "Added" : "Updated"} the skill “${name}” (id: ${r.id}).`;
      },
    },
  ];
}
