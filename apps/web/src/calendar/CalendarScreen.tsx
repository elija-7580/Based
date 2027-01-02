// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { connectIntent } from "../connections/intent.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, useContext, useRef, type ReactNode } from "react";
import { keepSame, onTitles } from "../shell/shellState.js";
import type { StoreClient } from "../worker/client.js";
import { deviceZone, LOCAL_CALENDAR, type CalDavProblem, type CalendarEvent } from "@based/brain/calendar";
import { calendarViewPref, calendarExtraZone, calendarRolling, calendarDays, calendarWeeks, calendarWeekends, calendarWorkHours, calendarZoom, ZOOM_MAX, ZOOM_MIN, calendarPageSources, calendarDueTasks, calendarRemind, calendarSets, hiddenCalendarIDs, knownCalendars, weekStartPref } from "../shell/storage.js";
import { weekStartForLocale } from "@based/core";
import { CalendarFiles } from "./CalendarFiles.js";
import { BookingDialog } from "./BookingDialog.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { BasedCheck, BasedInlineForm, BasedButton, BasedEmpty, BasedField, BasedIconButton, BasedPicker, BasedSwitcher, BasedNavRow, BasedToast } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { commandVisible } from "../shell/beta.js";
import { ActivePane, AreaPlace, AreaSection, AreaSidebar, useAreaHead } from "../shell/areaSidebar.js";
import type { Route } from "../shell/router.js";
import { useNow } from "../home/hooks.js";
import { calendarStore, type CalendarInfo } from "./store.js";
import { caldavStore } from "./caldav.js";
import { addGoogleCalendar } from "./googleCalendar.js";
import { EventActions, EventDialog } from "./EventDialog.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { idleFocus } from "../shell/idleFocus.js";
import { changeEventUndoable, changeEventsUndoable, offerUndo } from "../shell/pageUndo.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { calendarKey, missingCalendars } from "./known.js";
import { inCalendar, type CalendarPick } from "./view.js";
import { availableSlots } from "./availability.js";
import { ClashLine } from "./ClashLine.js";
import { createdID, isCreated, nudges, type Created, between, deltaOf, deltaText, NO_DELTA, nudgeDelta, shiftBy, type Delta, nudgeEvent, nudgeView, movable, remoteTimes, adjacentStop, matchesEvent, clashes, clock, swipeDays, changeTime, eventKey, when, shiftedEnd, atMinutes, nextDay, gridDays, onDays, range, shift, startOfDay, titleFor, tooTight, views, type View, type Editor, type Task } from "./planner.js";
import { CalendarGrid, MiniMonth } from "./CalendarGrid.js";
import { QuickEntry, useQuickDraft } from "./QuickEntryLine.js";
import type { DatedPage, DatedSource, DueItem } from "@based/brain/home";
import { dueDate, listStops, taskKey, tasksByDay, type DayTask } from "./dayTasks.js";
import { useFinishTasks } from "./finishTasks.js";
import { pickRange } from "../shell/sidebarModel.js";
import { NativeCalendar, NativeCalendarOptions, nativeRange } from "../mobile/NativeCalendar.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import "./planner.css";

const EMPTY: CalendarEvent[] = [];
const NO_TASKS: DayTask[] = [];
const EMPTY_PAUSED: readonly CalendarInfo[] = [];
const NOBODY: ReadonlySet<string> = new Set();
/** Stufen für ⌥+ und ⌥−; am Trackpad und an den Stunden geht es stufenlos. */
const ZOOMS = [ZOOM_MIN, 0.75, 1, 1.25, 1.5, 2, 2.5, ZOOM_MAX];
const hourText = (h:number) => String(h).padStart(2,"0")+":00";
const counted = (n:number) => n+(n===1?" event":" events");
/** Eine Einstellung: links der Name, rechts die Wahl. */
const Option = ({label,children}:{label:string;children:ReactNode}) => <div className="cal-option"><span>{label}</span><span className="cal-option-value">{children}</span></div>;
const countedTasks = (n:number) => n+(n===1?" task":" tasks");
/** Ein Based-Termin noch einmal, zu anderen Zeiten. Aufgabe und Wiederholung bleiben beim Original. */
const copyOf = (item:CalendarEvent,startMs:number,endMs:number) => {
  const {title,allDay,location="",notes="",url="",free=false,zone,remind}=item;
  return {kind:"create" as const,fields:{title,allDay,startMs,endMs,location,notes,url,free,taskID:"",zone:zone??deviceZone(),...(typeof remind==="number"?{remind}:{})}};
};
/**
 * Kopien in verbundenen Kalendern. Zurück heißt: genau die angelegten wieder löschen, aber nur, solange sie noch so
 * dastehen; was jemand daran geändert hat, geht nicht mit ⌘Z verloren.
 */
function remoteCopies(changed:()=>void) {
  const dav=caldavStore();
  let made:{from:CalendarEvent;startMs:number;endMs:number;id:string}[]=[];
  const make=async(from:CalendarEvent,startMs:number,endMs:number)=>{
    const answer=await dav.run("calendar_create_event",{title:from.title,location:from.location??"",notes:from.notes??"",url:from.url??"",free:from.free??false,calendar:from.calendarID??"",...remoteTimes(from.allDay,startMs,endMs)});
    made.push({from,startMs,endMs,id:createdID(from.calendarID??"",answer).id??""});
    return answer;
  };
  const undo=async()=>{
    try {
      for(const m of [...made]) {
        const now=(await dav.eventsBetween(m.startMs,m.endMs)).find(e=>isCreated(e,{title:m.from.title,startMs:m.startMs,calendarID:m.from.calendarID??"",id:m.id}));
        if(!m.id || !now?.ref) throw new Error("This copy could not be found. Delete it in the calendar.");
        if(now.title!==m.from.title || now.startMs!==m.startMs || now.endMs!==m.endMs || (now.notes??"")!==(m.from.notes??"") || (now.location??"")!==(m.from.location??"")) throw new Error("It has changed since.");
        await dav.run("calendar_delete_event",{id:now.ref,...(now.etag?{ifVersion:now.etag}:{})});
        made=made.filter(x=>x!==m);
      }
    } finally {changed();}
  };
  const redo=async()=>{ const again=wanted; try { for(const m of again) if(!made.some(x=>x.from===m.from)) await make(m.from,m.startMs,m.endMs); } finally {changed();} };
  let wanted:typeof made=[];
  /** Erst wenn alle Kopien da sind. */
  const way=()=>{ wanted=[...made]; return {undo,redo}; };
  return {make,way};
}
// Seiten mit Datum stehen als Termine im Raster: Kennung der Seite bzw. ihrer Datenbank hinter diesen Vorsätzen.
const PAGE_EVENT = "page:", PAGE_CALENDAR = "based:pages:";
type Draft = { event: CalendarEvent; startMs: number; endMs: number };
const modes=views.map(id=>({id,label:id.charAt(0).toUpperCase()+id.slice(1)}));
const zoneChoices = ["UTC","Europe/Vienna","Europe/London","Europe/Zurich","America/New_York","America/Chicago","America/Los_Angeles","Asia/Dubai","Asia/Kolkata","Asia/Singapore","Asia/Tokyo","Australia/Sydney"];
export function weekStart(nowMs:number, offset:number) { return nextDay(nowMs,offset*7); }

