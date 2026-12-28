// Agent Brain im Chat: hängt sich über `ChatController.hooks` ein (keine Änderung am Turn-Ablauf selbst).
// - BSD-198: während des Tippens wählt der lokale Router 0–2 Skills (Chips über dem Eingabefeld, entfernen/tauschen
//   = Korrektur, die als Beispiel gespeichert wird); beim Senden gehen die gewählten Skills ganz, die übrigen
//   Kandidaten mit Beschreibung ins System-Prompt (`load_skill` holt den Rest).
// - BSD-199: ist Redact an (oder für diese Nachricht gewählt), sitzt der Redactor vor jedem externen Modellaufruf;
//   die Zuordnung bleibt je Chat im Speicher. Lokale Modelle: aus. CLI-Engines: nur Hinweis.
// - Gedächtnis (28.12.2026): Was der Nutzer entschieden hat, geht mit jeder Nachricht ins System-Prompt. Nach dem Turn
//   merkt sich Based seine eigenen, eindeutigen Entscheidungen von selbst (mit Undo); Unklares wird eine Karte.
// - BSD-163: weitere Memory-Vorschläge nach dem Turn (opt-in), gespeichert erst nach „Save“; Zitate werden aufgelöst.
import {
  BRAIN_TOOL_SPECS, CITATION_INSTRUCTION, citationMarkers, CLI_REDACT_WARNING, PLAN_REDACT_WARNING, detectSensitive, exchangeText, MEMORY_EXTRACTOR_SYSTEM, memoryExtractorPrompt,
  MIN_MEMORY_USER_CHARS, parseMemorySuggestions, privacyGate, RedactingEngine, RedactingProvider, redactionPlan, Redactor, settled, skillsPrompt, worthReading,
  type ChatEvent, type Detection, type MemorySuggestion, type PendingMemory, type SkillMatch, type SkillRouting, type StoredChatEvent, type ToolHost,
} from "@based/brain";
import type { ChatController, TurnContext, TurnPrep, TurnReach } from "../chat/controller.js";
import type { ResolvedCitation } from "../worker/brain.js";
import type { BrainClient } from "./client.js";
import { NAMES_UNAVAILABLE } from "./mask.js";
import { brainSettings, type BrainSettingsStore } from "./settings.js";

export interface SkillChip {
  id: string;
  name: string;
  description: string;
}

export interface BrainChatState {
  /** Text, für den die Chips gelten. */
  draft: string;
  routing: SkillRouting | undefined;
  /** Für diesen Text wurde gesucht. Steht inzwischen ein anderer da, gelten die Treffer nicht mehr (Astra, E4-005). */
  routedFor?: string | undefined;
  /** Gewählte Skills (Chips). */
  chips: SkillChip[];
  /** Der Nutzer hat die Chips verändert (Korrektur). */
  edited: boolean;
  /** Sensible Stellen im Entwurf (lokal geprüft, beim Einfügen). */
  sensitive: Detection[];
  /** Nur für die nächste Nachricht schwärzen (Angebot beim Einfügen). */
  redactOnce: boolean;
  /** Aufgelöste Zitate: "block:<id>" → Quelle oder null (gibt es nicht). */
  citations: ReadonlyMap<string, ResolvedCitation | null>;
  /** BSD-184: Nachricht mit sensiblen Stellen wartet auf die Wahl (Trotzdem senden / Schwärzen / Lokales Modell). */
  privacyCheck?: { text: string; hits: Detection[] } | undefined;
}

/** Ereignisse, die das Brain ins Transkript schreibt (unbekannte Typen: bleiben erhalten, werden nicht gezeichnet). */
export interface SkillsEvent { type: "skills"; skills: SkillChip[]; corrected?: boolean; [k: string]: unknown }
export interface RedactionEvent { type: "redaction"; count: number; kinds: Record<string, number>; [k: string]: unknown }

