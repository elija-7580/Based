// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { connectIntent } from "../connections/intent.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, useContext, useRef } from "react";
import type { StoreClient } from "../worker/client.js";
import { deviceZone, LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import { calendarViewPref, calendarExtraZone, calendarRolling, calendarDays, calendarWeeks, calendarWeekends, calendarPageSources, calendarDueTasks, calendarRemind, calendarSets, hiddenCalendarIDs, weekStartPref } from "../shell/storage.js";
import { derivedID, weekStartForLocale } from "@based/core";
import { CalendarFiles } from "./CalendarFiles.js";
import { BookingDialog } from "./BookingDialog.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { BasedCheck, BasedInlineForm, BasedButton, BasedEmpty, BasedField, BasedIconButton, BasedPicker, BasedSwitcher, BasedNavRow, BasedToast } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { commandVisible } from "../shell/beta.js";
import { ActivePane, AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import type { Route } from "../shell/router.js";
import { useNow } from "../home/hooks.js";
import { calendarStore } from "./store.js";
import { caldavStore } from "./caldav.js";
import { addGoogleCalendar } from "./googleCalendar.js";
import { EventActions, EventDialog } from "./EventDialog.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { idleFocus } from "../shell/idleFocus.js";
import { changeEventUndoable, offerUndo } from "../shell/pageUndo.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { inCalendar, type CalendarPick } from "./view.js";
import { availableSlots } from "./availability.js";
import { nudgeEvent, nudgeView, movable, remoteTimes, adjacentEvent, matchesEvent, clashes, clock, swipeDays, changeTime, eventKey, atMinutes, nextDay, range, shift, startOfDay, titleFor, views, type View, type Editor, type Task } from "./planner.js";
import { CalendarGrid, MiniMonth } from "./CalendarGrid.js";
import { QuickEntry } from "./QuickEntryLine.js";
import type { DatedPage, DatedSource, DueItem } from "@based/brain/home";
import { tasksByDay, type DayTask } from "./dayTasks.js";
import "./planner.css";

const EMPTY: CalendarEvent[] = [];
// Seiten mit Datum stehen als Termine im Raster: Kennung der Seite bzw. ihrer Datenbank hinter diesen Vorsätzen.
const PAGE_EVENT = "page:", PAGE_CALENDAR = "based:pages:";
const shortDate = new Intl.DateTimeFormat("en-GB", { weekday:"short", day:"numeric", month:"short" });
function when(event: CalendarEvent) {
  const {startMs, endMs, allDay} = event;
  if (allDay) return shortDate.formatRange(startMs, endMs - 1) + " · All day";
  const endDate = startOfDay(startMs) === startOfDay(endMs) ? "" : shortDate.format(endMs) + " ";
  return shortDate.format(startMs) + " · " + clock(startMs) + " – " + endDate + clock(endMs);
}
type Draft = { event: CalendarEvent; startMs: number; endMs: number };
const modes=views.map(id=>({id,label:id.charAt(0).toUpperCase()+id.slice(1)}));
const zoneChoices = ["UTC","Europe/Vienna","Europe/London","Europe/Zurich","America/New_York","America/Chicago","America/Los_Angeles","Asia/Dubai","Asia/Kolkata","Asia/Singapore","Asia/Tokyo","Australia/Sydney"];
export function weekStart(nowMs:number, offset:number) { return nextDay(nowMs,offset*7); }

function useCalendarRange(client:StoreClient, fromMs:number, toMs:number, reload:number) {
  const store=calendarStore(), dav=caldavStore();
  const s=useSyncExternalStore(store.subscribe,store.getState);
  const remote=useSyncExternalStore(dav.subscribe,dav.getState);
  const revision=useSyncExternalStore(client.subscribe,()=>client.getState().agents?.workspaceCalendarRevision);
  const zone=deviceZone();
  const [result,setResult]=useState<{key:string; events:CalendarEvent[]; failed:boolean}>();
  const key=JSON.stringify([fromMs,toMs,zone,revision,reload]);
  useEffect(()=>{void store.refresh();void dav.load(true);},[store,dav]);
  useEffect(()=>{
    let active=true;
    // CalDAV limits the requested interval. Split large views and merge events spanning a boundary.
    const parts:Promise<CalendarEvent[]>[]=[
      client.agents<CalendarEvent[]>({op:"calendarRange",fromMs,toMs,zone}),
      store.eventsBetween(fromMs,toMs).then(rows=>rows.filter(e=>e.calendarID!==LOCAL_CALENDAR.id)),
    ];
    if(remote.accounts.length) for(let start=fromMs; start<toMs; start=nextDay(start,91))
      parts.push(dav.eventsBetween(start,Math.min(toMs,nextDay(start,91))));
    void Promise.allSettled(parts).then(results=>{
      if(!active) return;
      const map=new Map<string,CalendarEvent>();
      let failed=false;
      for (const part of results) {
        if(part.status==="rejected" || !Array.isArray(part.value)) {failed=true;continue;}
        for(const e of part.value) map.set(eventKey(e),e);
      }
      const events=Array.from(map.values()).sort((a,b)=>a.startMs-b.startMs||a.title.localeCompare(b.title));
      setResult({key,events,failed});
    });
    return ()=>{active=false;};
  },[client,store,dav,remote.accounts,s.events,fromMs,toMs,zone,key]);
  const current=result?.key===key?result:undefined;
  const incomplete=!current || current.failed || s.loading || !s.loaded || !remote.loaded || !!remote.failed || remote.problems.length>0 ||
    s.calendars.some(c=>!!c.error || c.paused || !c.fetchedAt);
  // Ein Konto, das der Server nicht lesen kann, nennt seinen Grund (Google: „Sign in again“) statt nur „Retry“.
  const problem=remote.problems[0];
  const mailbox=problem?.signIn?remote.accounts.find(a=>a.id===problem.account)?.mailbox:undefined;
  return {s,events:current?.events??EMPTY,loading:!current||!s.loaded,incomplete,problem,mailbox};
}

export function CalendarScreen({ client, onNavigate, eventID, onSettle }: { client: StoreClient; onNavigate: (r: Route) => void;
  /** Termin aus der Adresse (Meldung, ⌘K, Link): wird gezeigt und geöffnet, danach steht wieder #calendar da. */ eventID?: string | undefined; onSettle?: (r: Route) => void }) {
  const now=useNow(60_000);
  const today=startOfDay(now);
  const phone=useIsPhone();
  const [day,setDay]=useState(today);
  const [view,setView]=useState<View>(()=>(calendarViewPref.get()|| (window.innerWidth<620?"day":"week")) as View);
  const rolling=useSyncExternalStore(calendarRolling.subscribe,calendarRolling.get);
  const first=useSyncExternalStore(weekStartPref.subscribe,weekStartPref.get)??weekStartForLocale();
  const zone=useSyncExternalStore(calendarExtraZone.subscribe,calendarExtraZone.get);
  const [reload,refresh]=useState(0);
  const daysShown=useSyncExternalStore(calendarDays.subscribe,calendarDays.get);
  const weeksShown=useSyncExternalStore(calendarWeeks.subscribe,calendarWeeks.get);
  const span=useMemo(()=>({days:daysShown,weeks:weeksShown}),[daysShown,weeksShown]);
  const weekends=useSyncExternalStore(calendarWeekends.subscribe,calendarWeekends.get);
  // Ein Schritt mehr oder weniger: Woche 2 bis 14 Tage (7 = „One week“), Monat 1 bis 12 Wochen (aus „One month“ heraus von 6 an).
  const resize=(step:1|-1)=>{
    if(view==="week") { const n=Math.min(14,Math.max(2,(daysShown||7)+step)); calendarDays.set(n===7?0:n); }
    else { const n=Math.min(12,Math.max(1,(weeksShown||6)+step)); calendarWeeks.set(n); }
  };
  const {from,to}=range(day,view,first,rolling,span);
  const cells=view==="day"?1:view==="month"?7*(weeksShown||6):view==="week"?daysShown||7:7;
  const offerStart=view==="week"||view==="list"?from:day;
  const {s,events,loading,incomplete,problem,mailbox}=useCalendarRange(client,from,Math.max(to,nextDay(offerStart,7)),reload);
  const [signInError,setSignInError]=useState<string>();
  const [panel,setPanel]=useState<"filters"|"booking"|"files">();
  const [tasks,setTasks]=useState<Task[]>();
  const [showTasks,setShowTasks]=useState(false);
  const [taskError,setTaskError]=useState(false);
  const task=useRef<Task | undefined>(undefined);
  const [query,setQuery]=useState("");
  const [search,setSearch]=useState(false);
  const [quick,setQuick]=useState(false);
  // Wie BusyCal: fällige Aufgaben stehen an ihrem Tag, Überfälliges wandert auf heute. Abhaken geht im Raster.
  const dueOn=useSyncExternalStore(calendarDueTasks.subscribe,calendarDueTasks.get);
  const remind=useSyncExternalStore(calendarRemind.subscribe,calendarRemind.get);
  const sets=useSyncExternalStore(calendarSets.subscribe,calendarSets.get);
  const [naming,setNaming]=useState<string>();
  const [due,setDue]=useState<DueItem[]>([]);
  const [finished,setFinished]=useState<ReadonlySet<string>>(new Set());
  const [undo,setUndo]=useState<DayTask>();
  const [dialog,showDialog]=useState<Editor>();
  // Der Kalender bleibt neben dem Formular bedienbar: Angefangenes geht beim Klick auf einen anderen Termin nicht verloren
  const dirty=useRef(false);
  const setDialog=(next: Editor | undefined)=>{
    if(next && dirty.current){ showToast("Save or cancel this event first."); return; }
    if(!next) dirty.current=false;
    showDialog(next);
  };
  const [notice,showToast]=useState<string>();
  const [sel,setSel]=useState<string>();
  // Der eben angelegte Termin: auswählen, sobald er geladen ist. Das Raster rollt dann zu ihm.
  const [fresh,setFresh]=useState<{title:string;startMs:number}>();
  const [moving,setMoving]=useState(false);
  const [draft,setDraft]=useState<Draft>();
  const notesPending = useRef(false);
  const readOnly = useSyncExternalStore(client.subscribe, () => client.getState().status.state === "readonly");
  const notesEnabled = !readOnly && commandVisible("calls");
  const openNotes = async (event: CalendarEvent) => {
    if (notesPending.current || !notesEnabled) return;
    notesPending.current = true;
    try {
      const notes = await client.calls<{ id: string } | undefined>({
        op: "eventNotes", eventID: event.id, startMs: event.startMs, title: event.title,
      });
      if (!notes) throw new Error("Restore the meeting notes from Trash to open them.");
      if (body.current) {
        // Calendar can remain mounted while viewing a call. Close its modal before leaving.
        setDialog(undefined);
        onNavigate({ name: "call", id: notes.id });
      }
    } finally { notesPending.current = false; }
  };
  const count = s.calendars.length + s.writable.length;
  const hasLocal=s.writable.some(c=>c.id===LOCAL_CALENDAR.id&&!c.readOnly);
  const external=count-Number(hasLocal);
  const canWrite=s.writable.some(c=>!c.readOnly);
  const create=(extra:Editor={})=>setDialog({...(day!==today?{defaultStart:atMinutes(day,540)}:{}),...extra});
  useCreateIntent("event",()=>{if(canWrite) create();},s.loaded);
  useEffect(()=>{
    if(!showTasks) return;
    let active=true;
    setTaskError(false);
    void client.agents<Task[]>({op:"calendarTasks"}).then(rows=>{if(active)setTasks(rows);},()=>{if(active)setTaskError(true);});
    return ()=>{active=false;};
  },[client,showTasks,reload]);
  // Neu holen wie Home: jede Minute und wenn sich Titel im Workspace ändern (Aufgabe angelegt, umbenannt).
  const titles=useSyncExternalStore(client.subscribe,()=>client.getState().titles);
  useEffect(()=>{
    if(!dueOn || view==="year") {setDue([]);return;}
    let active=true;
    // Zwei Fenster, damit altes Überfälliges die Tage im Blick nicht verdrängt (dueItems liefert höchstens 50).
    const parts=[client.dueItems(from,to-1)];
    if(today>=from && today<to) parts.push(client.dueItems(nextDay(today,-366),today-1));
    void Promise.all(parts).then(rows=>{if(active)setDue(rows.flat());},()=>{if(active)setDue([]);});
    return ()=>{active=false;};
  },[client,dueOn,from,to,today,view,reload,now,titles]);
  const dayTasks=useMemo(()=>tasksByDay(due.filter(t=>!finished.has(t.rowID)),today),[due,finished,today]);
  const finish=(t:DayTask)=>{
    setFinished(previous=>new Set(previous).add(t.rowID));
    void client.completeDue(t.rowID).then(marked=>{
      if(!marked) throw new Error("This list has no status or checkbox to mark it done.");
      setUndo(t);showToast("Task done.");refresh(n=>n+1);
    }).catch((error:unknown)=>{
      setFinished(previous=>{const next=new Set(previous);next.delete(t.rowID);return next;});
      showToast(error instanceof Error?error.message:"Could not mark the task done.");
    });
  };
  const reopen=(t:DayTask)=>{
    setUndo(undefined);showToast(undefined);
    void client.command({op:"undo"}).then(()=>{
      setFinished(previous=>{const next=new Set(previous);next.delete(t.rowID);return next;});
      refresh(n=>n+1);
    },()=>showToast("Could not undo."));
  };
  const hidden = useSyncExternalStore(hiddenCalendarIDs.subscribe, hiddenCalendarIDs.get);
  const choices: CalendarPick[] = useMemo(() => [...s.writable, ...s.calendars].map(({ id, name }) => ({ id, name })), [s.writable, s.calendars]);
  const included = useMemo(() => choices.filter((c) => !hidden.includes(derivedID("visible-calendar", c.id))), [choices, hidden]);
  const only = included.length === 1 ? included[0] : undefined;
  const toggle = (id: string) => {
    const key = derivedID("visible-calendar", id);
    hiddenCalendarIDs.set(hidden.includes(key) ? hidden.filter((x) => x !== key) : [...hidden, key]);
  };
  // Kalender-Sets (BusyCal: Smart Filter): die Auswahl der Kalender unter einem Namen, umschalten mit Alt+1–9.
  const sameSet=(a:readonly string[])=>a.length===hidden.length && a.every(k=>hidden.includes(k));
  const saveSet=()=>{
    const name=naming?.trim();
    setNaming(undefined);
    if(!name) return;
    calendarSets.set([...sets.filter(x=>x.name!==name),{name,hidden:[...hidden]}].slice(-9));
  };
  // Seiten mit Datum aus gewählten Datenbanken (Elija, 24.12.2026). Sie belegen keine Zeit (`free`) und lassen sich
  // hier nicht ändern: ein Klick öffnet die Seite.
  const pageSources=useSyncExternalStore(calendarPageSources.subscribe,calendarPageSources.get);
  const [sources,setSources]=useState<DatedSource[]>([]);
  const [pages,setPages]=useState<DatedPage[]>([]);
  useEffect(()=>{
    let active=true;
    void client.datedSources().then(rows=>{if(active)setSources(rows);},()=>undefined);
    return ()=>{active=false;};
  },[client,titles,panel]);
  useEffect(()=>{
    if(!pageSources.length) {setPages([]);return;}
    let active=true;
    void client.datedPages(from,to,pageSources).then(rows=>{if(active)setPages(rows);},()=>{if(active)setPages([]);});
    return ()=>{active=false;};
  },[client,pageSources,from,to,titles,reload]);
  const pageEvents=useMemo(()=>pages.map((p):CalendarEvent=>({id:PAGE_EVENT+p.rowID,title:p.title,startMs:p.startMs,endMs:p.endMs,allDay:p.allDay,
    free:true,calendar:p.databaseTitle,calendarID:PAGE_CALENDAR+p.databaseID})),[pages]);
  const visible=useMemo(()=>{
    const q=query.trim().toLowerCase();
    const own=events.filter(e=>e.startMs<to && e.endMs>from && (included.length===choices.length || included.some(c=>inCalendar(e,c))) &&
      (!q || matchesEvent(e,q)));
    const extra=pageEvents.filter(e=>!q || matchesEvent(e,q));
    return extra.length ? [...own,...extra].sort((a,b)=>a.startMs-b.startMs||a.title.localeCompare(b.title)) : own;
  },[events,from,to,query,included,choices,pageEvents]);
  useEffect(()=>{
    const made=fresh && visible.find(e=>e.title===fresh.title && e.startMs===fresh.startMs);
    if(made) {setSel(eventKey(made));setFresh(undefined);}
  },[fresh,visible]);
  const current = sel ? visible.find(e => eventKey(e) === sel) : undefined;
  // A refresh changes the occurrence reference. Never apply a draft to a newer revision.
  const preview = draft && draft.event === current ? draft : undefined;
  const canWriteTo = (id:string)=>!readOnly && s.writable.some(c=>c.id===id&&!c.readOnly);
  const canMove = (event:CalendarEvent)=>movable(event,canWriteTo);
  const canNudge = !!current && canMove(current);
  const go=(d:number,v:View)=>{
    setDraft(undefined);
    setDay(d);setSel(undefined);
    if(v!==view){setView(v);calendarViewPref.set(v);}
  };
  const pick=(event:CalendarEvent)=>{
    if(event.id.startsWith(PAGE_EVENT)) {onNavigate({name:"page",id:event.id.slice(PAGE_EVENT.length)});return;}
    setDraft(undefined);
    setSel(eventKey(event));
    setDialog({event,readOnly:!event.ref || !!event.locked || !s.writable.some(c=>c.id===event.calendarID&&!c.readOnly)});
  };
  const [wanted,setWanted]=useState(eventID);
  useEffect(()=>{if(eventID) setWanted(eventID);},[eventID]);
  const own=!!wanted?.startsWith("workspace:");
  // Based-Termine kennt der Workspace zu jedem Datum; verbundene Kalender nur im geladenen Zeitraum.
  const remoteLoaded=useSyncExternalStore(caldavStore().subscribe,()=>caldavStore().getState().loaded);
  const settled=own?hasLocal||readOnly:s.loaded&&!s.loading&&remoteLoaded;
  useEffect(()=>{
    if(!wanted || !settled) return;
    let active=true;
    void (own?client.agents<CalendarEvent|null>({op:"calendarEvent",id:wanted}):Promise.resolve(s.events.find(e=>e.id===wanted))).catch(()=>undefined).then(event=>{
      if(!active) return;
      setWanted(undefined);
      onSettle?.({name:"calendar"});
      if(!event) {showToast("This event is no longer on your calendar.");return;}
      go(startOfDay(event.startMs),view==="year"?"day":view);
      pick(event);
    });
    return ()=>{active=false;};
  },[wanted,settled]);
  // Ziehen, Tasten und Duplizieren: Based-Termine mit Undo, verbundene Kalender über den Server (mit der gesehenen Fassung).
  const move=async(item:CalendarEvent,a:number,b:number,copy=false)=>{
    if(moving || !canMove(item) || b<=a) return;
    setMoving(true);
    setDraft(undefined);
    try {
      const local=item.calendarID===LOCAL_CALENDAR.id;
      const {title,allDay,location="",notes="",url="",free=false}=item;
      if(copy && local) await changeEventUndoable(client,{kind:"create",fields:{title,allDay,startMs:a,endMs:b,location,notes,url,free,taskID:"",zone:item.zone??deviceZone(),...(typeof item.remind==="number"?{remind:item.remind}:{})}},"Event duplicated",true);
      else if(copy) await caldavStore().run("calendar_create_event",{title,location,notes,url,free,calendar:item.calendarID??"",...remoteTimes(allDay,a,b)});
      else if(local) await changeEventUndoable(client,changeTime(item,a,b),item.seriesID?"Occurrence moved":"Event moved");
      else {
        const put=(x:number,y:number,seen?:string)=>caldavStore().run("calendar_update_event",{id:item.ref!,...remoteTimes(allDay,x,y),...(seen?{ifVersion:seen}:{})});
        await put(a,b,item.etag);
        // Zurück gehen nur die Zeiten; was am Termin inzwischen sonst geändert wurde, bleibt.
        offerUndo(undefined,()=>put(item.startMs,item.endMs).finally(()=>refresh(n=>n+1)),{label:"Event moved",redo:()=>put(a,b).finally(()=>refresh(n=>n+1))});
      }
      if (a < from || a >= to) go(startOfDay(a), view);
      if(copy) {setFresh({title,startMs:a});showToast("Event duplicated.");}
      else if(!local) showToast("Event moved.");
      refresh(n=>n+1);
    } catch (error) {showToast(error instanceof Error?error.message:"Could not move event");refresh(n=>n+1);}
    finally {setMoving(false);}
  };
  // Löschen mit ⌫ oder Entf: Based-Termine sofort und mit Undo (eine Wiederholung nur dieses Vorkommen). Verbundene
  // Kalender haben keinen Rückweg, dort öffnet die Taste den Termin, wo „Delete“ nachfragt.
  const removeSelected=()=>{
    if(!current || moving) return;
    if(current.calendarID!==LOCAL_CALENDAR.id || !current.ref || !canWriteTo(LOCAL_CALENDAR.id)) {pick(current);return;}
    setDraft(undefined);
    void changeEventUndoable(client,{kind:"delete",ref:current.ref,...(current.seriesID?{scope:"occurrence" as const}:{})},current.seriesID?"Occurrence deleted":"Event deleted")
      .then(()=>{setSel(undefined);refresh(n=>n+1);},(error:unknown)=>showToast(error instanceof Error?error.message:"Could not delete the event."));
  };
  const removeRef=useRef(removeSelected);
  removeRef.current=removeSelected;
  const conflicts=useMemo(()=>clashes(events),[events]);
  const nextSlot=useMemo(()=>{
    if(incomplete || !canWrite || !included.length || query || !["day","week","list"].includes(view) || nextDay(offerStart,7)<=today) return;
    return availableSlots(events,offerStart,30,9,18,7,now,false).find(slot=>slot.startMs>=from && slot.startMs<to);
  },[events,now,from,to,offerStart,today,canWrite,included.length,query,incomplete,view]);
  const touch=useRef<{x:number;y:number}|undefined>(undefined);
  const paneActive=useContext(ActivePane);
  const body = useRef<HTMLDivElement>(null);
  const stepEvent = (direction: 1 | -1) => {
    if (!visible.length) return;
    setDraft(undefined);
    // A held key may advance several times before React commits the next frame.
    setSel(previous => {
      const event = adjacentEvent(visible, previous, direction);
      return event ? eventKey(event) : previous;
    });
    // A focused button must not intercept Enter after the selection has moved.
    body.current?.focus({ preventScroll: true });
  };
  const apply = () => {
    if (preview && canNudge) void move(preview.event, preview.startMs, preview.endMs);
  };
  // Handle grid arrows before the shell tries to move focus to a nearby button.
  // The fallback on window covers a newly opened calendar with no focused control.
  const arrow = (event: KeyboardEvent) => {
    if (!paneActive || dialog || panel || event.defaultPrevented || event.isComposing ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      go(shift(day, view, event.key === "ArrowRight" ? 1 : -1, span), view);
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && visible.length && view !== "year") {
      event.preventDefault();
      stepEvent(event.key === "ArrowDown" ? 1 : -1);
    }
  };
  // Bind the new range before it is painted so the first key sees the displayed events.
  useLayoutEffect(()=>{
    if(!paneActive) return;
    const on=(e:KeyboardEvent)=>{
      if(e.isComposing || e.defaultPrevented || dialog || panel) return;
      const typing=ownsPlainKeys(e.target) || !!document.querySelector("dialog[open], [role=dialog]");
      // Wie BusyCal: ⌘D dupliziert den gewählten Termin, ⌘⌥Pfeil blättert um einen Tag (Woche) bzw. eine Woche (Monat).
      // Alt+Pfeil allein gehört dem Verlauf (shell/historyGestures.ts).
      if((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==="d" && current && !typing && canMove(current)) {
        e.preventDefault();
        if(!e.repeat) void move(current,current.startMs,current.endMs,true);
        return;
      }
      if(e.altKey && (e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key==="ArrowLeft" || e.key==="ArrowRight") && !typing && (view==="week" || view==="month")) {
        e.preventDefault();
        go(nudgeView(day,view,e.key==="ArrowRight"?1:-1,span),view);
        return;
      }
      // Wie BusyCal (⌘1–5 für die Ansichten): hier 1–5 ohne Zusatztaste, weil ⌘1–9 im Browser die Tabs wechselt.
      // Die Kalender-Sets liegen deshalb auf Alt+1–9, Alt+0 zeigt alle. `code` statt `key`: Alt+Ziffer tippt am Mac ein Zeichen.
      const digit=/^Digit([0-9])$/.exec(e.code)?.[1];
      if(digit!==undefined && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && !typing) {
        if(digit==="0") hiddenCalendarIDs.set([]);
        else if(sets[+digit-1]) hiddenCalendarIDs.set([...sets[+digit-1]!.hidden]);
        else return;
        e.preventDefault();
        return;
      }
      if(e.metaKey || e.ctrlKey || e.altKey) return;
      if(search && (e.target as HTMLElement)?.closest?.(".cal-controls-search")){
        if(e.key==="Escape"){setSearch(false);setQuery("");body.current?.focus();e.preventDefault();}
        else if(e.key==="Enter" && visible[0]){e.preventDefault();pick(visible[0]);}
        else if((e.key==="ArrowDown" || e.key==="ArrowUp") && view!=="year"){e.preventDefault();stepEvent(e.key==="ArrowDown"?1:-1);}
        return;
      }
      if(ownsPlainKeys(e.target) || document.querySelector("dialog[open], [role=dialog]")) return;
      const k=e.key.toLowerCase();
      const target = e.target as HTMLElement;
      // Keep arrow navigation in the sidebar, view selector and form controls native.
      // Nach dem Öffnen steht der Fokus auf der Hälfte selbst, nicht auf body: auch dort blättern die Pfeile.
      const onGrid = idleFocus(target) || target === body.current ||
        (!!body.current?.contains(target) && !!target.closest(".cal-scroll,.cal-month,.cal-list,.cal-year") &&
          !target.closest("button,input,select,a,[role=button]"));
      if (onGrid && e.shiftKey && k.startsWith("arrow") && current && canNudge && !moving) {
        e.preventDefault();
        setDraft(previous => {
          const start = previous?.event === current ? previous.startMs : current.startMs;
          const change = nudgeEvent(current, start, e.key);
          if (!change) return previous;
          return change.startMs === current.startMs ? undefined : { event: current, ...change };
        });
        return;
      }
      if (preview && k === "escape") { e.preventDefault(); setDraft(undefined); return; }
      if (onGrid && !e.shiftKey && (k === "home" || k === "end") && visible.length && view !== "year") {
        e.preventDefault();
        setSel(eventKey(k === "home" ? visible[0]! : visible.at(-1)!));
        setDraft(undefined);
        body.current?.focus({ preventScroll: true });
        return;
      }
      if (onGrid && k.startsWith("arrow")) { arrow(e); return; }
      // Shift+Buchstabe steht nirgends und schaltet nichts um; mit Feststelltaste ist shiftKey aus.
      if (e.shiftKey && /^[a-z]$/.test(k)) return;
      const mode=views.find(v=>v[0]===k);
      if(mode) go(day,mode);
      else if(/^[1-5]$/.test(k) && !e.shiftKey) go(day,views[+k-1]!);
      // Wie BusyCal (⌘⌥+ / ⌘⌥−): mehr oder weniger Tage in der Woche bzw. Wochen im Monat.
      else if((k==="+" || k==="=" || k==="-") && (view==="week" || view==="month")) resize(k==="-"?-1:1);
      else if(k==="h") calendarWeekends.set(!weekends);
      else if(k==="q" && canWrite) {setSearch(false);setQuery("");setQuick(true);}
      else if((k==="j" || k==="k") && visible.length && view!=="year"){
        stepEvent(k==="j"?1:-1);
      } else if (k === "enter" && current && onGrid) {
        if (e.repeat || moving) { e.preventDefault();return; }
        if (preview && e.shiftKey) { e.preventDefault();return; }
        if (preview) apply();
        else if (e.shiftKey && notesEnabled) void openNotes(current).catch(error =>
          showToast(error instanceof Error ? error.message : "Could not open meeting notes."));
        else if (!e.shiftKey) pick(current);
        else return;
      }
      else if(k==="escape" && search) {setSearch(false);setQuery("");}
      else if(k==="escape" && quick) setQuick(false);
      else if(k==="escape") {setDraft(undefined);setSel(undefined);}
      else if(k==="[" || k==="]" || k==="pageup" || k==="pagedown") go(shift(day,view,k==="]"||k==="pagedown"?1:-1,span),view);
      else if(k==="t") go(today,view);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown",on);
    return ()=>window.removeEventListener("keydown",on);
  });
  // App.tsx hält ⌫ am Fenster an (kein Zurück im Verlauf): die Löschtaste hört deshalb am document.
  useEffect(()=>{
    if(!paneActive) return;
    const on=(e:KeyboardEvent)=>{
      if((e.key!=="Backspace" && e.key!=="Delete") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return;
      if(dialog || panel || !sel || ownsPlainKeys(e.target) || document.querySelector("dialog[open], [role=dialog]")) return;
      e.preventDefault();
      removeRef.current();
    };
    document.addEventListener("keydown",on);
    return ()=>document.removeEventListener("keydown",on);
  },[paneActive,dialog,panel,sel]);
  // Ohne verbundenen Kalender führt „Connect a calendar“ direkt zu dem, was einen Kalender verbindet (Abnahme K2,
  // 22.12.2026), nicht zur ganzen Liste der Verbindungen.
  const settings=()=>{ if(external===0) connectIntent.set("part:calendar"); onNavigate({name:"settings",page:"my-connections"}); };
  const unit=view==="list"?"week":view==="week"&&daysShown?daysShown+" days":view==="month"&&weeksShown?(weeksShown===1?"week":weeksShown+" weeks"):view;
  const title=titleFor(view,day,from,to,weeksShown);
  return <div className="content cal-planner" data-testid="calendar-screen">
    <AreaKeys testID="calendar-keys" hints={[{keys:"1–5",label:"view"},{keys:ACTION_KEYS.search,label:"search"},{keys:"J / K",label:"move"},{keys:"Enter",label:preview?"apply":"open"},...(current && notesEnabled && !preview?[{keys:"Shift+Enter",label:"notes"}]:[]),...(canNudge?[{keys:"Shift+Arrows",label:"move event"}]:[]),{keys:"N",label:"new event"},...(canWrite?[{keys:"Q",label:"quick entry"}]:[]),...(canNudge?[{keys:"Mod+D",label:"duplicate"}]:[]),...(view==="week"||view==="month"?[{keys:"Mod+Alt+ArrowLeft / Mod+Alt+ArrowRight",label:view==="week"?"one day":"one week"}]:[]),...(sets.length?[{keys:"Alt+1–9",label:"set"}]:[]),{keys:"[ / ]",label:unit},{keys:"T",label:"today"}]} />
    <AreaSidebar label="Calendar">
      <MiniMonth day={day} first={first} now={now} onSelect={d=>go(d,view==="year" || view==="month"?"day":view)} />
        <AreaSection label="Calendars">
          <BasedNavRow label="All calendars" icon={<Icon name="calendar" size={16} />} current={included.length === choices.length} onClick={() => hiddenCalendarIDs.set([])} testID="calendar-all" />
          {choices.map((c) => <div key={c.id} className="calendar-source"><BasedCheck label={c.name} checked={included.includes(c)} onChange={() => toggle(c.id)} /></div>)}
        </AreaSection>
        {choices.length>1 ? <AreaSection label="Sets">
          {sets.map(x=><BasedNavRow key={x.name} label={x.name} icon={<Icon name="calendar" size={16} />} current={sameSet(x.hidden)}
            onClick={()=>hiddenCalendarIDs.set([...x.hidden])} testID="calendar-set" />)}
          {naming!==undefined ? <div className="cal-set-name" onKeyDown={e=>{ if(e.key==="Enter"){e.preventDefault();saveSet();} else if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setNaming(undefined);} }}>
            <BasedField label="Name of the set" value={naming} onChange={setNaming} placeholder="Work, Family…" autoFocus />
            <BasedButton label="Save" variant="secondary" keys="Enter" disabled={!naming.trim()} onClick={saveSet} />
          </div> : sets.some(x=>sameSet(x.hidden)) ?
            <BasedNavRow label="Remove this set" icon={<Icon name="close" size={16} />} onClick={()=>calendarSets.set(sets.filter(x=>!sameSet(x.hidden)))} testID="calendar-set-remove" /> :
            sets.length<9 ? <BasedNavRow label="Save selection as set" icon={<Icon name="plus" size={16} />} onClick={()=>setNaming("")} testID="calendar-set-save" /> : null}
        </AreaSection> : null}
        {commandVisible("calls") ? <AreaSection label="Meetings">
          <BasedNavRow label="Meetings" icon={<Icon name="phone" size={16} />} onClick={() => onNavigate({ name: "meetings" })} testID="calendar-nav-meetings" />
          <BasedNavRow label="Calls" icon={<Icon name="phone" size={16} />} onClick={() => onNavigate({ name: "calls" })} />
          <BasedNavRow label="Voice notes" icon={<Icon name="mic" size={16} />} onClick={() => onNavigate({ name: "calls", voice: true })} />
        </AreaSection> : null}
        <AreaSection label="Accounts">
          <BasedNavRow label={external === 0 ? "Connect a calendar" : "Manage calendars"} icon={<Icon name={count === 0 ? "plus" : "settings"} size={16} />} onClick={settings} />
        </AreaSection>
      </AreaSidebar>
    <div className="cal-workbench">
      <AreaActions main={canWrite ? { label: "New event", onClick: () => create() } : undefined}
        more={[
          { label: "Share availability…", description: "A booking link, or free times as text", onSelect: () => setPanel("booking"), disabled: loading },
          { label: "Calendars and display…", description: "What is shown, time zone, import and export", onSelect: () => setPanel("filters") },
        ]} />
      <div className="cal-bar">
      <header className="cal-toolbar trash-head">
        <div className="cal-heading trash-title">
          <h2 className="t-label cal-period"><time aria-live="polite">{title}</time></h2>
          <div className="cal-summary"><span className="t-meta" data-testid="calendar-count">{loading ? "Loading…" : count===0 ? "No calendars connected" :
            <>{included.length!==count?included.length+" of "+count+" calendars · ":null}
            {visible.length ? visible.length+(visible.length===1?" event":" events") : <span data-testid="calendar-empty">{query?"No matches":"No events"}</span>}
            {from===today && (view==="week"||view==="list")?" · next "+cells+" days":null}</>}
            </span>
          {nextSlot?<BasedButton variant="ghost" label={"Free "+(startOfDay(nextSlot.startMs)===today?"today":new Date(nextSlot.startMs).toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"}))+" · "+clock(nextSlot.startMs)+"–"+clock(nextSlot.endMs)}
            onClick={()=>create({defaultStart:nextSlot.startMs,defaultEnd:nextSlot.endMs})}/>:null}</div>
        </div>
        <div className="cal-step">
          <BasedIconButton label={"Previous "+unit} tooltip={"Previous "+unit+" ([)"} icon={<Icon name="back" size={16}/>} onClick={()=>go(shift(day,view,-1,span),view)} />
          <BasedButton label="Today" keys="T" variant="ghost" disabled={today===day} onClick={()=>go(today,view)} />
          <BasedIconButton label={"Next "+unit} tooltip={"Next "+unit+" (])"} icon={<Icon name="forward" size={16}/>} onClick={()=>go(shift(day,view,1,span),view)} />
        </div>
      </header>
      <div className="cal-toolbar cal-controls">
        {phone?null:<BasedSwitcher label="Calendar view" value={view} items={modes} onChange={v=>go(day,v as View)} />}
        <div className="cal-actions">
          {/* Am Telefon eine Zeile Bedienung vor dem ersten Termin, die Ansicht steckt in einem Menü. */}
          {phone?<BasedPicker label="Calendar view" brief value={view} options={modes} onChange={v=>go(day,v as View)} />:null}
          {canWrite?<BasedIconButton label="Quick entry" tooltip="Quick entry (Q)" keys="Q" icon={<Icon name="edit" size={16}/>} pressed={quick} testID="calendar-quick-toggle" onClick={()=>{setQuick(!quick);setSearch(false);setQuery("");}} />:null}
          <span data-area-search=""><BasedIconButton label="Search events" tooltip="Search events (/)" keys={ACTION_KEYS.search} icon={<Icon name="search" size={16}/>} pressed={search} onClick={()=>{setSearch(!search);setQuery("");setQuick(false);}} /></span>
          {hasLocal?<BasedIconButton label="Schedule a task" icon={<Icon name="tasks" size={16}/>} pressed={showTasks} onClick={()=>setShowTasks(!showTasks)} />:null}
        </div>
      </div>
      </div>
      {search?<div className="cal-controls-search"><BasedField label="Search visible dates" value={query} onChange={value=>{setQuery(value);setSel(undefined);setDraft(undefined);}} placeholder="Title, guest, location, calendar or link" autoFocus /></div>:null}
      {quick && canWrite?<QuickEntry client={client} calendars={s.writable} preferred={only?.id} now={now} day={day!==today?day:undefined}
        onJump={d=>go(d,view==="year"?"month":view)} onClose={()=>{setQuick(false);body.current?.focus();}}
        onCreated={created=>{ if(created.startMs<from||created.startMs>=to) go(startOfDay(created.startMs),view==="year"?"month":view); setFresh(created); refresh(n=>n+1); }}/>:null}
      {!loading && incomplete && !s.loading?<div className="cal-warning"><span className="t-desc" role={signInError?"alert":undefined}>{signInError??problem?.message??"Some calendars could not be checked."}</span>
        {mailbox?<BasedButton label="Sign in again" variant="ghost" onClick={()=>{setSignInError(undefined);void addGoogleCalendar(mailbox).then(()=>refresh(n=>n+1),(e:unknown)=>{setSignInError(e instanceof Error?e.message:"Google sign-in failed. Try again.");});}} />
          :<BasedButton label="Retry" variant="ghost" onClick={()=>{void calendarStore().refresh(true);void caldavStore().load(true);refresh(n=>n+1);}} />}</div>:null}
      <div className="cal-body" ref={body} tabIndex={-1}
        onKeyDown={e => { if (e.target === e.currentTarget) arrow(e.nativeEvent); }}
        onTouchStart={e=>{
        const t=e.touches[0];
        touch.current=(view==="day" || view==="month" || view==="list") && t && e.touches.length===1 && !showTasks &&
          !(e.target as Element).closest("button,input,select,textarea,a,[role=button]") ? {x:t.clientX,y:t.clientY}:undefined;
      }} onTouchCancel={()=>{touch.current=undefined;}} onTouchEnd={e=>{
        const start=touch.current,end=e.changedTouches[0];touch.current=undefined;
        if(!start || !end || e.touches.length) return;
        const delta=swipeDays(end.clientX-start.x,end.clientY-start.y);
        if(delta) go(shift(day,view,delta,span),view);
      }}>
        {s.loaded && count>0 && !included.length ? <BasedEmpty icon={<Icon name="calendar" />} title="All calendars hidden" description="Your time stays reserved when you hide a calendar." action={{label:"Show all",onClick:()=>hiddenCalendarIDs.set([])}} /> :
          s.loaded && count===0?<BasedEmpty icon={<Icon name="calendar" />} title="No calendars connected" description="Connect a calendar to see events here and on Home." action={{label:"Connect a calendar",onClick:settings}} testID="calendar-empty" />:
          <CalendarGrid weekends={weekends} narrow={!!(dialog || panel) && view !== "day"} {...{loading,day,first,from,now,view,zone,task,go,move,conflicts}} tasks={dayTasks} several={choices.length>1} finish={readOnly?undefined:finish} openTask={t=>onNavigate({name:"page",id:t.rowID})} count={cells} flow={!!weeksShown} movable={canMove} events={visible} selected={sel} writable={canWrite&&!moving} open={pick} edit={setDialog}
            color={id=>id?.startsWith(PAGE_CALENDAR) ? (choices.length+Math.max(0,pageSources.indexOf(id.slice(PAGE_CALENDAR.length))))%5 : Math.max(0,choices.findIndex(c=>c.id===id))%5} />}
        {showTasks && hasLocal && !dialog && !panel ? <aside className="cal-tasks" aria-label="Schedule a task">
          <div className="cal-toolbar"><strong>Open tasks</strong><BasedIconButton label="Close tasks" icon={<Icon name="close" size={16}/>} onClick={()=>setShowTasks(false)}/></div>
          <span className="t-meta">{taskError?"Could not load your tasks.":!tasks?"Loading…":!tasks.length?"No open tasks.":"Choose a task or drag it onto the calendar."}</span>
          {tasks?.map(row=><div key={row.id} draggable className="cal-task" onDragStart={e=>{
            task.current=row;e.dataTransfer.setData("application/x-based-task","schedule");e.dataTransfer.effectAllowed="copyMove";
          }} onDragEnd={()=>{task.current=undefined;}}>
            <BasedNavRow label={row.label} icon={<Icon name="tasks" size={16}/>} onClick={()=>create({scheduleTask:true,defaultTask:row})} />
          </div>)}
          <BasedButton label="Schedule a task" variant="ghost" onClick={()=>create({scheduleTask:true})} />
        </aside>:null}
        {/* Termin, Kalenderwahl und Buchungslink stehen neben dem Kalender, der dabei lesbar bleibt (Elija 22.12.2026). */}
        {dialog || panel ? <aside className="cal-side" aria-label="Calendar details">
        {panel==="filters"?<BasedInlineForm title="Calendars" onClose={()=>setPanel(undefined)}
          actions={<><BasedButton label="Show all" variant="ghost" onClick={()=>hiddenCalendarIDs.set([])}/><BasedButton label="Done" variant="primary" onClick={()=>setPanel(undefined)}/></>}>
          <div className="calendar-transfer">
            <p className="t-desc">Hidden calendars still count toward availability.</p>
            {choices.map(c=><BasedCheck key={c.id} label={c.name+(s.writable.some(w=>w.id===c.id&&!w.readOnly)?"":" · Read only")} checked={included.includes(c)} onChange={()=>toggle(c.id)}/>)}
            <BasedCheck label="Start the week on the selected day" checked={rolling} onChange={v=>calendarRolling.set(v)}/>
            <BasedCheck label="Show weekends in the week" checked={weekends} onChange={v=>calendarWeekends.set(v)}/>
            <BasedPicker label="Week view shows" value={String(daysShown)} options={[{id:"0",label:"One week"},...[2,3,4,5,7,10,14].map(n=>({id:String(n),label:n+" days"}))]} onChange={id=>calendarDays.set(+id)} />
            <BasedPicker label="Month view shows" value={String(weeksShown)} options={[{id:"0",label:"One month"},...[1,2,3,4,6,8,12].map(n=>({id:String(n),label:n===1?"1 week":n+" weeks"}))]} onChange={id=>calendarWeeks.set(+id)} />
            {sources.length ? <p className="t-desc">Pages from databases, on their date. A click opens the page.</p> : null}
            {sources.map(x=><BasedCheck key={x.databaseID} label={x.title} description={"By “"+x.property+"”"} checked={pageSources.includes(x.databaseID)}
              onChange={on=>calendarPageSources.set(on?[...pageSources.filter(id=>id!==x.databaseID),x.databaseID].slice(-50):pageSources.filter(id=>id!==x.databaseID))}/>)}
            <BasedCheck label="Show tasks on their due date" description="Overdue tasks move to today until they are done." checked={dueOn} onChange={v=>calendarDueTasks.set(v)}/>
            <BasedPicker label="Remind me before events" value={String(remind)} options={[{id:"-1",label:"Off"},{id:"0",label:"At the start"},...[5,10,15,30,60].map(n=>({id:String(n),label:n+" minutes before"}))]}
              onChange={id=>{calendarRemind.set(+id); if(+id>=0 && typeof Notification!=="undefined" && Notification.permission==="default") void Notification.requestPermission().catch(()=>undefined);}} />
            <BasedPicker label="Second time zone" value={zone||"off"} options={[{id:"off",label:"Off"},...zoneChoices.map(id=>({id,label:id.replaceAll("_"," ")}))]} onChange={id=>calendarExtraZone.set(id==="off"?"":id)} />
            <BasedButton label="Import & export" onClick={()=>setPanel("files")} />
            <BasedButton label={external?"Manage calendars":"Connect a calendar"} onClick={()=>{setPanel(undefined);settings();}}/>
            {commandVisible("calls")?<BasedButton label="Meetings" variant="ghost" onClick={()=>onNavigate({name:"meetings"})} />:null}
          </div>
        </BasedInlineForm>:null}
        {panel==="files"?<CalendarFiles client={client} visible={visible} year={new Date(day).getFullYear()} writable={hasLocal}
          close={msg=>{setPanel(undefined);if(msg){showToast(msg);refresh(n=>n+1);}}}/>:null}
        {panel==="booking"?<BookingDialog events={events} fromMs={offerStart} incomplete={incomplete} onClose={()=>setPanel(undefined)}/>:null}
        {dialog?<EventDialog client={client} onMeetingNotes={dialog.event && notesEnabled ? () => openNotes(dialog.event!) : undefined} {...dialog} dirty={dirty} key={JSON.stringify([dialog.event?.id,dialog.defaultStart,dialog.scheduleTask,dialog.defaultTask?.id])} preferred={dialog.scheduleTask?LOCAL_CALENDAR.id:only?.id} calendars={s.writable} onClose={(m,created)=>{
          setDialog(undefined);
          if(created) { if(created.startMs<from||created.startMs>=to) go(startOfDay(created.startMs),view); setFresh(created); }
          if(m){showToast(m);refresh(n=>n+1);}
        }}/>:null}
        </aside>:null}
      </div>
      {current && !dialog && !panel && <section className="cal-selected" aria-label="Selected event">
        <div className="cal-selected-info" aria-live="polite" aria-atomic>
          <strong>{current.title}</strong>
          <span className="t-desc">{preview ? "Move to " + when({...current, ...preview}) : when(current)}</span>
        </div>
        {preview ? <div className="event-strip">
          <BasedButton label="Cancel" keys="Escape" variant="ghost" onClick={()=>{setDraft(undefined);body.current?.focus();}} />
          <BasedButton label={current.seriesID ? "Move occurrence" : "Move event"} keys="Enter" disabled={moving} onClick={apply} />
        </div> : <>
          <EventActions value={current.url ?? ""} location={current.location} notes={current.notes}
            onMeetingNotes={notesEnabled ? () => openNotes(current) : undefined} />
          {canWriteTo(current.calendarID??"") && current.ref ? <BasedButton label="Delete" keys="Backspace" variant="ghost" onClick={removeSelected} /> : null}
          <BasedButton label="Open" keys="Enter" onClick={() => pick(current)} />
        </>}
      </section>}
    </div>
    <BasedToast open={notice!==undefined} onClose={()=>{showToast(undefined);setUndo(undefined);}} testID="calendar-toast"
      action={undo && notice==="Task done."?<BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={()=>reopen(undo)} />:undefined}>{notice??""}</BasedToast>
  </div>;
}
