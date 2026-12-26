// BSD-159: der eine ChatController der App und der Haken für Tests/E2E (`globalThis.__basedChat`): eine
// ScriptedEngine statt eines echten Anbieters einsetzen – deterministisch, ohne Netz.
import { callRules, chatTitleFrom, combineToolHosts, companyPolicies, MAIN_AGENT_ID, Permissions, ScriptedEngine, touchedPages, type AgentData, type ChatEvent, type ProjectData, type Rec, type ScriptStep, type StoredChatEvent } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import { aiConfig } from "./aiConfig.js";
import { BrainClient } from "../brain/client.js";
import { Learner } from "../brain/learner.js";
import { maskPeople } from "../brain/mask.js";
import { brainSettings } from "../brain/settings.js";
import { installBrain } from "../brain/setup.js";
import { aiEnabled } from "../shell/ai.js";
import { ChatController } from "./controller.js";
import { calendarStore } from "../calendar/store.js";
import { mailStore } from "../mail/store.js";
import { loadCompanyRules, webBlocked, webRefusal } from "../tasks/companyRules.js";
import { mcpRuntime } from "./mcp.js";
import { openChatPanel } from "./panel.js";
import { pastViewPrompt, viewContextAbout } from "./viewContext.js";
import { chatPrivateTools } from "./privateActionsClient.js";
import { connectedTools } from "./stations.js";
import { computerTools } from "../drive/computerTools.js";
import { cloudStorageTools } from "../drive/cloudTools.js";
import { kDriveStatus } from "../drive/cloud.js";
import { driveTools } from "../drive/aiTools.js";
import { caldavStore } from "../calendar/caldav.js";
import { bookingTools, loadBookingTools } from "../calendar/bookingTools.js";
import { loadWebAccess, setTestWebApi, webApiNow, webTools } from "./web.js";
import type { WebHit } from "@based/brain/research";

let shared: ChatController | undefined;

/** BSD-160 / ADR 0007: jeder Chat-Turn ist ein Run (Verbrauch in €, Modell, Chat) – fürs Budget und die Übersicht. */
async function recordChatRun(client: StoreClient, t: { chatID: string; prompt: string; events: readonly StoredChatEvent[] }) {
  const usage = { inputTokens: 0, outputTokens: 0, costUSD: 0 };
  let model: string | undefined, failed: string | undefined, result = "";
  for (const e of t.events) {
    if (e.type === "usage") {
      const u = e as Extract<ChatEvent, { type: "usage" }>;
      usage.inputTokens += u.inputTokens;
      usage.outputTokens += u.outputTokens;
      usage.costUSD += u.costUSD ?? 0;
      model ??= u.model;
    } else if (e.type === "started") model ??= (e as Extract<ChatEvent, { type: "started" }>).model;
    else if (e.type === "failed") failed = (e as Extract<ChatEvent, { type: "failed" }>).message;
    else if (e.type === "text") result = (e as Extract<ChatEvent, { type: "text" }>).text;
  }
  await client.agents({ op: "createRun", data: {
    kind: "chat", status: failed ? "failed" : "done", agentID: MAIN_AGENT_ID, title: chatTitleFrom(t.prompt) || "Chat", chatID: t.chatID, usage,
    ...(model ? { model } : {}), result: (failed ?? result).slice(0, 280),
  } });
}
const LAST_KEY = "based.chat";

function remember(id: string | undefined) {
  try {
    if (id) globalThis.localStorage?.setItem(LAST_KEY, id);
    else globalThis.localStorage?.removeItem(LAST_KEY);
  } catch {
    // nur für diese Sitzung
  }
}

/** Den zuletzt offenen Chat wieder öffnen (nach Neuladen), sobald der Store bereit ist. */
export function restoreLastChat(c: ChatController) {
  let id: string | null = null;
  try {
    id = globalThis.localStorage?.getItem(LAST_KEY) ?? null;
  } catch {
    id = null;
  }
  if (id && !c.getState().chatID) void c.open(id);
}