function useCalendarRange(client:StoreClient, fromMs:number, toMs:number, reload:number, /** Beim Blättern bleibt stehen, was schon da war, bis das Neue kommt. */ keep=false) {
  const store=calendarStore(), dav=caldavStore();
  const s=useSyncExternalStore(store.subscribe,store.getState);
  const remote=useSyncExternalStore(dav.subscribe,dav.getState);
  const revision=useSyncExternalStore(client.subscribe,()=>client.getState().agents?.workspaceCalendarRevision);
  const zone=deviceZone();
  const [result,setResult]=useState<{key:string; events:CalendarEvent[]; failed:boolean; problems:readonly CalDavProblem[]; done:boolean; /** Dieser Zeitraum hat schon einmal ganz geantwortet. */ full:boolean}>();
  const range=JSON.stringify([fromMs,toMs,zone]);
  const key=JSON.stringify([range,revision,reload]);
  /** Was jede Quelle für diesen Zeitraum zuletzt sagte: steht weiter da, bis sie neu geantwortet hat. */
  const last=useRef<{range:string; parts:Map<string,CalendarEvent[]>}>({range:"",parts:new Map()});
  useEffect(()=>{void store.refresh();void dav.load(true);},[store,dav]);
  useEffect(()=>{
    let active=true;
    const missing:CalDavProblem[]=[];
    // CalDAV limits the requested interval. Split large views and merge events spanning a boundary.
    const parts=new Map<string,Promise<CalendarEvent[]>>([
      ["based",client.agents<CalendarEvent[]>({op:"calendarRange",fromMs,toMs,zone})],
      ["links",store.eventsBetween(fromMs,toMs).then(rows=>rows.filter(e=>e.calendarID!==LOCAL_CALENDAR.id))],
    ]);
    if(remote.accounts.length) for(let start=fromMs; start<toMs; start=nextDay(start,91))
      parts.set("server:"+start,dav.rangeBetween(start,Math.min(toMs,nextDay(start,91)),true).then(r=>{missing.push(...r.problems);return r.events;}));
    // Jede Quelle für sich: antwortet der Server nicht, stehen die eigenen Termine trotzdem da.
    const before=last.current.range===range?last.current.parts:new Map<string,CalendarEvent[]>();
    const now=new Map<string,CalendarEvent[]>();
    let failed=false, open=parts.size;
    const show=()=>{
      const map=new Map<string,CalendarEvent>();
      for(const id of parts.keys()) for(const e of now.get(id)??(open?before.get(id):undefined)??[]) map.set(eventKey(e),e);
      const events=Array.from(map.values()).sort((a,b)=>a.startMs-b.startMs||a.title.localeCompare(b.title));
      setResult({key,events,failed,problems:[...missing],done:open===0,full:open===0||before.size>0});
    };
    let own=false;
    for(const [id,part] of parts) void part.then(rows=>{if(Array.isArray(rows)) now.set(id,rows); else failed=true;},()=>{failed=true;}).then(()=>{
      if(!active) return;
      open-=1; own||=id==="based";
      if(open===0) last.current={range,parts:now};
      // Die eigenen Termine warten auf niemanden; Abos und Server kommen Stück für Stück dazu.
      if(open===0 || own) show();
    });
    return ()=>{active=false;};
  },[client,store,dav,remote.accounts,remote.read,s.events,fromMs,toMs,zone,range,key]);
  const current=result?.key===key?result:undefined;
  const broken=!current?.done || current.failed || current.problems.length>0 || !!s.unreadable || s.loading || !s.loaded || !remote.loaded || !!remote.failed || remote.problems.length>0 ||
    s.calendars.some(c=>!c.paused && (!!c.error || !c.fetchedAt));
  // Angehaltenes holt kein „Retry“: es wird genannt und lässt sich fortsetzen.
  const paused=useMemo(()=>s.calendars.filter(c=>c.paused),[s.calendars]);
  const incomplete=broken || paused.length>0;
  // Ein Konto, das der Server nicht lesen kann, nennt seinen Grund (Google: „Sign in again“) statt nur „Retry“.
  const problem=remote.problems[0]??current?.problems[0];
  const mailbox=problem?.signIn?remote.accounts.find(a=>a.id===problem.account)?.mailbox:undefined;
  // Beim Aktualisieren steht derselbe Zeitraum weiter da, bis die neue Antwort kommt.
  const shown=current??(result && (keep || (JSON.parse(result.key) as [string])[0]===range)?result:undefined);
  // Beim Blättern gehören die Termine noch zum Zeitraum davor: Außerhalb davon heißt „nichts da“ nicht „frei“.
  const known=useMemo(()=>{ if(!shown?.full) return undefined; const [a,b]=JSON.parse((JSON.parse(shown.key) as [string])[0]) as [number,number]; return {from:a,to:b}; },[shown]);
  return {s,known,events:shown?.events??EMPTY,// Solange noch jemand antworten kann, heißt „nichts da“ nicht „keine Termine“.
    loading:!shown||!s.loaded||(!!current && !current.done && !current.events.length),checking:!current?.done,incomplete,problem,mailbox,paused:broken?EMPTY_PAUSED:paused};
}

type ClashProps = { client:StoreClient; known:{events:readonly CalendarEvent[];from:number;to:number;ready:boolean}; range:{startMs:number;endMs:number}; event?:CalendarEvent|undefined; whole:boolean;
  shown:(e:CalendarEvent)=>boolean; use:(startMs:number,endMs:number)=>void };
/** Liegt der Tag im geladenen Zeitraum, reicht, was da ist; sonst werden seine Termine geholt. */
function EventClash(p:ClashProps) {
  const from=startOfDay(p.range.startMs), to=nextDay(startOfDay(p.range.endMs-1));
  return p.known.ready && from>=p.known.from && to<=p.known.to ? <ClashLine {...p} events={p.known.events} /> : <ClashElsewhere key={from+":"+to} {...p} from={from} to={to} />;
}
function ClashElsewhere(p:ClashProps&{from:number;to:number}) {
  const {events,checking}=useCalendarRange(p.client,p.from,p.to,0);
  return checking ? null : <ClashLine {...p} events={events} />;
}