/** Was beim Senden zu einer Nachricht gewählt war. Reist mit ihr durch die Warteschlange. */
export interface SendChoice {
  routing: SkillRouting | undefined;
  chips: SkillChip[];
  edited: boolean;
  redactOnce: boolean;
  /** Angaben, die der Mensch mit „Send anyway“ im Klartext freigegeben hat. */
  raw: string[];
}

/** Sonst merkt sich das Modell mit `remember` dasselbe noch einmal. */
const KEEPS_DECISIONS = "After your answer Based saves decisions and preferences the user states here, on its own. Only call remember if the user asks you to remember something.";

const withChat = (body: string, id: string | undefined) => (id ? body + "\n\nChat: [Open chat](based://chat/" + encodeURIComponent(id) + ")" : body);
const CITE_RETRY_MS = 10_000;
const chip = (m: Pick<SkillMatch, "id" | "name" | "description">): SkillChip => ({ id: m.id, name: m.name, description: m.description });
const userText = (turn: readonly StoredChatEvent[]) => (turn.find((e) => e.type === "userMessage") as Extract<ChatEvent, { type: "userMessage" }> | undefined)?.text ?? "";

export class BrainChat {
  private state: BrainChatState = { draft: "", routing: undefined, chips: [], edited: false, sensitive: [], redactOnce: false, citations: new Map() };
  private listeners = new Set<() => void>();
  private redactors = new Map<string, Redactor>();
  /** Chats, in denen der Hinweis zu Abo-Agenten schon steht (einmal je Chat genügt). */
  private warned = new Set<string>();
  /** Zuletzt geladene Namen; `undefined`, solange es noch nie geklappt hat. */
  private names: string[] | undefined;
  private routeSeq = 0;
  private routeTimer: ReturnType<typeof setTimeout> | undefined;
  private resolving = new Set<string>();
  /** Für Tests/E2E: Antwort des Memory-Extraktors statt eines Modellaufrufs. */
  extractor: ((system: string, prompt: string) => Promise<string>) | undefined;
  /** Was der letzte Redact-Schritt der Engine gezeigt hat (E2E prüft, dass nur Platzhalter rausgehen). */
  lastRedacted: string | undefined;

  constructor(readonly client: BrainClient, readonly controller: ChatController, readonly settings: BrainSettingsStore = brainSettings(), private readonly debounceMs = 200) {}

  getState = (): BrainChatState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<BrainChatState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  install() {
    this.controller.hooks = {
      prepare: (text, ctx) => this.prepare(text, ctx),
      after: (turn, ctx) => this.after(turn, ctx),
      tools: () => this.tools(),
      mask: (o) => this.mask(o),
    };
    void this.refreshNames();
  }

  async refreshNames() {
    try {
      this.names = await this.client.personNames();
    } catch { /* Die zuletzt geladenen gelten weiter; fehlen sie ganz, verweigert `rules` das Schwärzen. */ }
  }

  private find(text: string): Detection[] {
    const s = this.settings.getState().redact;
    return detectSensitive(text, { names: [...(this.names ?? []), ...s.names], kinds: new Set(s.kinds) });
  }

  /** Was zu schwärzen ist, mit frischen Namen. Ohne sie ginge womöglich einer im Klartext raus: dann lieber gar nicht senden. */
  private async rules(raw: readonly string[] = []) {
    await this.refreshNames();
    const s = this.settings.getState().redact;
    if (!this.names && s.kinds.includes("PERSON")) throw new Error(NAMES_UNAVAILABLE);
    return { names: [...(this.names ?? []), ...s.names], kinds: new Set(s.kinds), except: new Set(raw) };
  }

  // MARK: Entwurf → Chips

