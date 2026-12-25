// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Willkommensseite eines frischen Workspaces. Jedes Gerät legt sie beim ersten Start an, noch bevor es einen Server
// kennt. Verbindet es sich später mit einem Server, auf dem schon Seiten liegen, ist es kein neuer Workspace: dann fällt
// die unberührte Seite vor dem ersten Push weg, sonst stünde sie je Gerät einmal in der Seitenleiste.
import { deleteForever, insertPage, keysBetween, subtree, type Block, type WorkspaceStore } from "@based/core";
import { WELCOME_TITLE } from "../shell/storage.js";
import { FULL_BUILD_TITLE, WELCOME_GUIDES } from "./welcomeGuides.js";

const LINES: readonly (readonly [type: string, text: string])[] = [
  ["text", "This is your workspace. Everything you write is saved on this device; connect a sync server in Settings to use it on other devices too."],
  ["heading2", "Start here"],
  ["todo", "Create a page with Create at the top of the sidebar"],
  ["todo", "Press ⌘K (Ctrl+K) to find any page"],
  ["todo", "Find all your pages in the Library"],
  ["todo", "Pages you delete wait in the Trash"],
];

type Line = readonly [type: string, text: string];

/**
 * Frühere Fassungen einzelner Zeilen (heutiger Text → was dort einmal stand). Wer eine Zeile der Willkommensseite oder
 * der Anleitungen ändert, trägt die alte hier ein: Seiten auf Geräten behalten ihren Text, und eine unberührte alte Seite
 * muss beim Verbinden weiter als unberührt gelten (docs/data-format.md).
 */
const FORMER: Readonly<Record<string, readonly string[]>> = {
  "Create a page with Create at the top of the sidebar": ["Create a page with + next to Private in the sidebar"],
  "Find all your pages in the Library": ["Drag pages in the sidebar to reorder or nest them"],
  "People and files, next to your pages in the Library. Meetings are in the Calendar.": ["People, calls and files, under More in the sidebar."],
  "Based works without an account. Your workspace lives in a file on this device and nothing leaves it unless you ask.":
    ["Based works without an account. Your workspace lives in a file on this Mac and nothing leaves it unless you ask."],
};

/** Fassungen einer Anleitung: die heutige und, bis 24.12.2026, die ohne den Abschnitt über Aufgaben, Kalender und Mail. */
function versions(lines: readonly Line[]): readonly (readonly Line[])[] {
  const at = lines.findIndex(([, text]) => text === FULL_BUILD_TITLE);
  return at < 0 ? [lines] : [lines, lines.slice(0, at)];
}

export function createWelcomePage(store: WorkspaceStore): string {
  return store.transact("Welcome", (tx) => {
    const id = insertPage(store, tx, { title: WELCOME_TITLE });
    const keys = keysBetween(LINES.length, undefined, undefined);
    const now = store.now();
    LINES.forEach(([type, text], i) => {
      const b: Block = { id: crypto.randomUUID().toUpperCase(), type, parent: "b:" + id, sk: keys[i]!, text, createdAt: now, updatedAt: now };
      tx.put({ kind: "block", data: b });
    });
    return id;
  }, { undoable: false });
}

/** Genau so, wie Based sie angelegt hat: gleiche Zeilen, nichts abgehakt, nichts dazu, von nirgends erwähnt. */
function untouched(store: WorkspaceStore, id: string, title: string, lines: readonly (readonly [string, string])[], guides = false): boolean {
  const page = store.blocks.get(id);
  if (!page || page.type !== "page" || page.text !== title || page.trashedAt !== undefined || Object.keys(page.props ?? {}).length > 0) return false;
  const children = store.children("b:" + id).map((c) => store.blocks.get(c)!);
  const subpages = guides ? children.filter((c) => c.type === "page") : [];
  const own = children.filter((c) => !subpages.includes(c));
  const asWritten = (now: readonly Line[]) => own.length === now.length
    && own.every((c, i) => c.type === now[i]![0] && (c.text === now[i]![1] || (FORMER[now[i]![1]] ?? []).includes(c.text as string)));
  return versions(lines).some(asWritten)
    && own.every((c) => Object.keys(c.props ?? {}).length === 0 && store.children("b:" + c.id).length === 0)
    && subpages.every((p) => { const g = WELCOME_GUIDES.find((x) => x.title === p.text); return g !== undefined && untouched(store, p.id, g.title, g.lines); });
}

export function untouchedWelcome(store: WorkspaceStore): string | undefined {
  const id = store.children("w").find((c) => store.blocks.get(c)?.text === WELCOME_TITLE && untouched(store, c, WELCOME_TITLE, LINES, true));
  if (!id || store.workspace.favorites.includes(id)) return undefined;
  const own = new Set([id, ...subtree(store, id)]);
  let mentioned = false;
  // Voll geladene Stores filtern nicht vor, deshalb hier selbst nachsehen.
  store.scanBlocks([...own], (b) => {
    if (mentioned || own.has(b.id)) return;
    const json = JSON.stringify(b);
    mentioned = [...own].some((x) => json.includes(x));
  });
  return mentioned ? undefined : id;
}

/** Liegt auf dem Server schon eine Seite? Liest nur so weit, bis eine gefunden ist. */
async function serverHasPages(baseURL: string, token: string, get: typeof fetch): Promise<boolean> {
  for (let after = 0; ;) {
    const r = await get(`${baseURL.replace(/\/+$/, "")}/sync/v2/pull?after=${after}&limit=500`, { headers: { Authorization: "Bearer " + token, "X-Based-Protocol": "3" }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) return false;
    const page = await r.json() as { records?: { kind?: string; data?: { type?: string; trashedAt?: unknown } }[]; next?: number; more?: boolean };
    if (page.records?.some((x) => x.kind === "block" && (x.data?.type === "page" || x.data?.type === "databasePage") && x.data.trashedAt === undefined)) return true;
    if (page.more !== true || !(Number(page.next) > after)) return false;
    after = Number(page.next);
  }
}

/** Vor dem allerersten Push an einen Server. */
export async function dropWelcomeWhenJoining(store: WorkspaceStore, server: { url: string; token: string }, get: typeof fetch = fetch): Promise<void> {
  if (store.isReadOnly || !untouchedWelcome(store) || !await serverHasPages(server.url, server.token, get)) return;
  // Während der Anfrage kann jemand auf der Seite geschrieben haben.
  const id = untouchedWelcome(store);
  if (id) deleteForever(store, [id]);
}
