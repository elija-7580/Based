// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { connectIntent } from "../connections/intent.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, useContext, useRef } from "react";
import type { StoreClient } from "../worker/client.js";
import { deviceZone, LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import { calendarViewPref, calendarExtraZone, calendarRolling, hiddenCalendarIDs, weekStartPref } from "../shell/storage.js";
import { derivedID, weekStartForLocale } from "@based/core";
import { CalendarFiles } from "./CalendarFiles.js";
import { BookingDialog } from "./BookingDialog.js";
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
import { changeEventUndoable } from "../shell/pageUndo.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { inCalendar, type CalendarPick } from "./view.js";
import { availableSlots } from "./availability.js";
import { nudgeEvent, adjacentEvent, matchesEvent, clashes, clock, swipeDays, changeTime, eventKey, atMinutes, nextDay, range, shift, startOfDay, titleFor, views, type View, type Editor, type Task } from "./planner.js";
import { CalendarGrid, MiniMonth } from "./CalendarGrid.js";
import "./planner.css";

const EMPTY: CalendarEvent[] = [];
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
  const [day,setDay]=useState(today);
  const [view,setView]=useState<View>(()=>(calendarViewPref.get()|| (window.innerWidth<620?"day":"week")) as View);
  const rolling=useSyncExternalStore(calendarRolling.subscribe,calendarRolling.get);
  const first=useSyncExternalStore(weekStartPref.subscribe,weekStartPref.get)??weekStartForLocale();
  const zone=useSyncExternalStore(calendarExtraZone.subscribe,calendarExtraZone.get);
  const [reload,refresh]=useState(0);
  const {from,to}=range(day,view,first,rolling);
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
  const hidden = useSyncExternalStore(hiddenCalendarIDs.subscribe, hiddenCalendarIDs.get);
  const choices: CalendarPick[] = useMemo(() => [...s.writable, ...s.calendars].map(({ id, name }) => ({ id, name })), [s.writable, s.calendars]);
  const included = useMemo(() => choices.filter((c) => !hidden.includes(derivedID("visible-calendar", c.id))), [choices, hidden]);
  const only = included.length === 1 ? included[0] : undefined;
  const toggle = (id: string) => {
    const key = derivedID("visible-calendar", id);
    hiddenCalendarIDs.set(hidden.includes(key) ? hidden.filter((x) => x !== key) : [...hidden, key]);
  };
  const visible=useMemo(()=>{
    const q=query.trim().toLowerCase();
    return events.filter(e=>e.startMs<to && e.endMs>from && (included.length===choices.length || included.some(c=>inCalendar(e,c))) &&
      (!q || matchesEvent(e,q)));
  },[events,from,to,query,included,choices]);
  useEffect(()=>{
    const made=fresh && visible.find(e=>e.title===fresh.title && e.startMs===fresh.startMs);
    if(made) {setSel(eventKey(made));setFresh(undefined);}
  },[fresh,visible]);
  const current = sel ? visible.find(e => eventKey(e) === sel) : undefined;
  // A refresh changes the occurrence reference. Never apply a draft to a newer revision.
  const preview = draft && draft.event === current ? draft : undefined;
  const canNudge = !!current?.ref && current.calendarID === LOCAL_CALENDAR.id && !current.locked && !readOnly && hasLocal;
  const go=(d:number,v:View)=>{
    setDraft(undefined);
    setDay(d);setSel(undefined);
    if(v!==view){setView(v);calendarViewPref.set(v);}
  };
  const pick=(event:CalendarEvent)=>{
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
  const move=async(item:CalendarEvent,a:number,b:number)=>{
    if(moving || !hasLocal) return;
    setMoving(true);
    setDraft(undefined);
    try {
      await changeEventUndoable(client,changeTime(item,a,b),item.seriesID?"Occurrence moved":"Event moved");
      if (a < from || a >= to) go(startOfDay(a), view);
      refresh(n=>n+1);
    } catch (error) {showToast(error instanceof Error?error.message:"Could not move event");}
    finally {setMoving(false);}
  };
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
      go(shift(day, view, event.key === "ArrowRight" ? 1 : -1), view);
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && visible.length && view !== "year") {
      event.preventDefault();
      stepEvent(event.key === "ArrowDown" ? 1 : -1);
    }
  };
  // Bind the new range before it is painted so the first key sees the displayed events.
  useLayoutEffect(()=>{
    if(!paneActive) return;
    const on=(e:KeyboardEvent)=>{
      if(e.isComposing || e.defaultPrevented || dialog || panel || e.metaKey || e.ctrlKey || e.altKey) return;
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
      else if(k==="f") setSearch(true);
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
      else if(k==="escape") {setDraft(undefined);setSel(undefined);}
      else if(k==="[" || k==="]" || k==="pageup" || k==="pagedown") go(shift(day,view,k==="]"||k==="pagedown"?1:-1),view);
      else if(k==="t") go(today,view);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown",on);
    return ()=>window.removeEventListener("keydown",on);
  });
  // Ohne verbundenen Kalender führt „Connect a calendar“ direkt zu dem, was einen Kalender verbindet (Abnahme K2,
  // 22.12.2026), nicht zur ganzen Liste der Verbindungen.
  const settings=()=>{ if(external===0) connectIntent.set("part:calendar"); onNavigate({name:"settings",page:"my-connections"}); };
  const unit=view==="list"?"week":view;
  const title=titleFor(view,day,from,to);
  return <div className="content cal-planner" data-testid="calendar-screen">
    <AreaKeys testID="calendar-keys" hints={[{keys:"D W M Y L",label:"view"},{keys:"F",label:"find"},{keys:"J / K",label:"move"},{keys:"Enter",label:preview?"apply":"open"},...(current && notesEnabled && !preview?[{keys:"Shift+Enter",label:"notes"}]:[]),...(canNudge?[{keys:"Shift+Arrows",label:"move event"}]:[]),{keys:"N",label:"new event"},{keys:"[ / ]",label:unit},{keys:"T",label:"today"}]} />
    <AreaSidebar label="Calendar">
      <MiniMonth day={day} first={first} now={now} onSelect={d=>go(d,view==="year" || view==="month"?"day":view)} />
        <AreaSection label="Calendars">
          <BasedNavRow label="All calendars" icon={<Icon name="calendar" size={16} />} current={included.length === choices.length} onClick={() => hiddenCalendarIDs.set([])} testID="calendar-all" />
          {choices.map((c) => <div key={c.id} className="calendar-source"><BasedCheck label={c.name} checked={included.includes(c)} onChange={() => toggle(c.id)} /></div>)}
        </AreaSection>
        {commandVisible("calls") ? <AreaSection label="Meetings">
          <BasedNavRow label="Meetings" icon={<Icon name="phone" size={16} />} onClick={() => onNavigate({ name: "meetings" })} />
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
            {from===today && (view==="week"||view==="list")?" · next 7 days":null}</>}
            </span>
          {nextSlot?<BasedButton variant="ghost" label={"Free "+(startOfDay(nextSlot.startMs)===today?"today":new Date(nextSlot.startMs).toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"}))+" · "+clock(nextSlot.startMs)+"–"+clock(nextSlot.endMs)}
            onClick={()=>create({defaultStart:nextSlot.startMs,defaultEnd:nextSlot.endMs})}/>:null}</div>
        </div>
        <div className="cal-step">
          <BasedIconButton label={"Previous "+unit} icon={<Icon name="back" size={16}/>} onClick={()=>go(shift(day,view,-1),view)} />
          <BasedButton label="Today" variant="ghost" disabled={today===day} onClick={()=>go(today,view)} />
          <BasedIconButton label={"Next "+unit} icon={<Icon name="forward" size={16}/>} onClick={()=>go(shift(day,view,1),view)} />
        </div>
      </header>
      <div className="cal-toolbar cal-controls">
        <BasedSwitcher label="Calendar view" value={view} items={modes} onChange={v=>go(day,v as View)} />
        <div className="cal-actions">
          <BasedIconButton label="Search events" icon={<Icon name="search" size={16}/>} pressed={search} onClick={()=>{setSearch(!search);setQuery("");}} />
          {hasLocal?<BasedIconButton label="Schedule a task" icon={<Icon name="tasks" size={16}/>} pressed={showTasks} onClick={()=>setShowTasks(!showTasks)} />:null}
        </div>
      </div>
      </div>
      {search?<div className="cal-controls-search"><BasedField label="Search visible dates" value={query} onChange={value=>{setQuery(value);setSel(undefined);setDraft(undefined);}} placeholder="Title, guest, location, calendar or link" autoFocus /></div>:null}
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
        if(delta) go(shift(day,view,delta),view);
      }}>
        {s.loaded && count>0 && !included.length ? <BasedEmpty icon={<Icon name="calendar" />} title="All calendars hidden" description="Your time stays reserved when you hide a calendar." action={{label:"Show all",onClick:()=>hiddenCalendarIDs.set([])}} /> :
          s.loaded && count===0?<BasedEmpty icon={<Icon name="calendar" />} title="No calendars connected" description="Connect a calendar to see events here and on Home." action={{label:"Connect a calendar",onClick:settings}} testID="calendar-empty" />:
          <CalendarGrid narrow={!!(dialog || panel) && view !== "day"} {...{loading,day,first,from,now,view,zone,task,go,move,conflicts}} events={visible} selected={sel} writable={canWrite&&!moving} open={pick} edit={setDialog}
            color={id=>Math.max(0,choices.findIndex(c=>c.id===id))%5} />}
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
          <BasedButton label="Cancel" variant="ghost" onClick={()=>{setDraft(undefined);body.current?.focus();}} />
          <BasedButton label={current.seriesID ? "Move occurrence" : "Move event"} disabled={moving} onClick={apply} />
        </div> : <>
          <EventActions value={current.url ?? ""} location={current.location} notes={current.notes}
            onMeetingNotes={notesEnabled ? () => openNotes(current) : undefined} />
          <BasedButton label="Open" onClick={() => pick(current)} />
        </>}
      </section>}
    </div>
    <BasedToast open={notice!==undefined} onClose={()=>showToast(undefined)} testID="calendar-toast">{notice??""}</BasedToast>
  </div>;
}