  setDraft(text: string) {
    const s = this.settings.getState();
    // Anderer Text, andere Frage: Der Hinweis galt dem vorigen. Das iPhone meldet den Text erst nach dem Senden, da ist es derselbe.
    const asked = this.state.privacyCheck;
    if (asked && text !== asked.text) this.dismissPrivacyCheck();
    const sensitive = text.trim() ? this.find(text) : [];
    if (text.trim() === "") {
      if (this.routeTimer) clearTimeout(this.routeTimer);
      this.routeSeq += 1;
      this.set({ draft: "", routing: undefined, chips: [], edited: false, sensitive: [], redactOnce: false });
      return;
    }
    this.set({ draft: text, sensitive });
    if (!s.skills.auto) return;
    if (this.routeTimer) clearTimeout(this.routeTimer);
    this.routeTimer = setTimeout(() => void this.route(text), this.debounceMs);
  }

  private async route(text: string): Promise<SkillRouting | undefined> {
    const seq = ++this.routeSeq;
    try {
      const routing = await this.client.route(text, this.settings.corrections());
      if (seq !== this.routeSeq) return routing;
      this.set({ routing, routedFor: text, ...(this.state.edited ? {} : { chips: routing.selected.map(chip) }) });
      return routing;
    } catch {
      return undefined;
    }
  }

  removeChip(id: string) {
    this.set({ chips: this.state.chips.filter((c) => c.id !== id), edited: true });
  }

  /** Chip tauschen (`from` fehlt = hinzufügen). */
  swapChip(from: string | undefined, to: SkillChip) {
    const chips = this.state.chips.filter((c) => c.id !== from && c.id !== to.id);
    const at = from ? Math.max(0, this.state.chips.findIndex((c) => c.id === from)) : chips.length;
    chips.splice(at, 0, to);
    this.set({ chips: chips.slice(0, 3), edited: true });
  }

  /** Alternativen für einen Chip: die übrigen Kandidaten des Routers. */
  alternatives(): SkillChip[] {
    return (this.state.routing?.candidates ?? []).filter((c) => !this.state.chips.some((x) => x.id === c.id)).map(chip);
  }

  setRedactOnce(on: boolean) {
    this.set({ redactOnce: on });
  }

  /** Die Wahl gilt dem Text, für den gefragt wurde, nicht dem, der inzwischen im Feld steht. */
  private decision: { choice: "raw" | "redact"; text: string } | undefined;
  private raw: string[] = [];

  /**
   * BSD-184: Privacy-Check vor dem Senden (Einstellung „Ask before sending sensitive details“). `false` = nicht
   * senden; der Hinweis zeigt die Treffer und die Wahl. Lokale Modelle und eingeschaltetes Schwärzen fragen nicht.
   */
  gate(text: string, reach: TurnReach): boolean {
    const s = this.settings.getState().redact;
    this.raw = [];
    if (!s.check) return true;
    const hits = this.find(text);
    const decision = this.decision?.text === text ? this.decision.choice : undefined;
    const g = privacyGate({ hits: hits.length, reach, redactAlways: s.enabled || this.state.redactOnce, decision });
    if (g === "send" && decision === "raw" && reach !== "local") this.raw = hits.map((h) => h.value);
    this.decision = undefined;
    if (g === "ask") {
      this.set({ privacyCheck: { text, hits } });
      return false;
    }
    if (g === "redact" && !s.enabled) this.set({ redactOnce: true });
    if (this.state.privacyCheck) this.set({ privacyCheck: undefined });
    return true;
  }

  /** Wahl im Hinweis; die nächste Sendung dieser Nachricht nimmt sie (ChatView löst das Senden aus). */
  decide(choice: "raw" | "redact") {
    const text = this.state.privacyCheck?.text;
    this.decision = text === undefined ? undefined : { choice, text };
    this.set({ privacyCheck: undefined });
  }

  dismissPrivacyCheck() {
    this.decision = undefined;
    this.set({ privacyCheck: undefined });
  }

