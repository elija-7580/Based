// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Quellen des Objekt-Verzeichnisses (Etappe 3, 12.12.2026): je Art eine, aus den Daten, die die Bereiche schon
// lesen (Worker-Abfragen, Mail-Server). Seiten und Aufgaben-Zeilen sucht das Seitenverzeichnis, darum fehlen sie hier.
import { SWIFT_REFERENCE_DATE_UNIX_MS, type DriveSnapshot } from "@based/core";
import type { driveEntries } from "./driveEntries.js";
import { aiEnabled } from "./ai.js";
import { plainLine } from "./format.js";
import type { CallListItem } from "../worker/calls.js";
import type { StoreClient } from "../worker/client.js";
import type { CustomersOverview } from "../worker/customers.js";
import { objectsChanged, registerObjectSource, type ObjectEntry } from "./objectDirectory.js";
import { readDeadline } from "./readDeadline.js";

const eventTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
/** Records zählen Sekunden seit 2001 (Astra, 27.12.2026, M207: der Lauf von heute stand mit „10 Jan“ da). */
const recordDay = (seconds: number) => day(seconds * 1000 + SWIFT_REFERENCE_DATE_UNIX_MS);

/** Arten ohne Quelle, mit Grund (Vertragstest: jede Art hat eine Quelle oder steht hier). */
export const OBJECTS_WITHOUT_SOURCE: Record<string, string> = {
  page: "Seitenverzeichnis (pageDirectory.ts)",
  task: "Aufgaben sind Datenbankzeilen, das Seitenverzeichnis findet sie",
};

