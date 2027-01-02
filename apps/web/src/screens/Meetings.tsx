// BSD-281: Reiter „Meetings“ der Library – alle Meeting-Notizen (Meeting-Blöcke) mit Seite, Datum, Dauer und Zustand,
// neueste zuerst. Ein Klick öffnet die Seite; „New meeting“ legt wie ⌘N → Meeting notes eine neue an.
import { useListPreference } from "../shell/batchSelection.js";
import { dateAndTime } from "../shell/format.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { AreaActions } from "../shell/AreaActions.js";
import { Button } from "@astryxdesign/core/Button";
import { List, ListItem } from "@astryxdesign/core/List";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BasedChip, BasedEmpty, BasedField } from "@based/ui/astryx";
import { LoadProblem } from "../components/LoadProblem.js";
import { LibraryTabs, type LibraryPlace } from "../components/LibraryTabs.js";
import { Icon } from "../icons.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { MeetingListItem } from "../worker/protocol.js";
import "./library.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  onOpenPage: (id: string) => void;
  onSwitch: (to: LibraryPlace) => void;
  onNewMeeting: () => void;
}

const STATUS: Record<string, string> = { ready: "Not recorded", recording: "Recording", paused: "Paused", processing: "Processing", done: "Recorded", failed: "Failed" };

function minutes(sec: number): string {
  const m = Math.round(sec / 60);
  return m < 1 ? "< 1 min" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function Meetings({ client, state, onOpenPage, onSwitch, onNewMeeting }: Props) {
  const sideShown = useAreaSidebarShown();
  const writable = state.ready && state.status.state !== "readonly";
  const [loaded, setLoaded] = useState<{ client: StoreClient; items?: MeetingListItem[]; failed?: boolean }>();
  const items = loaded?.client === client ? loaded.items : undefined;
  const failed = loaded?.client === client && loaded.failed;
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.meetings().then((items) => {
      if (live) setLoaded({ client, items });
    }, () => {
      // Bei einem Fehler nur Notizen dieses Arbeitsbereichs behalten.
      if (live) setLoaded((last) => ({ client, failed: true, items: last?.client === client ? last.items : undefined }));
    });
    return () => { live = false; };
  }, [client, state.ready, state.titles, state.outline, attempt]);
  // Audit A14: alte Notizen finden – nach Titel oder Seite suchen, nach Zustand filtern
  // Beides bleibt stehen, wenn man eine Notiz öffnet und zurückkommt.
  const [text, setText] = useListPreference("meetings.search");
  const [picked, setStatus] = useListPreference("meetings.status");
  const statuses = useMemo(() => [...new Set((items ?? []).map((m) => m.status))], [items]);
  // Gibt es den gemerkten Zustand nicht mehr, gilt er nicht (sein Knopf fehlte sonst zum Lösen).
  const status = statuses.find((s) => s === picked);
  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (items ?? []).filter((m) => (!status || m.status === status) && (!q || `${m.title} ${m.pageTitle}`.toLowerCase().includes(q)));
  }, [items, text, status]);
  const filtered = text.trim() !== "" || status !== undefined;

  return (
    <div className="lib" data-testid="meetings" data-loaded={items ? "" : undefined}>
      <AreaActions count={<p className={items === undefined || filtered ? "t-meta area-count" : "sr-only"} role="status" aria-live="polite">{items === undefined ? failed ? "" : "Loading…" : filtered ? `${shown.length} of ${items.length} meetings` : `${items.length} ${items.length === 1 ? "meeting" : "meetings"}`}</p>}
        main={writable && { label: "New meeting", onClick: onNewMeeting }} />
      {sideShown ? null : <div className="lib-switch"><LibraryTabs value="meetings" onNavigate={onSwitch} /></div>}
      {failed ? <LoadProblem what="your meetings" retry={retry} /> : null}
      {items && items.length > 0 ? (
        <div className="meet-find" role="group" aria-label="Find meetings">
          <BasedField label="Search meetings" labelHidden placeholder="Search meetings" value={text} onChange={setText} />
          {statuses.length > 1 ? statuses.map((st) => (
            <BasedChip key={st} label={STATUS[st] ?? st} pressed={status === st} onChange={(on) => setStatus(on ? st : "")} />
          )) : null}
        </div>
      ) : null}
      {items && items.length > 0 && shown.length === 0 ? <p className="t-desc">No meeting matches. <Button variant="ghost" label="Clear search" onClick={() => { setText(""); setStatus(""); }} /></p> : null}
      {items && items.length === 0 && !failed && (
        <BasedEmpty title="No meeting notes yet" {...(writable ? { description: "You can also type /meet on a page.", action: { label: "New meeting", onClick: onNewMeeting } } : {})} />
      )}
      {shown.length > 0 && (
        <List density="compact" hasDividers edge="flush" header={<span className="sr-only">All meeting notes</span>}>
          {shown.map((m) => (
            <ListItem key={m.meetingID} label={m.title} onClick={() => onOpenPage(m.pageID)}
              description={[dateAndTime(m.atMs), m.duration ? minutes(m.duration) : "", m.pageTitle !== m.title ? m.pageTitle : ""].filter(Boolean).join(" · ")}
              startContent={<Icon name="mic" size={16} />} {...(m.status === "done" || m.status === "ready" ? {} : { endContent: <span className="t-meta">{STATUS[m.status] ?? m.status}</span> })} />
          ))}
        </List>
      )}
    </div>
  );
}