  /** Beim Senden aufrufen und mitgeben: Chips und Redact-Wahl gehören zu dieser Nachricht (der Turn startet später). */
  captureSend(text: string): SendChoice {
    const st = this.state;
    // Von Hand Gewähltes gilt der Nachricht; automatische Treffer nur dem Text, für den gesucht wurde. Sonst sucht `prepare` neu.
    const same = st.draft.trim() === text.trim() && (st.edited || st.routedFor?.trim() === text.trim());
    const raw = this.raw;
    this.raw = [];
    return { routing: same ? st.routing : undefined, chips: same ? st.chips : [], edited: same && st.edited, redactOnce: st.redactOnce, raw };
  }

  /**
   * Schwärzen? Eingeschaltet, für diese Nachricht gewählt, im Gespräch schon einmal geschehen (der Verlauf geht jedes
   * Mal mit raus), oder es ist „erst fragen“ gewählt und niemand wurde gefragt (beim Senden lief noch ein lokales Modell).
   */
  private hides(text: string, choice: SendChoice | undefined, redacted: boolean | undefined): boolean {
    const s = this.settings.getState().redact;
    return s.enabled || !!redacted || !!choice?.redactOnce || (!!s.check && this.find(text).some((d) => !choice?.raw.includes(d.value)));
  }

  /** „Send anyway“ gilt nicht mehr, wenn das Schwärzen inzwischen ganz eingeschaltet ist. */
  private released(choice: SendChoice | undefined): string[] {
    return this.settings.getState().redact.enabled ? [] : choice?.raw ?? [];
  }

  // MARK: Turn

  async comparisonMask() {
    const s = this.settings.getState().redact;
    return s.check || s.enabled || this.state.redactOnce ? this.newMask() : undefined;
  }

  /**
   * Für Aufrufe neben dem Turn. Eine Recherche folgt der Wahl für ihre Nachricht; beim Zusammenfassen geht der ganze
   * Verlauf noch einmal raus, deshalb schwärzt es auch, wenn der Mensch darin schon einmal geschwärzt hat.
   */
  private async mask(o: { text?: string; redacted?: boolean; choice?: SendChoice }) {
    const s = this.settings.getState().redact;
    const on = o.text !== undefined ? this.hides(o.text, o.choice, o.redacted) : s.enabled || s.check || o.redacted;
    return on ? this.newMask(this.released(o.choice)) : undefined;
  }

  private async newMask(raw: readonly string[] = []) {
    return new Redactor(await this.rules(raw));
  }

  private async redactor(chatID: string, raw: readonly string[]): Promise<Redactor> {
    const rules = await this.rules(raw);
    let r = this.redactors.get(chatID);
    if (!r) this.redactors.set(chatID, (r = new Redactor()));
    r.configure(rules);
    return r;
  }