export function registerBuiltinObjectSources(client: StoreClient): () => void {
  let crm: Promise<CustomersOverview> | undefined;
  const overview = () => {
    if (!crm) {
      // Die Frist hängt an der gemeinsamen Anfrage: Bleibt sie hängen, fragt die nächste Suche neu (Astra, E16-023).
      const pending = readDeadline(client.customers<CustomersOverview>({ op: "overview" }));
      crm = pending;
      // Nur gleichzeitig laufende Anfragen bündeln. Über die Gültigkeit entscheidet das Verzeichnis.
      const clear = () => { if (crm === pending) crm = undefined; };
      void pending.then(clear, clear);
    }
    return crm;
  };
  const agents = async () => client.getState().agents ?? await client.agentSnapshot();
  // Dateien und Ordner fragen gleichzeitig: ein Schnappschuss für beide, denn jeder zeichnet die App einmal neu.
  let driving: Promise<DriveSnapshot> | undefined;
  const listings = new WeakMap<DriveSnapshot, ReturnType<typeof driveEntries>>();
  const drive = async () => {
    const snapshot = client.getState().drive ?? await (driving ??= readDeadline(client.driveSnapshot()).finally(() => { driving = undefined; }));
    // Drive zieht die Datenbankwerkzeuge mit. Erst bei der Suche laden und pro Stand nur einmal indizieren.
    const listed = listings.get(snapshot);
    if (listed) return listed;
    const { driveEntries } = await import("./driveEntries.js");
    const entries = listings.get(snapshot) ?? driveEntries(snapshot);
    listings.set(snapshot, entries);
    return entries;
  };
  const offs = [
    registerObjectSource({
      type:"notion",
      search: async (q, signal) => (await import("../notion/runtime.js")).searchNotion(q, signal, client),
    }),
    registerObjectSource({
      type: "chat",
      list: async () => aiEnabled() ? (client.getState().chats ?? await client.chatList()).map(c => ({ id: c.id, title: c.title || "New chat" })) : [],
    }),
    registerObjectSource({
      type: "person",
      list: async () => (await overview()).people.map((p): ObjectEntry => ({ id: p.id, title: p.name, detail: p.companyName ?? p.email, archived: p.archived })),
    }),
    registerObjectSource({
      type: "company",
      list: async () => (await overview()).companies.map((c): ObjectEntry => ({ id: c.id, title: c.name, detail: c.domains[0], archived: c.archived })),
    }),
    registerObjectSource({
      type: "call",
      list: async () => (await client.calls<CallListItem[]>({ op: "list" })).map((c) => ({ id: c.id, title: c.title, detail: day(c.atMs) })),
    }),
    registerObjectSource({
      type: "file",
      list: async () => (await drive()).files,
    }),
    registerObjectSource({
      type: "folder",
      list: async () => (await drive()).folders,
    }),
    registerObjectSource({
      type: "project",
      list: async () => (await agents()).projects.map((p) => ({ id: p.id, title: p.name })),
    }),
    registerObjectSource({
      type: "run",
      // Ohne Suchwort die neuesten Läufe aus dem Schnappschuss; mit Suchwort die ganze Geschichte (F15)
      list: async () => (await agents()).runs.map((r) => ({ id: r.id, title: r.data.title || r.name, detail: recordDay(r.updatedAt) })),
      search: async (q) => (await client.agents<Array<{ id: string; title: string; updatedAt: number; result?: string }>>({ op: "searchRuns", q, limit: 8 }))
        // Zeile und Lauf heißen oft gleich: Beim Lauf steht, was herauskam (Astra, 25.12.2026).
        .map((r) => ({ id: r.id, title: r.title, detail: [r.result && plainLine(r.result), recordDay(r.updatedAt)].filter(Boolean).join(" · ") })),
    }),
    registerObjectSource({
      type: "event",
      // Nur Termine des Based-Kalenders: ihre ID gilt auf jedem Gerät. Die aus iCal/CalDAV kommen je Gerät (Etappe 4).
      list: async () => (await client.agents<Array<{ id: string; title: string; startMs: number; allDay: boolean }>>({ op: "calendarIndex" }))
        .filter(e => typeof e.id === "string" && /^workspace:[^:@\s]+$/.test(e.id))
        .map(e => ({ id: e.id, title: e.title, detail: day(e.startMs) + " · " + (e.allDay ? "All day" : eventTime.format(e.startMs)) })),
    }),
    registerObjectSource({
      type: "agent",
      list: async () => (await agents()).agents?.map((a) => ({ id: a.id, title: a.name })) ?? [],
    }),
    registerObjectSource({
      type: "squad",
      list: async () => (await agents()).squads?.map((s) => ({ id: s.id, title: s.name })) ?? [],
    }),
    // F07: Routinen (Zeitpläne und Auslöser) sind über @ und ⌘K zu finden, der Link öffnet ihre Zeile
    registerObjectSource({
      type: "routine",
      list: async () => (await agents()).schedules?.map((r) => ({ id: r.id, title: r.name })) ?? [],
    }),
    registerObjectSource({
      type: "plan",
      list: async () => (await agents()).plans?.map((p) => ({ id: p.id, title: p.name })) ?? [],
    }),
    registerObjectSource({
      type: "mail",
      // Mails liegen auf dem Server, nie im Workspace: nur gezielt suchen (ab zwei Zeichen), höchstens 1,5 s warten
      search: async (q, signal, titleOnly) => {
        const { mailStore } = await import("../mail/store.js");
        const api = await readDeadline(mailStore().mailApi(), 1500);
        if (!api) return [];
        // Den Betreff bereits auf dem Server einschränken, vor der Grenze von fünf Threads.
        const query = titleOnly ? q.split(/\s+/).map(word => "subject:" + word).join(" ") : q;
        const { threads } = await api.threads({ q: query, limit: 5 }, signal ? { signal } : {});
        return threads.map((t) => ({ id: t.id, title: t.subject || "(no subject)", detail: t.participants[0]?.name || t.participants[0]?.address }));
      },
    }),
  ];
  offs.push(client.subscribeObjects(() => objectsChanged(["person", "company", "call"])));
  let calendar = client.getState().agents?.workspaceCalendarRevision;
  let files = client.getState().drive;
  offs.push(client.subscribe(() => {
    const revision = client.getState().agents?.workspaceCalendarRevision;
    if (revision !== calendar) {
      calendar = revision;
      objectsChanged(["event"]);
    }
    const now = client.getState().drive;
    if (now === files) return;
    files = now;
    objectsChanged(["file", "folder"]);
  }));
  return () => { for (const off of offs) off(); };
}