export function CalendarScreen({ client, onNavigate, eventID, onSettle }: { client: StoreClient; onNavigate: (r: Route) => void;
  /** Termin aus der Adresse (Meldung, ⌘K, Link): wird gezeigt und geöffnet, danach steht wieder #calendar da. */ eventID?: string | undefined; onSettle?: (r: Route) => void }) {
  const now=useNow(60_000);
  const today=startOfDay(now);
  const phone=useIsPhone();
  const [day,setDay]=useState(today);
  // In der iPhone-App zeichnet SwiftUI den Kalender (mobile/NativeCalendar.tsx). Ein Jahr zeigt dort der Monat von iOS.
  const native=nativeScreens();
  const [pagesShown,setPagesShown]=useState(1);
  const [wantedView,setView]=useState<View>(()=>(calendarViewPref.get()|| (window.innerWidth<620?"day":"week")) as View);
  const view=native && wantedView==="year"?"month":wantedView;
  const rolling=useSyncExternalStore(calendarRolling.subscribe,calendarRolling.get);
  const first=useSyncExternalStore(weekStartPref.subscribe,weekStartPref.get)??weekStartForLocale();
  const zone=useSyncExternalStore(calendarExtraZone.subscribe,calendarExtraZone.get);
  const [reload,refresh]=useState(0);
  const wantedDays=useSyncExternalStore(calendarDays.subscribe,calendarDays.get);
  const weeksShown=useSyncExternalStore(calendarWeeks.subscribe,calendarWeeks.get);
  const weekends=useSyncExternalStore(calendarWeekends.subscribe,calendarWeekends.get);
  // „One week“ in einem schmalen Fenster: sieben Spalten ließen von zwei gleichzeitigen Terminen je einen Buchstaben übrig.
  // Gemessen am ganzen Bereich, nicht am Raster: ein Termin, der daneben aufgeht, soll die Tage nicht wechseln.
  const workbench=useRef<HTMLDivElement>(null);
  const [tight,setTight]=useState(false);
  useLayoutEffect(()=>{
    const el=workbench.current;
    if(!el || phone || native) { setTight(false); return; }
    const measure=()=>setTight(el.clientWidth>0 && tooTight(el.clientWidth,weekends?7:5,parseFloat(getComputedStyle(document.documentElement).fontSize)||16));
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[phone,native,weekends]);
  const daysShown=wantedDays || (tight?3:0);
  const span=useMemo(()=>({days:daysShown,weeks:weeksShown}),[daysShown,weeksShown]);
  const work=useSyncExternalStore(calendarWorkHours.subscribe,calendarWorkHours.get);
  const zoom=useSyncExternalStore(calendarZoom.subscribe,calendarZoom.get);
  // Ein Schritt mehr oder weniger: Woche 2 bis 14 Tage (7 = „One week“), Monat 1 bis 12 Wochen (aus „One month“ heraus von 6 an).
  const resize=(step:1|-1)=>{
    if(view==="week") { const n=Math.min(14,Math.max(2,(daysShown||7)+step)); calendarDays.set(n===7?0:n); }
    else { const n=Math.min(12,Math.max(1,(weeksShown||6)+step)); calendarWeeks.set(n); }
  };
  const [query,setQuery]=useState("");
  const [search,setSearch]=useState(false);
  const drawn=range(day,view,first,rolling,native?{}:span);
  const {from,to}=native?nativeRange(day,view,first,drawn,pagesShown,search):drawn;
  const cells=view==="day"?1:view==="month"?7*(weeksShown||6):view==="week"?daysShown||7:7;
  const offerStart=view==="week"||view==="list"?from:day;
  const {s,known:answered,events,loading,checking,incomplete,problem,mailbox,paused}=useCalendarRange(client,from,Math.max(to,nextDay(offerStart,7)),reload,native);
  const [signInError,setSignInError]=useState<string>();
  const [panel,setPanel]=useState<"filters"|"booking"|"files">();
  const [tasks,setTasks]=useState<Task[]>();
  const [showTasks,setShowTasks]=useState(false);
  const [taskError,setTaskError]=useState(false);
  const task=useRef<Task | undefined>(undefined);
  const [quick,setQuick]=useState(false);
  // Wie BusyCal: fällige Aufgaben stehen an ihrem Tag, Überfälliges wandert auf heute. Abhaken geht im Raster.
  const dueOn=useSyncExternalStore(calendarDueTasks.subscribe,calendarDueTasks.get);
  const remind=useSyncExternalStore(calendarRemind.subscribe,calendarRemind.get);
  const sets=useSyncExternalStore(calendarSets.subscribe,calendarSets.get);
  const [naming,setNaming]=useState<string>();
  const [due,setDue]=useState<DueItem[]>([]);
  const [dialog,showDialog]=useState<Editor>();
  // Der Kalender bleibt neben dem Formular bedienbar: Angefangenes geht beim Klick auf einen anderen Termin nicht verloren
  const dirty=useRef(false);
  const setDialog=(next: Editor | undefined)=>{
    if(next && dirty.current){ showToast("Save or cancel this event first."); return; }
    if(!next) dirty.current=false;
    showDialog(next);
  };
  const [notice,showToast]=useState<string>();
  const [sel,setCursor]=useState<string>();
  // Mehrere Termine auf einmal. `sel` ist die Stelle, an der die Tasten stehen; wer sie neu setzt, hebt die Auswahl auf.
  const [group,setGroup]=useState<ReadonlySet<string>>(NOBODY);
  const [shiftAll,setShiftAll]=useState<Delta>();
  // Aufgaben in der Liste, eigene Auswahl: ⌫ und ⌘D gelten nur Terminen, E nur Aufgaben. Es ist immer nur eine von beiden gesetzt.
  const [picked,setPicked]=useState<ReadonlySet<string>>(NOBODY);
  const setSel=(key:string|undefined)=>{setGroup(NOBODY);setPicked(NOBODY);setShiftAll(undefined);setCursor(key);};
  // Der eben angelegte Termin: auswählen, sobald er geladen ist. Das Raster rollt dann zu ihm.
  const [fresh,setFresh]=useState<Created>();
  const quickDraft=useQuickDraft();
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
        // Die Antwort kann spät kommen: was inzwischen im Formular angefangen wurde, bleibt offen.
        if (dirty.current) { showToast("Save or cancel this event first, then open the meeting notes."); return; }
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
  const { finish: finishTasks, asking: askTasks, finished, count: justDone, undo: undoTasks, close: closeDone } = useFinishTasks(client,()=>refresh(n=>n+1),showToast);
  // Neu holen wie Home: jede Minute und wenn sich Titel im Workspace ändern (Aufgabe angelegt, umbenannt).
  // Neue Titel laden nur nach (onTitles); neu gezeichnet wird erst, wenn sich im Kalender etwas ändert.
  useEffect(()=>{
    if(!dueOn || view==="year") {setDue([]);return;}
    let round=0;
    // Ohne Grenze: Der Schnitt nähme die späteren Tage weg, und „Alle erledigen“ meint wirklich alle.
    const load=()=>{
      const mine=++round, settle=askTasks(), parts=[client.dueItems(from,to-1)];
      if(today>=from && today<to) parts.push(client.dueItems(nextDay(today,-366),today-1));
      void Promise.all(parts).then(rows=>{if(mine===round){setDue(keepSame(rows.flat()));settle();}},()=>{if(mine===round)setDue([]);});
    };
    load();
    const off=onTitles(client,load);
    return ()=>{round=-1;off();};
  },[client,dueOn,from,to,today,view,reload,now]);
  const dayTasks=useMemo(()=>tasksByDay(due.filter(t=>!finished.has(t.rowID)),today),[due,finished,today]);
  const hidden = useSyncExternalStore(hiddenCalendarIDs.subscribe, hiddenCalendarIDs.get);
  const choices: CalendarPick[] = useMemo(() => [...s.writable, ...s.calendars].map(({ id, name }) => ({ id, name })), [s.writable, s.calendars]);
  const included = useMemo(() => choices.filter((c) => !hidden.includes(calendarKey(c.id))), [choices, hidden]);
  const only = included.length === 1 ? included[0] : undefined;
  // Ein verbundener Kalender, der gerade fehlt: „New event“ sagt es, statt still in einen anderen zu schreiben.
  const remembered = useSyncExternalStore(knownCalendars.subscribe, knownCalendars.get);
  const dav = useSyncExternalStore(caldavStore().subscribe, caldavStore().getState);
  const missing = useMemo(() => (dav.server || !dav.loaded ? missingCalendars(remembered, s.writable, hidden, !!dav.failed || dav.problems.some((p) => !p.pending)) : undefined), [remembered, s.writable, hidden, dav]);
  /** Statt des Rasters steht „All calendars hidden“: dann gelten auch die Tasten nichts Unsichtbarem. */
  const allHidden = s.loaded && count > 0 && !included.length;
  const toggle = (id: string) => {
    const key = calendarKey(id);
    // Der Stand von jetzt, nicht der gezeichnete: Zwei Tipps am iPhone können vor dem nächsten Bild kommen.
    const hidden = hiddenCalendarIDs.get();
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
    let round=0;
    const load=()=>{const mine=++round; void client.datedSources().then(rows=>{if(mine===round)setSources(keepSame(rows));},()=>undefined);};
    load();
    const off=onTitles(client,load);
    return ()=>{round=-1;off();};
  },[client,panel]);
  useEffect(()=>{
    if(!pageSources.length) {setPages([]);return;}
    let round=0;
    const load=()=>{const mine=++round; void client.datedPages(from,to,pageSources).then(rows=>{if(mine===round)setPages(keepSame(rows));},()=>{if(mine===round)setPages([]);});};
    load();
    const off=onTitles(client,load);
    return ()=>{round=-1;off();};
  },[client,pageSources,from,to,reload]);
  const pageEvents=useMemo(()=>pages.map((p):CalendarEvent=>({id:PAGE_EVENT+p.rowID,title:p.title,startMs:p.startMs,endMs:p.endMs,allDay:p.allDay,
    free:true,calendar:p.databaseTitle,calendarID:PAGE_CALENDAR+p.databaseID})),[pages]);
  const inRange=useMemo(()=>{
    const q=query.trim().toLowerCase();
    const own=events.filter(e=>e.startMs<to && e.endMs>from && (included.length===choices.length || included.some(c=>inCalendar(e,c))) &&
      (!q || matchesEvent(e,q)));
    const extra=pageEvents.filter(e=>!q || matchesEvent(e,q));
    return extra.length ? [...own,...extra].sort((a,b)=>a.startMs-b.startMs||a.title.localeCompare(b.title)) : own;
  },[events,from,to,query,included,choices,pageEvents]);
  // Auswählen, Verschieben und Löschen gelten nur dem, was das Raster zeigt: ohne Wochenenden blieben Samstag und Sonntag
  // sonst unsichtbar in ⌘A und gingen mit. Die Ausfuhr (.ics) nimmt weiter den ganzen Zeitraum.
  const visible=useMemo(()=>allHidden ? EMPTY : view==="week" && !weekends && !native ? onDays(inRange,gridDays(from,cells,view,weekends)) : inRange,[allHidden,inRange,view,weekends,native,from,cells]);
  useEffect(()=>{
    const made=fresh && visible.find(e=>isCreated(e,fresh));
    if(made) {setSel(eventKey(made));setFresh(undefined);}
  },[fresh,visible]);
  const current = sel ? visible.find(e => eventKey(e) === sel) : undefined;
  // A refresh changes the occurrence reference. Never apply a draft to a newer revision.
  const preview = draft && draft.event === current ? draft : undefined;
  const canWriteTo = (id:string)=>!readOnly && s.writable.some(c=>c.id===id&&!c.readOnly);
  const canMove = (event:CalendarEvent)=>movable(event,canWriteTo);
  const canNudge = !!current && canMove(current);
  const many=useMemo(()=>group.size?visible.filter(e=>group.has(eventKey(e))):EMPTY,[group,visible]);
  // Zeilen, durch die J und K gehen. In der Liste gehören die Aufgaben dazu, im Raster nur die Termine.
  const listDays=useMemo(()=>{const out:number[]=[];for(let d=from;d<to;d=nextDay(d)) out.push(d);return out;},[from,to]);
  const taskRows=useMemo(()=>view==="list" && !allHidden?listDays.flatMap(d=>dayTasks.get(d)??[]):NO_TASKS,[view,allHidden,listDays,dayTasks]);
  const stops=useMemo(()=>allHidden?[]:view==="list"?listStops(listDays,dayTasks,visible.map(e=>({key:eventKey(e),startMs:e.startMs}))):visible.map(eventKey),[allHidden,view,listDays,dayTasks,visible]);
  const currentTask=sel?taskRows.find(t=>taskKey(t)===sel):undefined;
  const manyTasks=useMemo(()=>picked.size?taskRows.filter(t=>picked.has(t.rowID)):NO_TASKS,[picked,taskRows]);
  const pickTasks=(ids:Iterable<string>,at?:string)=>{
    setDraft(undefined);setShiftAll(undefined);setGroup(NOBODY);
    setPicked(new Set(ids));
    if(at) setCursor("task:"+at);
    body.current?.focus({preventScroll:true});
  };
  const markTask=(t:DayTask,how:"toggle"|"range")=>{
    if(readOnly) return;
    if(dirty.current){ showToast("Save or cancel this event first."); return; }
    if(dialog) setDialog(undefined);
    const ids=taskRows.map(x=>x.rowID), next=new Set(manyTasks.map(x=>x.rowID));
    if(how==="range") for(const id of pickRange(ids,currentTask?.rowID??t.rowID,t.rowID)) next.add(id);
    else if(!next.delete(t.rowID)) next.add(t.rowID);
    pickTasks(next,t.rowID);
  };
  // ⇧X: alles von der letzten gewählten Aufgabe darüber bis hier, wie bei den Terminen.
  const pickTaskWithKey=(t:DayTask,range:boolean)=>{
    const ids=taskRows.map(x=>x.rowID), at=ids.indexOf(t.rowID), next=new Set(manyTasks.map(x=>x.rowID));
    if(range) { const start=ids.findLastIndex((id,i)=>i<at&&next.has(id)); for(const id of ids.slice(start<0?at:start,at+1)) next.add(id); }
    else if(!next.delete(t.rowID)) next.add(t.rowID);
    pickTasks(next,t.rowID);
  };
  const stepTask=(direction:1|-1)=>{
    const at=currentTask?taskRows.indexOf(currentTask):-1, to=taskRows[at+direction];
    if(!currentTask || !to) return;
    pickTasks([...manyTasks.map(t=>t.rowID),currentTask.rowID,to.rowID],to.rowID);
  };
  // Danach stehen die Tasten auf der nächsten offenen Aufgabe: E lässt sich halten oder weiter drücken.
  const finish=(tasks:readonly DayTask[])=>{
    if(readOnly || !tasks.length) return;
    const gone=new Set(tasks.map(t=>t.rowID));
    if(currentTask && gone.has(currentTask.rowID)) {
      const at=taskRows.indexOf(currentTask);
      const next=taskRows.slice(at+1).find(t=>!gone.has(t.rowID)) ?? taskRows.slice(0,at).findLast(t=>!gone.has(t.rowID));
      setCursor(next && taskKey(next));
    }
    setPicked(NOBODY);
    showToast(undefined);
    finishTasks(tasks);
  };
  const heldBatch=useRef(false);
  const openTask=(t:DayTask)=>onNavigate({name:"page",id:t.rowID});
  const markable=(e:CalendarEvent)=>!e.id.startsWith(PAGE_EVENT);
  const mark=(event:CalendarEvent,how:"toggle"|"range")=>{
    if(!markable(event)) return;
    if(dirty.current){ showToast("Save or cancel this event first."); return; }
    if(dialog) setDialog(undefined);
    setDraft(undefined);setShiftAll(undefined);setPicked(NOBODY);
    const key=eventKey(event);
    const next=new Set(many.length?many.map(eventKey):current && markable(current) && current!==event?[eventKey(current)]:[]);
    if(how==="range") {
      const shown=new Set(visible.filter(markable).map(eventKey));
      for(const k of between(visible,sel,key)) if(shown.has(k)) next.add(k);
    } else if(!next.delete(key)) next.add(key);
    setGroup(next.size?next:NOBODY);
    setCursor(how==="toggle" && !next.has(key)?undefined:key);
    // Sonst nähme der angeklickte Termin die nächste Taste.
    body.current?.focus({preventScroll:true});
  };
  // Woher die Liste über „+9 more“ kam: ein Knopf führt genau dorthin zurück. Jede andere Bewegung vergisst es.
  const [cameFrom,setCameFrom]=useState<{day:number;view:View}>();
  const go=(d:number,v:View)=>{
    setDraft(undefined);setCameFrom(undefined);
    // Eine ausstehende Auswahl darf nach dem Blättern nicht nachträglich die aktuelle ersetzen.
    setFresh(undefined);
    setDay(d);setSel(undefined);setPagesShown(1);
    if(v!==view){setView(v);calendarViewPref.set(v);}
  };
  const showList=(d:number)=>{ const from={day,view}; go(d,"list"); setCameFrom(from); };
  /** Bringt einen Tag in Sicht. Am iPhone sind mehr Tage geladen, als zu sehen sind. */
  const reveal=(ms:number,mode:View=view)=>{ const d=startOfDay(ms); if(ms<from || ms>=to || (native && view!=="list" && d!==day)) go(d,mode); };
  /** Nach dem Anlegen: hinspringen und auswählen. Was vorher gewählt war, gilt nicht mehr (⌫ träfe sonst den falschen Termin). */
  const showCreated=(made:Created,mode?:View)=>{
    setSel(undefined);
    reveal(made.startMs,mode);
    const place=choices.find(c=>c.id===made.calendarID);
    if(!place || included.includes(place)) { setFresh(made); return false; }
    setFresh(undefined);
    showToast(`Event created in ${place.name}, which is hidden right now.`);
    return true;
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
  // Die ganze Auswahl verschieben, duplizieren oder löschen: ein Schritt für ⌘Z, auch wenn verbundene Kalender dabei sind.
  const bulk=async(kind:"move"|"copy"|"delete",by:Delta=NO_DELTA)=>{
    if(moving || !many.length) return;
    const able=many.filter(e=>canMove(e) && (kind!=="delete" || e.calendarID===LOCAL_CALENDAR.id));
    // Gelöschtes kommt in verbundenen Kalendern nicht zurück: das bleibt beim einzelnen Termin mit Rückfrage.
    const rest=many.length-able.length;
    const left=!rest?"":kind==="delete"?` ${counted(rest)} in connected or read-only calendars stayed.`:` ${counted(rest)} can’t be ${kind==="move"?"moved":"duplicated"} here.`;
    setShiftAll(undefined);
    if(!able.length) {showToast(left.trim());return;}
    setMoving(true);
    const own=able.filter(e=>e.calendarID===LOCAL_CALENDAR.id), away=able.filter(e=>e.calendarID!==LOCAL_CALENDAR.id);
    const run:ReturnType<typeof caldavStore>["run"]=(tool,args)=>caldavStore().run(tool,args);
    const put=(e:CalendarEvent,a:number,b:number,seen?:string)=>run("calendar_update_event",{id:e.ref!,...remoteTimes(e.allDay,a,b),...(seen?{ifVersion:seen}:{})});
    const done:CalendarEvent[]=[], copies=remoteCopies(()=>refresh(n=>n+1));
    const reload=()=>refresh(n=>n+1);
    const back=async()=>{ try { for(const e of done) await put(e,e.startMs,e.endMs); } finally {reload();} };
    const again=async()=>{ try { for(const e of done) {const t=shiftBy(e,by);await put(e,t.startMs,t.endMs);} } finally {reload();} };
    let failed="";
    try {
      for(const e of away) {
        const t=shiftBy(e,by);
        try {
          if(kind==="move") await put(e,t.startMs,t.endMs,e.etag);
          else await copies.make(e,t.startMs,t.endMs);
          done.push(e);
        } catch(error) {failed=error instanceof Error?error.message:"The calendar did not accept the change.";break;}
      }
      const changes=own.map(e=>{
        if(kind==="delete") return {kind:"delete" as const,ref:e.ref!,...(e.seriesID?{scope:"occurrence" as const}:{})};
        const t=shiftBy(e,by);
        return kind==="copy"?copyOf(e,t.startMs,t.endMs):changeTime(e,t.startMs,t.endMs);
      });
      const n=own.length+done.length, verb=kind==="move"?"moved":kind==="copy"?"duplicated":"deleted";
      const also=!done.length?undefined:kind==="move"?{undo:back,redo:again}:copies.way();
      try { if(changes.length || also) await changeEventsUndoable(client,changes,counted(n)+" "+verb,also); }
      catch(error) { if(also) await back().catch(()=>undefined); throw error; }
      showToast(failed?`${n} of ${able.length} events ${verb}. ${failed}`:`${counted(n)} ${verb}.${left}`);
      if(kind==="delete") setSel(undefined);
      const lead=shiftBy(able[0]!,by).startMs;
      if(kind!=="delete" && n && (lead<from || lead>=to)) go(startOfDay(lead),view);
    } catch(error) {showToast(error instanceof Error?error.message:"Could not change the events.");}
    finally {reload();setMoving(false);}
  };
  // Ziehen, Tasten und Duplizieren: Based-Termine mit Undo, verbundene Kalender über den Server (mit der gesehenen Fassung).
  const move=async(item:CalendarEvent,a:number,b:number,copy=false)=>{
    if(moving || !canMove(item) || b<=a) return;
    // Einer aus der Auswahl wird gezogen: alle ziehen um dieselbe Strecke mit. Am Rand verlängern gilt nur ihm.
    if(many.length>1 && group.has(eventKey(item)) && (copy || a!==item.startMs)) return bulk(copy?"copy":"move",deltaOf(item,a));
    setMoving(true);
    setDraft(undefined);
    try {
      const local=item.calendarID===LOCAL_CALENDAR.id;
      const {title,allDay}=item;
      let answer:unknown;
      if(copy && local) answer=await changeEventUndoable(client,copyOf(item,a,b),"Event duplicated",true);
      else if(copy) {
        const copies=remoteCopies(()=>refresh(n=>n+1));
        answer=await copies.make(item,a,b);
        const way=copies.way();
        offerUndo(undefined,way.undo,{label:"Event duplicated",redo:way.redo});
      }
      else if(local) await changeEventUndoable(client,changeTime(item,a,b),item.seriesID?"Occurrence moved":"Event moved");
      else {
        const put=(x:number,y:number,seen?:string)=>caldavStore().run("calendar_update_event",{id:item.ref!,...remoteTimes(allDay,x,y),...(seen?{ifVersion:seen}:{})});
        await put(a,b,item.etag);
        // Zurück gehen nur die Zeiten; was am Termin inzwischen sonst geändert wurde, bleibt.
        offerUndo(undefined,()=>put(item.startMs,item.endMs).finally(()=>refresh(n=>n+1)),{label:"Event moved",redo:()=>put(a,b).finally(()=>refresh(n=>n+1))});
      }
      if (a < from || a >= to) go(startOfDay(a), view);
      if(copy) {const calendarID=item.calendarID??"";setFresh({title,startMs:a,calendarID,...createdID(calendarID,answer)});showToast("Event duplicated.");}
      else if(!local) showToast("Event moved.");
      refresh(n=>n+1);
    } catch (error) {showToast(error instanceof Error?error.message:"Could not move event");refresh(n=>n+1);}
    finally {setMoving(false);}
  };
  // Löschen mit ⌫ oder Entf: Based-Termine sofort und mit Undo (eine Wiederholung nur dieses Vorkommen). Verbundene
  // Kalender haben keinen Rückweg, dort öffnet die Taste den Termin, wo „Delete“ nachfragt.
  const remove=(event:CalendarEvent)=>{
    if(moving) return;
    if(event.calendarID!==LOCAL_CALENDAR.id || !event.ref || !canWriteTo(LOCAL_CALENDAR.id)) {pick(event);return;}
    setDraft(undefined);
    void changeEventUndoable(client,{kind:"delete",ref:event.ref,...(event.seriesID?{scope:"occurrence" as const}:{})},event.seriesID?"Occurrence deleted":"Event deleted")
      .then(()=>{setSel(undefined);refresh(n=>n+1);},(error:unknown)=>showToast(error instanceof Error?error.message:"Could not delete the event."));
  };
  const removeSelected=()=>{ if(many.length) void bulk("delete"); else if(current) remove(current); };
  const removeRef=useRef(removeSelected);
  removeRef.current=removeSelected;
  const conflicts=useMemo(()=>clashes(events),[events]);
  const nextSlot=useMemo(()=>{
    if(incomplete || !canWrite || !included.length || query || !["day","week","list"].includes(view) || nextDay(offerStart,7)<=today) return;
    return availableSlots(events,offerStart,30,work?.from??9,work?.to??18,7,now,false).find(slot=>slot.startMs>=from && slot.startMs<to);
  },[events,now,from,to,offerStart,today,canWrite,included.length,query,incomplete,view,work]);
  const touch=useRef<{x:number;y:number}|undefined>(undefined);
  const paneActive=useContext(ActivePane);
  const headed=useAreaHead()==="Calendar"; // dann nennt der Kopf der Fläche den Zeitraum
  const body = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLElement>(null);
  const tasksPane = useRef<HTMLElement>(null);
  const closeTasks = () => { setShowTasks(false); body.current?.focus({ preventScroll: true }); };
  // Die Aufgaben nehmen beim Öffnen den Fokus: Escape schließt sie, Tab geht zur ersten Aufgabe (Befund 27).
  useEffect(() => { if (showTasks) tasksPane.current?.focus({ preventScroll: true }); }, [showTasks]);
  const stepEvent = (direction: 1 | -1) => {
    if (!stops.length) return;
    setDraft(undefined);
    // A held key may advance several times before React commits the next frame.
    // Die Auswahl bleibt: mit X nimmt man unterwegs weitere dazu.
    setCursor(previous => adjacentStop(stops, previous, direction));
    // A focused button must not intercept Enter after the selection has moved.
    body.current?.focus({ preventScroll: true });
  };
  // X: der Termin, auf dem die Tasten stehen, kommt dazu oder heraus. Umschalt+X: alles vom zuletzt gewählten bis hier.
  const pickWithKey = (event: CalendarEvent, range: boolean) => {
    if (!markable(event)) return;
    const key = eventKey(event), next = new Set(many.map(eventKey));
    if (range) {
      const keys = visible.map(eventKey), at = keys.indexOf(key);
      const from = keys.findLastIndex((k, i) => i < at && next.has(k));
      visible.slice(from < 0 ? at : from, at + 1).filter(markable).forEach(e => next.add(eventKey(e)));
    } else if (!next.delete(key)) next.add(key);
    setDraft(undefined); setShiftAll(undefined); setPicked(NOBODY);
    setGroup(next.size ? next : NOBODY);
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
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && stops.length && view !== "year") {
      event.preventDefault();
      stepEvent(event.key === "ArrowDown" ? 1 : -1);
    }
  };
  // Bind the new range before it is painted so the first key sees the displayed events.
  useLayoutEffect(()=>{
    if(!paneActive) return;
    const on=(e:KeyboardEvent)=>{
      if(e.isComposing || e.defaultPrevented) return;
      if(dialog || panel) {
        // Escape gilt der offenen Spalte, auch wenn der Fokus im Raster steht. Das Formular bekommt die Taste selbst: es
        // fragt nach, bevor Getipptes verloren geht.
        const form=e.key==="Escape" && !(e.target as HTMLElement).closest?.(".cal-side, dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]") &&
          !document.querySelector("dialog[open]") ? side.current?.querySelector<HTMLElement>(".based-form") : undefined;
        if(form) { e.preventDefault(); form.focus({preventScroll:true}); form.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})); }
        return;
      }
      const typing=ownsPlainKeys(e.target) || !!document.querySelector("dialog[open], [role=dialog]");
      // Wie BusyCal: ⌘D dupliziert den gewählten Termin, ⌘⌥Pfeil blättert um einen Tag (Woche) bzw. eine Woche (Monat).
      // Alt+Pfeil allein gehört dem Verlauf (shell/historyGestures.ts).
      if((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==="d" && !typing && (many.length || (current && canMove(current)))) {
        e.preventDefault();
        if(e.repeat) return;
        if(many.length) void bulk("copy");
        else if(current) void move(current,current.startMs,current.endMs,true);
        return;
      }
      // Höhere oder niedrigere Stunden. Am Mac tippt ⌥+ ein ≠ oder ± und ⌥− einen Gedankenstrich.
      if(e.altKey && !e.metaKey && !e.ctrlKey && !typing && (view==="day" || view==="week") && /^[+=≠±\-_–—]$/.test(e.key)) {
        e.preventDefault();
        const next=/[-_–—]/.test(e.key)?ZOOMS.findLast(z=>z<zoom-0.01):ZOOMS.find(z=>z>zoom+0.01);
        if(next) calendarZoom.set(next);
        return;
      }
      if(e.altKey && (e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key==="ArrowLeft" || e.key==="ArrowRight") && !typing && nudges(view,rolling,span)) {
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
      if (onGrid && e.shiftKey && k.startsWith("arrow") && many.length && !moving) {
        e.preventDefault();
        setShiftAll(previous => {
          const next = nudgeDelta(previous ?? NO_DELTA, e.key);
          return next && (next.days || next.minutes) ? next : undefined;
        });
        return;
      }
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
      if (manyTasks.length && k === "escape") { e.preventDefault(); setPicked(NOBODY); return; }
      if (k === "x" && currentTask && !readOnly) { e.preventDefault(); if (!e.repeat) pickTaskWithKey(currentTask, e.shiftKey); return; }
      if (e.shiftKey && (k === "j" || k === "k") && currentTask && !readOnly) { e.preventDefault(); stepTask(k === "j" ? 1 : -1); return; }
      if (k === "e" && !e.shiftKey && !readOnly && (manyTasks.length || currentTask)) {
        e.preventDefault();
        // Eine Auswahl zählt einmal: wer E einen Moment zu lang hält, erledigt nicht auch noch, was darunter steht.
        if (!e.repeat) heldBatch.current = manyTasks.length > 0;
        else if (heldBatch.current) return;
        finish(manyTasks.length ? manyTasks : [currentTask!]);
        return;
      }
      if (many.length && k === "escape") { e.preventDefault(); if (shiftAll) setShiftAll(undefined); else setGroup(NOBODY); return; }
      if (shiftAll && k === "enter" && onGrid) { e.preventDefault(); if (!e.repeat) void bulk("move", shiftAll); return; }
      if (k === "x" && current && view !== "year") { e.preventDefault(); if (!e.repeat) pickWithKey(current, e.shiftKey); return; }
      if (preview && k === "escape") { e.preventDefault(); setDraft(undefined); return; }
      if (onGrid && !e.shiftKey && (k === "home" || k === "end") && stops.length && view !== "year") {
        e.preventDefault();
        setSel(k === "home" ? stops[0]! : stops.at(-1)!);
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
      else if((k==="j" || k==="k") && stops.length && view!=="year"){
        stepEvent(k==="j"?1:-1);
      } else if (k === "enter" && currentTask && onGrid && !e.shiftKey) {
        if (!e.repeat) openTask(currentTask);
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
      else if(k==="escape" && showTasks && !sel && !draft) closeTasks();
      else if(k==="escape") {setDraft(undefined);setSel(undefined);}
      else if(k==="[" || k==="]" || k==="pageup" || k==="pagedown") go(shift(day,view,k==="]"||k==="pagedown"?1:-1,span),view);
      else if(k==="t") go(today,view);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown",on);
    return ()=>window.removeEventListener("keydown",on);
  });
  // ⌘A hört am document, weil shell/selectAll.ts es am Fenster anhält, wo keine Seite offen ist. useLayoutEffect (auch bei
  // ⌫): Mit useEffect hörten die Tasten kurz nach dem Zeichnen noch auf die Liste davor, ⌘A gleich nach „Undo“ ging verloren.
  useLayoutEffect(()=>{
    if(!paneActive) return;
    const on=(e:KeyboardEvent)=>{
      if(e.key.toLowerCase()!=="a" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.isComposing || e.defaultPrevented) return;
      if(dialog || panel || view==="year" || ownsPlainKeys(e.target) || document.querySelector("dialog[open], [role=dialog]")) return;
      const all=visible.filter(markable);
      // In der Liste wählt ⌘A die Aufgaben, solange die Tasten nicht auf einem Termin stehen: nur eine Art auf einmal,
      // sonst löschte ⌫ Termine, während man an Aufgaben denkt.
      if(taskRows.length && !readOnly && !current && !group.size) {
        e.preventDefault();
        pickTasks(taskRows.map(t=>t.rowID),(currentTask??taskRows[0]!).rowID);
        return;
      }
      if(!all.length) return;
      e.preventDefault();
      setDraft(undefined);setShiftAll(undefined);setPicked(NOBODY);
      setGroup(new Set(all.map(eventKey)));
      body.current?.focus({preventScroll:true});
    };
    document.addEventListener("keydown",on);
    return ()=>document.removeEventListener("keydown",on);
  },[paneActive,dialog,panel,view,visible,taskRows,sel,group,readOnly]);
  // App.tsx hält ⌫ am Fenster an (kein Zurück im Verlauf): die Löschtaste hört deshalb am document.
  useLayoutEffect(()=>{
    if(!paneActive) return;
    const on=(e:KeyboardEvent)=>{
      if((e.key!=="Backspace" && e.key!=="Delete") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return;
      if(dialog || panel || (!sel && !group.size) || ownsPlainKeys(e.target) || document.querySelector("dialog[open], [role=dialog]")) return;
      e.preventDefault();
      removeRef.current();
    };
    document.addEventListener("keydown",on);
    return ()=>document.removeEventListener("keydown",on);
  },[paneActive,dialog,panel,sel,group]);
  // Ohne verbundenen Kalender führt „Connect a calendar“ direkt zu dem, was einen Kalender verbindet (Abnahme K2,
  // 22.12.2026), nicht zur ganzen Liste der Verbindungen.
  const settings=()=>{ connectIntent.set("part:calendar"); onNavigate({name:"settings",page:"my-connections"}); };
  const calendarColor=(id:string|undefined)=>id?.startsWith(PAGE_CALENDAR) ? (choices.length+Math.max(0,pageSources.indexOf(id.slice(PAGE_CALENDAR.length))))%5 : Math.max(0,choices.findIndex(c=>c.id===id))%5;
  const freeLabel=nextSlot&&"Free "+(startOfDay(nextSlot.startMs)===today?"today":new Date(nextSlot.startMs).toLocaleDateString("en-US",{weekday:"short",day:"numeric",month:"short"}))+" · "+clock(nextSlot.startMs)+"–"+clock(nextSlot.endMs);
  const signIn=()=>{setSignInError(undefined);void addGoogleCalendar(mailbox!).then(()=>refresh(n=>n+1),(e:unknown)=>{setSignInError(e instanceof Error?e.message:"Google sign-in failed. Try again.");});};
  const retry=()=>{void calendarStore().refresh(true);void caldavStore().load(true);refresh(n=>n+1);};
  const halted=paused.length?{names:new Intl.ListFormat("en-US").format(paused.map(c=>`“${c.name}”`))+(paused.length===1?" is":" are"),
    resume:()=>void Promise.all(paused.map(c=>calendarStore().setPaused(c.id,false))).catch((e:unknown)=>showToast(e instanceof Error?e.message:"Could not resume the calendar."))}:undefined;
  const unchecked=problem?.message??(halted?halted.names+" paused.":"Some calendars could not be checked.");
  const actions=<AreaActions main={canWrite ? { label: "New event", onClick: () => create() } : undefined}
    more={[
      { label: "Connect a calendar", onSelect: settings },
      { label: "Share availability…", onSelect: () => setPanel("booking"), disabled: loading },
      { label: "Calendars and display…", onSelect: () => setPanel("filters") },
    ]} />;
  // Überschneidungen stehen schon beim Bearbeiten da, auch für Tage, die der Kalender gerade nicht zeigt.
  const known=useMemo(()=>({events,from,to:Math.max(to,nextDay(offerStart,7)),ready:!checking}),[events,from,to,offerStart,checking]);
  const clash=(range:{startMs:number;endMs:number},use:(startMs:number,endMs:number)=>void,whole:boolean)=><EventClash {...{client,known,range,use,whole}} event={dialog?.event} shown={e=>included.some(c=>inCalendar(e,c))} />;
  const editor=dialog?<EventDialog client={client} clash={clash} onMeetingNotes={dialog.event && notesEnabled ? () => openNotes(dialog.event!) : undefined} {...dialog} dirty={dirty} key={JSON.stringify([dialog.event?.id,dialog.defaultStart,dialog.defaultEnd,dialog.defaultAllDay,dialog.scheduleTask,dialog.defaultTask?.id])} preferred={dialog.scheduleTask?LOCAL_CALENDAR.id:only?.id} missing={missing} calendars={s.writable} onClose={(m,created)=>{
          setDialog(undefined);
          const elsewhere=!!created && showCreated(created);
          if(m){if(!elsewhere) showToast(m);refresh(n=>n+1);}
        }}/>:null;
  const quickEntry=quick && canWrite?<QuickEntry client={client} held={quickDraft} onFailed={showToast} calendars={s.writable} preferred={only?.id} missing={missing} now={now} day={day!==today?day:undefined}
        onJump={d=>go(d,view==="year"?"month":view)} onClose={()=>{setQuick(false);body.current?.focus();}}
        onCreated={created=>{ showCreated(created,view==="year"?"month":view); refresh(n=>n+1); }}
        onTask={due=>{ if(due!==undefined) reveal(due,view==="year"?"month":view); refresh(n=>n+1); }}/>:null;
  const booking=panel==="booking"?<BookingDialog events={events} fromMs={offerStart} incomplete={incomplete} paused={halted} onClose={()=>setPanel(undefined)}/>:null;
  const files=panel==="files"?<CalendarFiles client={client} visible={inRange} year={new Date(day).getFullYear()} writable={hasLocal}
          close={msg=>{setPanel(undefined);if(msg){showToast(msg);refresh(n=>n+1);}}}/>:null;
  const toast=<BasedToast key={justDone||"note"} open={notice!==undefined||justDone>0} onClose={()=>{showToast(undefined);closeDone();}} testID="calendar-toast"
    action={justDone && notice===undefined?<BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={undoTasks} />:undefined}>{notice??(justDone===1?"Task done.":justDone+" tasks done.")}</BasedToast>;
  if(native) {
    const shownCalendars=choices.map(c=>({id:c.id,label:c.name,on:included.includes(c),readOnly:!s.writable.some(w=>w.id===c.id&&!w.readOnly)}));
    const none=s.loaded && count===0;
    return <div className="content cal-planner" data-testid="calendar-screen" ref={body}>
      {actions}{editor}{quickEntry}{booking}{toast}
      {files ? <aside aria-label="Calendar details" data-native-dialog="">{files}</aside> : null}
      <NativeCalendar {...{view,day,today,now,first,from,to,loading,known:answered,conflicts,canWrite,go}} pages={pagesShown} events={visible} tasks={dayTasks} several={choices.length>1} searching={search} color={calendarColor}
        calendars={shownCalendars.map(({readOnly:_,...c})=>c)} sets={sets.length?[{id:"",label:"All calendars",on:!hidden.length},...sets.map(x=>({id:x.name,label:x.name,on:sameSet(x.hidden)}))]:[]}
        free={nextSlot && freeLabel?{label:freeLabel,...nextSlot}:undefined} canSchedule={hasLocal}
        note={!loading && !checking && incomplete && !s.loading && !none?{text:signInError??unchecked,button:mailbox?"Sign in":halted?"Resume":"Retry"}:undefined}
        empty={none?{title:"No calendars connected",text:"See your events here and on Home.",symbol:"calendar",button:"Connect a calendar"}:allHidden?{title:"All calendars hidden",text:"Their events still count as busy.",symbol:"eye.slash",button:"Show all"}:undefined}
        movable={canMove} removable={e=>e.calendarID===LOCAL_CALENDAR.id && !!e.ref && canWriteTo(LOCAL_CALENDAR.id)}
        onOpen={pick} onTask={openTask} onFinish={readOnly?undefined:t=>finish([t])} onCreate={create} onRemove={remove}
        onMove={(e,start)=>void move(e,start,shiftedEnd(e,start))} onCopy={e=>void move(e,e.startMs,e.endMs,true)}
        onNotes={notesEnabled?e=>void openNotes(e).catch((error:unknown)=>showToast(error instanceof Error?error.message:"Could not open meeting notes.")):undefined}
        onSearch={words=>{setQuery(words);setSearch(!!words.trim());}} onCalendar={toggle} onSet={name=>hiddenCalendarIDs.set([...(sets.find(x=>x.name===name)?.hidden??[])])}
        onQuick={()=>setQuick(true)} onSchedule={()=>create({scheduleTask:true})} onNote={mailbox?signIn:halted?halted.resume:retry} onClear={()=>{if(none) settings(); else hiddenCalendarIDs.set([]);}}
        onMore={()=>setPagesShown(n=>n+1)} onRefresh={()=>Promise.all([calendarStore().refresh(true),caldavStore().load(true)]).then(()=>refresh(n=>n+1))} />
      {panel==="filters"?<NativeCalendarOptions calendars={shownCalendars} sources={sources} connected={external>0} meetings={commandVisible("calls")} onCalendar={toggle} onFiles={()=>setPanel("files")}
        onManage={()=>{setPanel(undefined);settings();}} onMeetings={()=>onNavigate({name:"meetings"})} onClose={()=>setPanel(undefined)} />:null}
    </div>;
  }
  const unit=view==="list"?"week":view==="week"&&daysShown?daysShown+" days":view==="month"&&weeksShown?(weeksShown===1?"week":weeksShown+" weeks"):view;
  const title=titleFor(view,day,from,to,weeksShown);
  // Alles wie gewohnt: die Anzahl sagen schon die Termine selbst; sie steht dann nur für die Ansage da.
  const plain=!loading && included.length===count && !query;
  return <div className="content cal-planner" data-testid="calendar-screen">
    <AreaKeys testID="calendar-keys" hints={[{keys:"1–5",label:"view"},{keys:ACTION_KEYS.search,label:"search"},{keys:"J / K",label:"move"},{keys:"Enter",label:preview||shiftAll?"apply":"open"},...(current && notesEnabled && !preview?[{keys:"Shift+Enter",label:"notes"}]:[]),...(current||currentTask||many.length?[{keys:ACTION_KEYS.select,label:"select"}]:[]),...(taskRows.length&&!current&&!many.length&&!readOnly?[{keys:ACTION_KEYS.selectAll,label:"all tasks"}]:[]),...((currentTask||manyTasks.length)&&!readOnly?[{keys:ACTION_KEYS.done,label:"mark done"}]:[]),...(many.length?[{keys:"Shift+Arrows",label:"move all"}]:canNudge?[{keys:"Shift+Arrows",label:"move event"}]:[]),{keys:"N",label:"new event"},...(canWrite?[{keys:"Q",label:"quick entry"}]:[]),...(canNudge||many.length?[{keys:"Mod+D",label:"duplicate"}]:[]),...(nudges(view,rolling,span)?[{keys:"Mod+Alt+ArrowLeft / Mod+Alt+ArrowRight",label:view==="week"?"one day":"one week"}]:[]),...(sets.length?[{keys:"Alt+1–9",label:"set"}]:[]),{keys:"[ / ]",label:unit},{keys:"T",label:"today"}]} />
    <AreaPlace name={title} />
    <AreaSidebar label="Calendar">
      <MiniMonth day={day} first={first} now={now} onSelect={d=>go(d,view==="year" || view==="month"?"day":view)} />
        <AreaSection label="Calendars" action={<BasedIconButton label="Connect a calendar" icon={<Icon name="plus" size={16} />} onClick={settings} />}>
          {choices.length > 1 ? <BasedNavRow label="All calendars" icon={<Icon name="calendar" size={16} />} current={included.length === choices.length} onClick={() => hiddenCalendarIDs.set([])} testID="calendar-all" /> : null}
          {choices.map((c) => <div key={c.id} className="calendar-source"><BasedCheck label={c.name} checked={included.includes(c)} onChange={() => toggle(c.id)} /></div>)}
        </AreaSection>
        {choices.length>1 && (sets.length || hidden.length) ? <AreaSection label="Sets">
          {sets.map(x=><BasedNavRow key={x.name} label={x.name} icon={<Icon name="calendar" size={16} />} current={sameSet(x.hidden)}
            onClick={()=>hiddenCalendarIDs.set([...x.hidden])} testID="calendar-set" />)}
          {naming!==undefined ? <div className="cal-set-name" onKeyDown={e=>{ if(e.key==="Enter"){e.preventDefault();saveSet();} else if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setNaming(undefined);} }}>
            <BasedField label="Name of the set" value={naming} onChange={setNaming} placeholder="Work, Family…" autoFocus />
            <BasedButton label="Save" variant="secondary" keys="Enter" disabled={!naming.trim()} onClick={saveSet} />
          </div> : sets.some(x=>sameSet(x.hidden)) ?
            <BasedNavRow label="Remove this set" icon={<Icon name="close" size={16} />} onClick={()=>calendarSets.set(sets.filter(x=>!sameSet(x.hidden)))} testID="calendar-set-remove" /> :
            sets.length<9 && hidden.length ? <BasedNavRow label="Save selection as set" icon={<Icon name="plus" size={16} />} onClick={()=>setNaming("")} testID="calendar-set-save" /> : null}
        </AreaSection> : null}
      </AreaSidebar>
    <div className="cal-workbench" ref={workbench}>
      {actions}
      <div className="cal-bar" data-headed={headed || undefined}>
      <header className="cal-toolbar trash-head">
        <div className="cal-heading trash-title">
          {/* Steht der Zeitraum schon im Kopf der Fläche, bleibt er hier nur für die Ansage beim Blättern. */}
          {headed ? <time className="cal-period sr-only" aria-live="polite">{title}</time>
            : <h2 className="t-label cal-period"><time aria-live="polite">{title}</time></h2>}
          <div className="cal-summary"><span className={plain?"sr-only":"t-meta"} data-plain={plain || undefined} data-testid="calendar-count">{loading ? "Loading…" : count===0 ? null :
            <>{included.length!==count?included.length+" of "+count+" calendars":null}<span className={query?undefined:"sr-only"}>
            {included.length!==count?" · ":null}{visible.length ? visible.length+(visible.length===1?" event":" events") : <span data-testid="calendar-empty">{query?"No matches":"No events"}</span>}</span></>}
            </span>
          {cameFrom ? <BasedButton variant="ghost" label={"Back to "+cameFrom.view} icon={<Icon name="back" size={16}/>} onClick={()=>go(cameFrom.day,cameFrom.view)} /> : null}
          {/* Neben den Ansichten reicht der Beginn; Vorlesen und das Formular nennen auch das Ende. */}
          {nextSlot && freeLabel?<BasedButton testID="calendar-free" variant="ghost" label={headed?freeLabel.split("–")[0]!:freeLabel} ariaLabel={freeLabel}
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
      {search?<div className="cal-controls-search"><BasedField label="Search visible dates" value={query} onChange={value=>{setQuery(value);setSel(undefined);setDraft(undefined);}} labelHidden type="search" placeholder="Title, guest, location, calendar or link" autoFocus /></div>:null}
      {quickEntry}
      {!loading && !checking && incomplete && !s.loading?<div className="cal-warning"><span className="t-desc" role={signInError?"alert":undefined}>{signInError??unchecked}</span>
        {mailbox?<BasedButton label="Sign in again" variant="ghost" onClick={signIn} />
          :halted?<BasedButton label="Resume" variant="ghost" onClick={halted.resume} />
          :<BasedButton label="Retry" variant="ghost" onClick={retry} />}</div>:null}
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
        {allHidden ? <BasedEmpty icon={<Icon name="calendar" />} title="All calendars hidden" description="Their events still count as busy." action={{label:"Show all",onClick:()=>hiddenCalendarIDs.set([])}} /> :
          s.loaded && count===0?<BasedEmpty icon={<Icon name="calendar" />} title="No calendars connected" action={{label:"Connect a calendar",onClick:settings}} testID="calendar-empty" />:
          <CalendarGrid weekends={weekends} narrow={!!(dialog || panel) && view !== "day"} {...{loading,day,first,from,now,view,zone,task,go,showList,move,conflicts}} tasks={dayTasks} several={choices.length>1} finish={readOnly?undefined:t=>finish([t])} openTask={openTask} pickedTasks={picked} markTask={readOnly?undefined:markTask} count={cells} flow={!!weeksShown} movable={canMove} events={visible} selected={sel} group={group} mark={mark} work={work} zoom={zoom} setZoom={calendarZoom.set} writable={canWrite&&!moving} open={pick} edit={setDialog}
            color={calendarColor} />}
        {showTasks && hasLocal && !dialog && !panel ? <aside className="cal-tasks" aria-label="Schedule a task" ref={tasksPane} tabIndex={-1}
          onKeyDown={e=>{ if(e.key!=="Escape" || e.defaultPrevented) return; e.preventDefault(); e.stopPropagation(); closeTasks(); }}>
          <div className="cal-toolbar"><strong>Open tasks</strong><BasedIconButton label="Close tasks" icon={<Icon name="close" size={16}/>} onClick={closeTasks}/></div>
          {tasks?.length?null:<span className="t-meta">{taskError?"Could not load your tasks.":!tasks?"Loading…":"No open tasks."}</span>}
          {tasks?.map(row=><div key={row.id} title="Click or drag onto the calendar" draggable className="cal-task" onDragStart={e=>{
            task.current=row;e.dataTransfer.setData("application/x-based-task","schedule");e.dataTransfer.effectAllowed="copyMove";
          }} onDragEnd={()=>{task.current=undefined;}}>
            <BasedNavRow label={row.label} onClick={()=>create({scheduleTask:true,defaultTask:row})} />
          </div>)}
        </aside>:null}
        {/* Termin, Kalenderwahl und Buchungslink stehen neben dem Kalender, der dabei lesbar bleibt (Elija 22.12.2026). */}
        {dialog || panel ? <aside className="cal-side" aria-label="Calendar details" ref={side}>
        {panel==="filters"?<BasedInlineForm title="Calendars and display" onClose={()=>setPanel(undefined)}
          actions={<>{hidden.length?<BasedButton label="Show all" variant="ghost" onClick={()=>hiddenCalendarIDs.set([])}/>:null}<BasedButton label="Done" variant="primary" onClick={()=>setPanel(undefined)}/></>}>
          <div className="cal-options">
            <h3 className="t-section">Calendars</h3>
            {choices.map(c=><BasedCheck key={c.id} label={c.name+(s.writable.some(w=>w.id===c.id&&!w.readOnly)?"":" · Read only")} checked={included.includes(c)} onChange={()=>toggle(c.id)}/>)}
            {hidden.length?<p className="t-desc">Hidden calendars still count toward availability.</p>:null}
            <h3 className="t-section">Also show</h3>
            <div title="Overdue tasks move to today until they are done."><BasedCheck label="Show tasks on their due date" checked={dueOn} onChange={v=>calendarDueTasks.set(v)}/></div>
            {sources.map(x=><BasedCheck key={x.databaseID} label={x.title} description={"By “"+x.property+"”"} checked={pageSources.includes(x.databaseID)}
              onChange={on=>calendarPageSources.set(on?[...pageSources.filter(id=>id!==x.databaseID),x.databaseID].slice(-50):pageSources.filter(id=>id!==x.databaseID))}/>)}
            <h3 className="t-section">View</h3>
            <BasedCheck label="Show weekends in the week" checked={weekends} onChange={v=>calendarWeekends.set(v)}/>
            <BasedCheck label="Start the week on the selected day" checked={rolling} onChange={v=>calendarRolling.set(v)}/>
            <Option label="Working day">
              <BasedPicker label="Working day starts" brief value={work?String(work.from):"off"} options={[{id:"off",label:"Off"},...Array.from({length:24},(_,h)=>({id:String(h),label:hourText(h)}))]}
                onChange={id=>calendarWorkHours.set(id==="off"?null:{from:+id,to:Math.max(+id+1,work?.to??18)})} />
              {work?<BasedPicker label="Working day ends" brief value={String(work.to)} options={Array.from({length:24-work.from},(_,i)=>work.from+1+i).map(h=>({id:String(h),label:hourText(h)}))} onChange={id=>calendarWorkHours.set({...work,to:+id})} />:null}
            </Option>
            <Option label="Height of an hour"><BasedPicker label="Height of an hour" brief value={String(zoom)} options={[...new Set([...ZOOMS,zoom])].sort((a,b)=>a-b).map(z=>({id:String(z),label:z===1?"Normal":Math.round(z*100)+" %"}))} onChange={id=>calendarZoom.set(+id)} /></Option>
            <Option label="Week view"><BasedPicker label="Week view shows" brief value={String(daysShown)} options={[{id:"0",label:"One week"},...[2,3,4,5,7,10,14].map(n=>({id:String(n),label:n+" days"}))]} onChange={id=>calendarDays.set(+id)} /></Option>
            <Option label="Month view"><BasedPicker label="Month view shows" brief value={String(weeksShown)} options={[{id:"0",label:"One month"},...[1,2,3,4,6,8,12].map(n=>({id:String(n),label:n===1?"1 week":n+" weeks"}))]} onChange={id=>calendarWeeks.set(+id)} /></Option>
            <Option label="Second time zone"><BasedPicker label="Second time zone" brief value={zone||"off"} options={[{id:"off",label:"Off"},...zoneChoices.map(id=>({id,label:id.replaceAll("_"," ")}))]} onChange={id=>calendarExtraZone.set(id==="off"?"":id)} /></Option>
            <Option label="Remind me before events"><BasedPicker label="Remind me before events" brief value={String(remind)} options={[{id:"-1",label:"Off"},{id:"0",label:"At the start"},...[5,10,15,30,60].map(n=>({id:String(n),label:n+" min before"}))]}
              onChange={id=>{calendarRemind.set(+id); if(+id>=0 && typeof Notification!=="undefined" && Notification.permission==="default") void Notification.requestPermission().catch(()=>undefined);}} /></Option>
            <BasedButton label="Import & export" onClick={()=>setPanel("files")} />
          </div>
        </BasedInlineForm>:null}
        {files}
        {booking}
        {editor}
        </aside>:null}
      </div>
      {(manyTasks.length>0 || currentTask) && !dialog && !panel ? <section className="cal-selected" aria-label={manyTasks.length?"Selected tasks":"Selected task"} data-testid="calendar-tasks-bar">
        <div className="cal-selected-info" aria-live="polite" aria-atomic>
          <strong>{manyTasks.length?countedTasks(manyTasks.length)+" selected":currentTask!.title}</strong>
          {manyTasks.length?null:<span className="t-desc">{currentTask!.overdue?"Due "+dueDate(currentTask!):currentTask!.list}</span>}
        </div>
        {manyTasks.length ? <BasedButton label="Clear" keys="Escape" variant="ghost" onClick={()=>{setPicked(NOBODY);body.current?.focus();}} /> : null}
        {!readOnly && taskRows.length>1 && manyTasks.length<taskRows.length ? <BasedButton label="Select all" keys={ACTION_KEYS.selectAll} variant="ghost" onClick={()=>pickTasks(taskRows.map(t=>t.rowID),(currentTask??taskRows[0]!).rowID)} /> : null}
        {!manyTasks.length ? <BasedButton label="Open" keys="Enter" variant="ghost" onClick={()=>openTask(currentTask!)} /> : null}
        {!readOnly ? <BasedButton label="Mark done" keys={ACTION_KEYS.done} onClick={()=>finish(manyTasks.length?manyTasks:[currentTask!])} /> : null}
      </section> : null}
      {many.length>0 && !dialog && !panel ? <section className="cal-selected" aria-label="Selected events" data-testid="calendar-group">
        <div className="cal-selected-info" aria-live="polite" aria-atomic title="Drag one to move all, or press Shift and an arrow key.">
          <strong>{counted(many.length)+" selected"}</strong>
          {shiftAll ? <span className="t-desc">{"Move " + deltaText(shiftAll)}</span> : null}
        </div>
        {shiftAll ? <div className="event-strip">
          <BasedButton label="Cancel" keys="Escape" variant="ghost" onClick={()=>{setShiftAll(undefined);body.current?.focus();}} />
          <BasedButton label="Move events" keys="Enter" disabled={moving} onClick={()=>void bulk("move",shiftAll)} />
        </div> : <>
          <BasedButton label="Clear" keys="Escape" variant="ghost" onClick={()=>{setGroup(NOBODY);body.current?.focus();}} />
          {canWrite ? <BasedButton label="Delete" keys="Backspace" variant="ghost" disabled={moving} onClick={removeSelected} /> : null}
          {canWrite ? <BasedButton label="Duplicate" keys="Mod+D" disabled={moving} onClick={()=>void bulk("copy")} /> : null}
        </>}
      </section> : null}
      {current && !many.length && !dialog && !panel && <section className="cal-selected" aria-label="Selected event">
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
    {toast}
  </div>;
}