  private async prepare(text: string, ctx: TurnContext): Promise<TurnPrep> {
    const s = this.settings.getState();
    const st: SendChoice = ctx.choice ?? { routing: undefined, chips: [], edited: false, redactOnce: false, raw: [] };
    const prep: TurnPrep = {};
    const events: StoredChatEvent[] = [];
    let system = "";

    // Skills: die Chips des Entwurfs, sonst jetzt routen.
    // Von Hand gewählte Skills (Chip, /name im Chat) gelten auch ohne automatische Auswahl.
    if (s.skills.auto || (st.edited && st.chips.length > 0)) {
      if (this.routeTimer) clearTimeout(this.routeTimer);
      let routing = st.routing;
      let chips = routing || st.edited ? st.chips : [];
      if (!routing && !st.edited) {
        routing = await this.client.route(text, this.settings.corrections()).catch(() => undefined);
        chips = routing?.selected.map(chip) ?? [];
      }
      if (st.edited && routing) {
        const auto = routing.selected.map((x) => x.id);
        const now = chips.map((c) => c.id);
        this.settings.addCorrection({ query: text, added: now.filter((id) => !auto.includes(id)), removed: auto.filter((id) => !now.includes(id)), at: Date.now() });
      }
      const full = chips.length > 0 ? await this.client.skillsByID(chips.map((c) => c.id)).catch(() => []) : [];
      const ordered = chips.map((c) => full.find((f) => f.id === c.id)).filter((x) => x !== undefined);
      system = skillsPrompt(ordered, routing?.candidates ?? []);
      // Vermerkt wird, was das Modell wirklich bekommt (Astra, E4-011).
      const given = chips.filter((c) => ordered.some((f) => f.id === c.id)), missing = chips.filter((c) => !given.includes(c));
      if (given.length > 0) events.push({ type: "skills", skills: given, ...(st.edited ? { corrected: true } : {}) } satisfies SkillsEvent);
      if (missing.length > 0) events.push({ type: "notice", text: `${missing.map((c) => `“${c.name}”`).join(" and ")} could not be loaded and ${missing.length === 1 ? "was" : "were"} not used for this answer.` });
    }
    const remembered = await this.client.chatContext(text).catch(() => "");
    const keeps = s.memories.decide !== false ? KEEPS_DECISIONS : "";
    system = [system, remembered, keeps, CITATION_INSTRUCTION].filter(Boolean).join("\n\n");
    prep.system = system;

    // Redact.
    if (ctx.reach !== "local" && s.redact.check) await this.refreshNames();
    const plan = redactionPlan(this.hides(text, st, ctx.redacted), ctx.reach);
    if (plan === "redact") {
      const raw = this.released(st);
      const r = await this.redactor(ctx.chatID, raw);
      const side = await this.newMask(raw);
      r.beginTurn();
      if (ctx.planAgent && !this.warned.has(ctx.chatID)) {
        this.warned.add(ctx.chatID);
        events.push({ type: "notice", text: PLAN_REDACT_WARNING });
      }
      prep.wrapEngine = (e) => new RedactingEngine(e, r);
      prep.wrapProvider = (p) => new RedactingProvider(p, r);
      // Eine Sitzung ohne den Verlauf (Titel) soll auch keine Angaben daraus zurückbekommen.
      prep.wrapSide = (e) => new RedactingEngine(e, side);
      prep.finish = () => {
        const sum = r.turnSummary();
        this.lastRedacted = r.redact(text).text;
        return sum.count > 0 ? [{ type: "redaction", count: sum.count, kinds: sum.kinds } satisfies RedactionEvent] : [];
      };
    } else if (plan === "warn") {
      events.push({ type: "notice", text: CLI_REDACT_WARNING });
    }
    prep.events = events;
    return prep;
  }

  private async after(turn: readonly StoredChatEvent[], ctx: { chatID: string; previous?: string; complete: (system: string, prompt: string) => Promise<string> }): Promise<StoredChatEvent[] | undefined> {
    const { suggest, decide } = this.settings.getState().memories;
    const user = userText(turn);
    const decisions = decide !== false && worthReading(user, ctx.previous);
    if (!decisions && !(suggest && user.trim().length >= MIN_MEMORY_USER_CHARS)) return undefined;
    const result = turn.find((e) => e.type === "result") as Extract<ChatEvent, { type: "result" }> | undefined;
    if (!result) return undefined;
    const existing = await this.client.memories();
    const answer = await (this.extractor ?? ctx.complete)(MEMORY_EXTRACTOR_SYSTEM, memoryExtractorPrompt(exchangeText(user, result.text, undefined, ctx.previous), existing));
    const events: StoredChatEvent[] = [];
    for (const suggestion of parseMemorySuggestions(answer, existing)) {
      const own = decisions && (suggestion.kind === "Decision" || suggestion.kind === "Preference");
      if (!own && !suggest) continue;
      const id = crypto.randomUUID();
      const card: StoredChatEvent = { type: "memorySuggestion", id, suggestion };
      // `updates` ohne `replaces`: Das Modell hat den Widerspruch zur vorhandenen Memory nicht geklärt, also fragen.
      if (!own || suggestion.updates || !settled(suggestion, user)) { events.push(card); continue; }
      const kept = await this.keep(suggestion, ctx.chatID).catch(() => undefined);
      if (!kept) events.push(card);
      else if (!kept.duplicate) events.push(card, { type: "memoryDecision", id, decision: "saved", auto: true, memoryID: kept.id, ...(kept.replacedID ? { replacedID: kept.replacedID } : {}) });
    }
    return events;
  }