export function needsModelSetup(config = aiConfig()) {
  return config.getState().loaded && !config.serverModel()?.checking && !config.activeModel();
}

export function chatController(client: StoreClient): ChatController {
  if (!shared) {
    maskPeople(() => new BrainClient(client).personNames());
    shared = new ChatController({
      backend: client, config: aiConfig(),
      // Deep Research (nach Odysseus): das Web erreicht der Based-Server (chat/web.ts).
      web: async () => {
        await loadCompanyRules(client);
        const barred = webBlocked();
        if (barred) return barred;
        await loadWebAccess();
        return webApiNow() ?? (await loadWebAccess(true)).reason ?? "Web search isn't available.";
      },
      webRefusal,
      paths: async (ids) => (await Promise.all(ids.map((id) => client.chatPagePaths(id)))).flat(),
      onTurnEnd: (t) => void recordChatRun(client, t).catch(() => undefined),
      // BSD-245: die globalen Regeln (Einstellungen → Main agent) gelten auch im Chat, mit Pfad-Regeln.
      rules: async () => {
        const [main] = await Promise.all([client.agents<AgentData>({ op: "main" }), loadCompanyRules(client)]);
        if (!main.permissions.rules.trim() && companyPolicies().length === 0) return undefined;
        const perms = Permissions.from(main.permissions.rules, main.permissions.mode);
        const projects = await client.agents<Rec<ProjectData>[]>({ op: "projects" });
        return async (call) => {
          const ids = touchedPages(call.arguments);
          const paths = await Promise.all(ids.map((id) => client.chatPagePaths(id))).catch(() => undefined);
          if (!paths) return "deny";
          // „Vor jeder Änderung fragen“ prüft der Turn selbst (engine.ts), hier ist nicht bekannt, ob der Aufruf schreibt.
          return callRules(perms, call.name, call.arguments, { paths: new Map(ids.map((id, i) => [id, paths[i]!])), projects });
        };
      },
    });
    // Agent Brain: Skills, Privacy-Redact, Memories, Zitate (BSD-163/198/199).
    installBrain(client, shared);
    // Das Gedächtnis lernt von selbst aus Notizen (opt-in, brain/learner.ts).
    const chat = shared;
    const learner = new Learner({
      client: new BrainClient(client), settings: brainSettings(), canWrite: () => aiEnabled() && chat.canWrite(),
      write: (system, prompt, signal) => chat.write(system, prompt, signal),
    });
    learner.start();
    (globalThis as { __basedLearner?: Learner }).__basedLearner = learner;
    // BSD-222: Werkzeuge der MCP-Connections neben denen des Workspaces und des Agent Brain; vor dem Turn kurz auf
    // laufende Verbindungsaufbauten warten (höchstens 4 s), damit frisch eingerichtete Server schon mitmachen.
    const mcp = mcpRuntime(client);
    const brain = shared.hooks;
    let allowKDrive = false;
    let privateActions: Awaited<ReturnType<typeof chatPrivateTools>>;
    let stations: Awaited<ReturnType<typeof connectedTools>>;
    let computer: Awaited<ReturnType<typeof computerTools>>;
    shared.hooks = {
      ...brain,
      about: () => viewContextAbout(),
      prepare: async (text, ctx) => {
        computer = privateActions = stations = undefined;
        allowKDrive = false;
        // Fällt eine Verbindung aus, fehlen nur ihre Werkzeuge. Skills und Schwärzen (brain.prepare) laufen immer.
        await Promise.allSettled([chatPrivateTools(client).then(host => { privateActions = host; }), connectedTools(client, "chat").then(host => { stations = host; }), computerTools(client, { chat: true }).then((tools) => { computer = tools; }), kDriveStatus().then((s) => { allowKDrive = !!s?.allowChat; }), mcp.ready(), calendarStore().load(), mailStore().ready(), Promise.race([caldavStore().load(), new Promise<void>((r) => setTimeout(r, 2000))]), Promise.race([loadBookingTools(), new Promise<void>((r) => setTimeout(r, 2000))]), Promise.race([loadWebAccess(), new Promise<void>((r) => setTimeout(r, 2000))])]);
        const prep = (await brain.prepare?.(text, ctx)) ?? {};
        // Was gerade offen oder ausgewählt ist (chat/viewContext.ts), gehört zu dieser Nachricht.
        const view = ctx.about && (ctx.about.prompt ?? pastViewPrompt(ctx.about));
        return view ? { ...prep, system: [prep.system, view].filter(Boolean).join("\n\n") } : prep;
      },
      tools: () => {
        // Kalender (calendar/store.ts): `calendar_events`, sobald einer verbunden ist.
        // Buchungslinks (calendar/bookingTools.ts): `booking_link_*`, wenn der Server sie kann.
        // Mail (mail/store.ts): `mail_list` … `mail_send`, sobald ein Konto verbunden ist; Senden fragt immer.
        // Drive (drive/aiTools.ts): `drive_list` und `drive_read` (Text und PDF-Inhalt), nur lesen.
        // Web (chat/web.ts): `web_search` und `web_fetch` über den Based-Server, nur lesen.
        const hosts = [brain.tools?.(), mcp.tools(), calendarStore().tools(), caldavStore().tools(), bookingTools(), mailStore().tools(), driveTools(client), cloudStorageTools(client, { chat: true }, allowKDrive), computer, stations, privateActions, webTools()].filter((h) => h !== undefined);
        return hosts.length > 1 ? combineToolHosts(...hosts) : hosts[0];
      },
    };
    let last: string | undefined;
    shared.subscribe(() => {
      const id = shared!.getState().chatID;
      if (id !== last) remember((last = id));
    });
    (globalThis as { __basedChat?: unknown }).__basedChat = {
      controller: shared,
      /** Antworten nach Skript (ein Skript für jeden Turn); `delayMs` zwischen Stücken. */
      useScript(script: ScriptStep[] | ScriptStep[][], delayMs = 0) {
        const turns = Array.isArray(script[0]) ? (script as ScriptStep[][]) : [script as ScriptStep[]];
        // Je Turn eine neue Engine: der Zähler der Turns liegt deshalb hier.
        let n = 0;
        shared!.setEngineFactory((ctx) => {
          const steps = turns[Math.min(n++, turns.length - 1)]!;
          return new ScriptedEngine({ script: steps, tools: ctx.tools, policy: ctx.policy, delayMs });
        });
      },
      useModel() {
        shared!.setEngineFactory(undefined);
      },
      /** Ein Web ohne Netz: Seiten (Adresse → Text), jede Suche findet alle; `undefined` = wieder der Server. */
      useWeb(pages?: Record<string, { title: string; text: string }>) {
        if (!pages) return setTestWebApi(undefined);
        const hits: WebHit[] = Object.entries(pages).map(([url, p]) => ({ url, title: p.title, snippet: p.text.slice(0, 120) }));
        setTestWebApi({
          search: async () => hits,
          fetch: async (url) => {
            const p = pages[url];
            if (!p) throw new Error("HTTP 404");
            return { url, title: p.title, text: p.text };
          },
        });
      },
    };
  }
  return shared;
}

export { isChatPanelOpen, onOpenChatPanel, openChatPanel, setChatPanelOpen, subscribeChatPanel, toggleChatPanel } from "./panel.js";

/** Frage aus dem Composer auf Home: im Panel stellen. `false`, solange der Chat noch nicht bereit ist. */
export function askBased(text: string): boolean {
  if (!shared) return false;
  openChatPanel();
  // Immer eine neue Nachricht: Wird im Chat gerade eine frühere bearbeitet, bleibt sie samt allem danach stehen.
  shared.ask(text);
  return true;
}