  private keep(s: MemorySuggestion, chatID: string) {
    return this.client.saveOwn({ title: s.title, kind: s.kind, body: withChat(s.body, chatID), replaces: s.replaces });
  }

  /** Schon gespeichert, nur der Vermerk im Chat fehlt noch: Ein neuer Versuch speichert nicht doppelt (Astra, E4-003). */
  private saved = new Map<string, string>();
  memorySaved = (p: Pick<PendingMemory, "id">): boolean => this.saved.has(p.id);

  /** Vorschlag bestätigen: erst jetzt wird die Memory geschrieben. */
  memoryWithSource(body: string) {
    return withChat(body, this.controller.getState().chatID);
  }

  async saveMemory(p: PendingMemory, edited?: { title: string; body: string }) {
    const s = { ...p.suggestion, ...(edited ?? {}) };
    const memoryID = this.saved.get(p.id) ?? await this.client.saveMemory({ title: s.title, kind: s.kind, body: this.memoryWithSource(s.body), updates: s.updates, replaces: s.replaces });
    this.saved.set(p.id, memoryID);
    await this.controller.appendEvents([{ type: "memoryDecision", id: p.id, decision: "saved", memoryID }]);
    this.saved.delete(p.id);
    void this.refreshNames();
  }

  async dismissMemory(p: PendingMemory) {
    await this.controller.appendEvents([{ type: "memoryDecision", id: p.id, decision: "dismissed" }]);
  }

  /** Von selbst Gemerktes zurücknehmen; was es ersetzt hatte, gilt wieder. */
  async undoMemory(p: PendingMemory) {
    if (!p.memoryID) return;
    await this.client.undoOwn(p.memoryID, p.replacedID);
    await this.controller.appendEvents([{ type: "memoryDecision", id: p.id, decision: "undone" }]);
  }

  // MARK: Werkzeuge, Zitate

  private tools(): ToolHost {
    return {
      specs: BRAIN_TOOL_SPECS,
      isWrite: () => false,
      call: (name, input) => this.client.tool(name, input),
    };
  }

  /** Wann eine Quelle fehlte. Vielleicht kommt sie erst mit dem Abgleich, deshalb gilt das nicht für immer (Astra, E4-012). */
  private missing = new Map<string, number>();

  /** Zitate in Antworten nachschlagen (einmal je Marker, fehlende nach einer Weile wieder). */
  resolveCitations(texts: readonly string[]) {
    const want = new Map<string, { kind: "block" | "page"; id: string }>();
    for (const t of texts) for (const m of citationMarkers(t)) {
      const key = `${m.kind}:${m.id}`;
      if ((!this.state.citations.has(key) || Date.now() - (this.missing.get(key) ?? Infinity) > CITE_RETRY_MS) && !this.resolving.has(key)) want.set(key, m);
    }
    if (want.size === 0) return;
    for (const k of want.keys()) this.resolving.add(k);
    void this.client.resolveCitations([...want.values()]).then((r) => {
      const next = new Map(this.state.citations);
      for (const [k, v] of Object.entries(r)) {
        next.set(k, v);
        if (v) this.missing.delete(k); else this.missing.set(k, Date.now());
      }
      for (const k of want.keys()) this.resolving.delete(k);
      this.set({ citations: next });
    }, () => {
      for (const k of want.keys()) this.resolving.delete(k);
    });
  }
}
