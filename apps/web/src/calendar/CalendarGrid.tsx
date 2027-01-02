// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent } from "react";
import type { CalendarEvent } from "@based/brain/calendar";
import { BasedButton, BasedCheck, BasedIconButton } from "@based/ui/astryx";
import { dueDate, taskHint, taskKey, type DayTask } from "./dayTasks.js";
import { MONTH_ROWS_MIN, shareRows, useMonthRows, weekRows } from "./monthRoom.js";
import { Icon } from "../icons.js";
import { ZOOM_MAX, ZOOM_MIN, type WorkHours } from "../shell/storage.js";
import { firstVisibleMinute, atMinutes, clock, dayEntries, eventKey, minutes, nextDay, place, range, shiftMonth, gridDays, shiftedEnd, startOfDay, weekDates, type Editor, type Task, type View, droppedStart } from "./planner.js";

/** So lange nach dem Anlegen gilt ein weiterer Klick als zweiter Teil eines Doppelklicks (ms). */
const DOUBLE_CLICK=500;
/** So weit darf die Hand dabei verrutschen; weiter weg beginnt eine neue Auswahl. */
const SAME_SPOT=8;
/** So viele Aufgaben eines Tages zeigt die Liste auf einmal. */
const TASK_PAGE=100;

/** Steht eine Spalte neben der Woche, reicht der Tag: der Monat steht schon im Kopf. */
const shortDate = new Intl.DateTimeFormat("en-US",{weekday:"short",day:"numeric",month:"short"});
const longDate = new Intl.DateTimeFormat("en-US",{weekday:"long",day:"numeric",month:"long",year:"numeric"});
const monthDay = new Intl.DateTimeFormat("en-US",{day:"numeric",month:"short"});
const weekday = new Intl.DateTimeFormat("en-US",{weekday:"short"});
/** „Fri 1“; `Intl` schriebe im Englischen der USA „1 Fri“. */
const dayOnly = (day:number) => weekday.format(day)+" "+new Date(day).getDate();
const weekend = (date:number) => [0,6].includes(new Date(date).getDay());
const hours = Array.from({length:24},(_,i)=>i);
const pct = (min:number) => min/14.4+"%";
const keyForDay = (day:number) => longDate.format(day);
const timeRange = (e:CalendarEvent) => e.allDay ? "All day" : clock(e.startMs)+" – "+clock(e.endMs);

interface GridProps {
  narrow?: boolean;
  loading:boolean; day:number; first:number; from:number; now:number; view:View; events:CalendarEvent[];
  conflicts:Set<string>; writable:boolean; zone:string; selected:string | undefined;
  /** Mehrere gewählte Termine (⌘-Klick, Umschalt-Klick, X, ⌘A). */
  group:ReadonlySet<string>; mark:(item:CalendarEvent,how:"toggle"|"range")=>void;
  /** Höhe einer Stunde (1 = normal) und Arbeitszeit in vollen Stunden. */
  zoom:number; setZoom:(zoom:number)=>void; work:WorkHours|null;
  open:(item:CalendarEvent)=>void; edit:(value:Editor)=>void;
  move:(e:CalendarEvent,start:number,end:number,copy?:boolean)=>void; movable:(e:CalendarEvent)=>boolean;
  /** Spalten (Tag, Woche) bzw. Zellen (Monat). `flow`: Monatsansicht mit eigener Wochenzahl, ohne festen Monat. */
  count:number; flow?:boolean; go:(day:number,view:View)=>void;
  /** Alle Aufgaben eines Tages in der Liste; von dort führt ein Knopf zurück. */
  showList:(day:number)=>void;
  /** `false`: die Wochenansicht zeigt Samstag und Sonntag nicht. */
  weekends?:boolean;
  task: { current:Task | undefined }; color:(id?:string)=>number;
  /** Fällige Aufgaben je Tag (dayTasks.ts). Ohne `finish` (nur lesen) stehen sie ohne Häkchen da. */
  /** Mehr als ein Kalender: nur dann steht der Name des Kalenders an der Zeile der Liste. */
  several?:boolean;
  tasks?:Map<number,DayTask[]>; finish?:((t:DayTask)=>void)|undefined; openTask?:(t:DayTask)=>void;
  /** Liste: gewählte Aufgaben (Kennung der Zeile); ⌘- und Umschalt-Klick wählen, statt abzuhaken. */
  pickedTasks?:ReadonlySet<string>; markTask?:((t:DayTask,how:"toggle"|"range")=>void)|undefined;
}

export function MiniMonth({day,first,onSelect,now,marked,month}:{
  day:number;first:number;now:number;onSelect:(day:number)=>void;marked?:Set<number>;month?:number
}) {
  const [position,setPosition]=useState(day);
  useEffect(()=>setPosition(day),[day]);
  const current=month ?? position;
  const from=range(current,"month",first).from;
  const days=weekDates(from,42);
  const caption=new Date(current).toLocaleDateString("en-US",month ? {month:"long"} : {month:"short",year:"numeric"});
  const today=startOfDay(now);
  return <section className="cal-mini" aria-label={caption}>
    <div className="cal-mini-bar">
      {month===undefined ? <BasedIconButton label="Earlier month" icon={<Icon name="back" size={16} />} onClick={()=>setPosition(shiftMonth(current,-1))}/> : null}
      <BasedButton variant="ghost" label={caption} onClick={()=>onSelect(current)} />
      {month===undefined ? <BasedIconButton label="Later month" icon={<Icon name="forward" size={16} />} onClick={()=>setPosition(shiftMonth(current,1))}/> : null}
    </div>
    <div className="cal-mini-body" role="grid" aria-label={caption}>
      {days.slice(0,7).map(d=><span key={d} className="t-meta" role="columnheader">{weekday.format(d).slice(0,1)}</span>)}
      {days.map(d=><span key={d} className="cal-mini-day" role="gridcell" tabIndex={d===current ? 0:-1} aria-label={keyForDay(d)}
        aria-selected={d===day} aria-current={d===today?"date":undefined} data-out={new Date(d).getMonth()!==new Date(current).getMonth()||undefined}
        data-busy={marked?.has(d)||undefined} onClick={()=>onSelect(d)}
        onKeyDown={(ev)=>{
          const delta=({ArrowLeft:-1,ArrowRight:1,ArrowDown:7,ArrowUp:-7} as Record<string,number>)[ev.key];
          if(delta) {
            ev.preventDefault();
            const target=ev.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="gridcell"]')[days.indexOf(d)+delta];
            if(target) target.focus(); else onSelect(nextDay(d,delta));
          } else if(ev.key==="Enter" || ev.key===" ") { ev.preventDefault();onSelect(d); }
        }}>{new Date(d).getDate()}</span>)}
    </div>
  </section>;
}

type Drag = {item:CalendarEvent; offset:number};
// `to` ist der Tag unter dem Zeiger, wenn über Tage hinweg gezogen wird (wie in BusyCal); fehlt er, gilt `day`.
type Select = {day:number; start:number; end:number; to?:number; item?:CalendarEvent};
/** Anfang und Ende einer Auswahl als Zeitpunkte, in zeitlicher Folge (rückwärts gezogen zählt genauso). */
const span = (s:Select) => {
  const a=atMinutes(s.day,s.start), b=atMinutes(s.to??s.day,s.end);
  return a<=b ? {from:a,to:b} : {from:b,to:a};
};
const position = (el:HTMLElement, y:number, snap=15) => {
  const rect=el.getBoundingClientRect();
  return Math.min(1440-snap,Math.max(0,Math.floor((y-rect.top)/rect.height*1440/snap)*snap));
};
const keyboard = (open:()=>void) => (e:React.KeyboardEvent<HTMLElement>)=>{
  if (e.key==="Enter" || e.key===" ") {e.preventDefault(); e.stopPropagation(); open();}
};
export function CalendarGrid(p:GridProps) {
  const {view,day,from,now,events,first}=p;
  const days=useMemo(()=>gridDays(from,p.count,view,p.weekends),[from,view,p.count,p.weekends]);
  const today=startOfDay(now);
  const dragged=useRef<Drag | undefined>(undefined);
  const pointer=useRef("");
  const made=useRef({at:-Infinity,x:0,y:0});
  const [selection,setSelection]=useState<Select>();
  const [over,setOver]=useState<{day:number;min?:number}>();
  // Ganztagszeile: mit der Maus über mehrere Tage ziehen legt einen mehrtägigen Termin an.
  const [whole,setWhole]=useState<{from:number;to:number}>();
  const canvas=useRef<HTMLDivElement>(null);
  const timeline=useRef<HTMLDivElement>(null);
  // Zoomen: die Uhrzeit unter dem Zeiger (bei Tasten die in der Mitte) bleibt, wo sie ist.
  const anchor=useRef<number|undefined>(undefined);
  const shownHeight=useRef(0);
  const frame=useRef<number|undefined>(undefined);
  const zoomNow=useRef({zoom:p.zoom,set:p.setZoom});
  zoomNow.current={zoom:frame.current!==undefined?zoomNow.current.zoom:p.zoom,set:p.setZoom};
  const headHeight=()=>canvas.current?.querySelector<HTMLElement>(".cal-grid-head")?.offsetHeight ?? 0;
  const zoomTo=(zoom:number,clientY?:number)=>{
    const next=Math.min(ZOOM_MAX,Math.max(ZOOM_MIN,zoom));
    if(next===zoomNow.current.zoom) return;
    anchor.current=clientY===undefined || !canvas.current ? undefined : clientY-canvas.current.getBoundingClientRect().top-headHeight();
    zoomNow.current.zoom=next;
    // Das Trackpad meldet öfter, als ein Bild gezeichnet wird.
    frame.current??=requestAnimationFrame(()=>{frame.current=undefined;zoomNow.current.set(Math.round(zoomNow.current.zoom*100)/100);});
  };
  const timed=view==="day" || view==="week";
  useLayoutEffect(()=>{
    const box=canvas.current, height=timeline.current?.offsetHeight ?? 0, before=shownHeight.current;
    shownHeight.current=height;
    if(!box || !height || !before || height===before) return;
    const at=anchor.current ?? (box.clientHeight-headHeight())/2;
    anchor.current=undefined;
    box.scrollTop=Math.max(0,(box.scrollTop+at)*height/before-at);
  },[p.zoom,timed]);
  // Zwei Finger auf dem Trackpad: Chromium meldet das als Rad mit Strg, WebKit (Safari, Mac-App) als Geste.
  useEffect(()=>{
    const box=canvas.current;
    if(!box || !timed) return;
    let start=1;
    const wheel=(e:WheelEvent)=>{ if(!e.ctrlKey) return; e.preventDefault(); zoomTo(zoomNow.current.zoom*Math.exp(-Math.max(-50,Math.min(50,e.deltaY))/100),e.clientY); };
    type Pinch=Event&{scale:number;clientY:number};
    const begin=(e:Event)=>{ e.preventDefault(); start=zoomNow.current.zoom; };
    const pinch=(e:Event)=>{ e.preventDefault(); zoomTo(start*(e as Pinch).scale,(e as Pinch).clientY); };
    box.addEventListener("wheel",wheel,{passive:false});
    box.addEventListener("gesturestart",begin);
    box.addEventListener("gesturechange",pinch);
    return ()=>{ box.removeEventListener("wheel",wheel); box.removeEventListener("gesturestart",begin); box.removeEventListener("gesturechange",pinch); };
  },[timed]);
  const pull=useRef<{y:number;zoom:number}|undefined>(undefined);
  const selected=useRef<HTMLDivElement>(null);
  const zoneClock=useMemo(()=> p.zone ? new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit", timeZone:p.zone}):null,[p.zone]);
  const month=useRef<HTMLDivElement>(null);
  // Ein voller Tag klappt an seinem Platz auf (Astra, 26.12.2026, Befund 22: „+4“ öffnete die Liste über sieben Tage, und
  // Zurück verließ den Kalender). Monat und Tag bleiben, die Woche wird höher.
  const [unfolded,setUnfolded]=useState<number>();
  const [taskPages,setTaskPages]=useState<ReadonlyMap<number,number>>(new Map());
  useEffect(()=>setUnfolded(undefined),[from,view]);
  // Eine volle Woche bekommt mehr Höhe, leere Wochen bleiben niedrig.
  const weeks=useMemo(()=>view==="month" ? Array.from({length:Math.ceil(days.length/7)},(_,w)=>{
    const week=days.slice(w*7,w*7+7), total=(d:number)=>dayEntries(events,d).length+(p.tasks?.get(d)?.length??0);
    return Math.max(weekRows(week.map(total)),unfolded!==undefined && week.includes(unfolded)?total(unfolded):0);
  }) : [],[view,days,events,p.tasks,unfolded]);
  const monthRows=useMonthRows(month,view==="month",weeks);
  const yearDays=useMemo(()=>{
    const busy=new Set<number>();
    if(view==="year") for(const e of events) {
      const limit=shiftMonth(from,12);
      for(let d=Math.max(from,startOfDay(e.startMs));d<Math.min(limit,e.endMs);d=nextDay(d)) busy.add(d);
    }
    return busy;
  },[events,from,view]);
  const scrolled = useRef<string | undefined>(undefined);
  useEffect(()=>{
    const windowKey = view + ":" + from + ":" + today;
    if (!canvas.current || !timeline.current) { scrolled.current = undefined; return; }
    // Wait for the initial range. Refreshes, filters and edits must not reset manual scrolling.
    // Ohne Höhe (Bereich noch verdeckt oder nicht ausgelegt) griffe das Rollen ins Leere und gälte doch als erledigt:
    // dann später noch einmal (`now` tickt jede Minute, die Größe ändert sich beim Einblenden).
    if (p.loading || scrolled.current === windowKey || !canvas.current.clientHeight || !timeline.current.offsetHeight) return;
    scrolled.current = windowKey;
    if (!p.selected) {
      const hourHeight=timeline.current.offsetHeight/24;
      const visible=canvas.current.clientHeight-(canvas.current.querySelector(".cal-grid-head")?.clientHeight ?? 0);
      const start=firstVisibleMinute(now, days.includes(today), events, Math.max(100,visible) * 60 / Math.max(1,hourHeight)) / 60 * hourHeight;
      canvas.current.scrollTop=Math.max(0,start-10); // die Zahl steht mittig auf ihrer Linie
      if(view==="week" && days.includes(today)) {
        const width=timeline.current.offsetWidth/days.length;
        canvas.current.scrollLeft=Math.max(0,(days.indexOf(today)-1)*width);
      }
    }
  },[days,today,view,from,p.loading,p.selected,events,now]);
  // Quick Find can select an event before its date range arrives.
  const selectedStart = p.selected ? events.find(e => eventKey(e) === p.selected)?.startMs : undefined;
  useLayoutEffect(() => {
    const chip = selected.current;
    if (!p.selected || !chip) return;
    const reveal = () => {
      // On phones month cells display a count. Their event chips have no scroll box.
      const target = chip.getClientRects().length ? chip : chip.closest(".cal-date");
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    reveal();
    const box = canvas.current;
    if (!box || !chip.dataset.timed) return;
    // Closing the editor adds the selection bar below the grid. Recover a chip
    // clipped by the new bottom edge, but leave a manual scroll elsewhere alone.
    let height = box.clientHeight;
    const observer = new ResizeObserver(() => {
      const before = height;
      height = box.clientHeight;
      if (!height || height === before) return;
      const top = box.getBoundingClientRect().top;
      const rect = chip.getBoundingClientRect();
      if (!before || (height < before && rect.top < top + before && rect.bottom > top + height)) reveal();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [p.selected, p.loading, selectedStart, view]);
  if(view==="year") return <div className="cal-year">
    {Array.from({length:12},(_,i)=><MiniMonth key={i} day={day} first={first} now={now} month={shiftMonth(from,i)} marked={yearDays}
      onSelect={(d)=>p.go(d,"month")}/>)}
  </div>;
  // Im Raster zählt die Breite: dort nur Häkchen und Titel. In der Liste führt ein Knopf zur Aufgabe.
  const due=(d:number,limit=Infinity,roomy=false,rest=true)=>{
    const rows=p.tasks?.get(d) ?? [];
    if(!rows.length) return null;
    // In der Liste kommen sehr volle Tage in Portionen: 550 Zeilen auf einmal halten das Fenster über eine Sekunde an.
    if(roomy) limit=Math.max(limit,taskPages.get(d) ?? TASK_PAGE,rows.findIndex(t=>p.selected===taskKey(t))+1);
    const more=roomy ? Math.min(TASK_PAGE,rows.length-limit) : rows.length-limit;
    return <div className="cal-due" role="group" aria-label={"Tasks due "+keyForDay(d)} onClick={ev=>ev.stopPropagation()}>
      {rows.slice(0,limit).map(t=><div key={t.rowID} className="cal-due-task" data-overdue={t.overdue||undefined}
        data-selected={(roomy && p.selected===taskKey(t))||undefined} data-picked={(roomy && p.pickedTasks?.has(t.rowID))||undefined} ref={roomy && p.selected===taskKey(t)?selected:null}
        onClickCapture={ev=>{ if(!roomy || !p.markTask || !(ev.metaKey||ev.ctrlKey||ev.shiftKey)) return; ev.preventDefault(); ev.stopPropagation(); globalThis.getSelection?.()?.removeAllRanges(); p.markTask(t,ev.shiftKey?"range":"toggle"); }}
        data-testid="calendar-due-task" title={t.title+" · "+taskHint(t)}>
        {p.finish ? <BasedCheck label={t.title} checked={false} onChange={()=>p.finish!(t)} /> : <span className="t-desc">{t.title}</span>}
        {t.overdue && roomy ? <span className="t-meta cal-due-date">{dueDate(t)}</span> : null}
        {p.openTask && roomy ? <BasedIconButton label={"Open task: "+t.title} icon={<Icon name="forward" size={14} />} onClick={()=>p.openTask!(t)} /> : null}
      </div>)}
      {rest && rows.length>limit ? roomy
        ? <BasedButton label={more<rows.length-limit?"Show "+more+" of "+(rows.length-limit)+" more":"Show "+more+" more"} variant="ghost" onClick={()=>setTaskPages(was=>new Map(was).set(d,limit+TASK_PAGE))} />
        : <BasedButton label={"+"+more+" more"} ariaLabel={"Show all "+rows.length+" tasks due "+keyForDay(d)} variant="ghost" onClick={()=>p.showList(d)} /> : null}
    </div>;
  };
  const picked=(e:CalendarEvent)=>p.group.has(eventKey(e))||undefined;
  // ⌘-Klick nimmt einen Termin dazu oder heraus, Umschalt-Klick alles bis zu ihm. Strg-Klick ist am Mac das Kontextmenü.
  const click=(ev:MouseEvent,e:CalendarEvent)=>{
    if(ev.metaKey || ev.ctrlKey || ev.shiftKey) globalThis.getSelection?.()?.removeAllRanges();
    return ev.metaKey || ev.ctrlKey ? p.mark(e,"toggle") : ev.shiftKey ? p.mark(e,"range") : p.open(e);
  };
  // Der Schlüssel gibt der Liste ein eigenes Element: Sonst erbte sie die Rollhöhe des Rasters (07:00 Uhr) und „+3 more“
  // zeigte einen späteren Tag als den angeklickten.
  if(view==="list") return <div key={"list:"+from} className="cal-list" data-testid="calendar-agenda">
    {events.length===0 && !days.some(d=>p.tasks?.get(d)?.length) ? <p className="t-desc">Nothing planned these seven days.</p> : null}
    {days.map(d=>{
      const rows=dayEntries(events,d);
      if(!rows.length && !p.tasks?.get(d)?.length) return null;
      return <section key={d}><h3 className="t-section">{longDate.format(d)}</h3>
        {due(d,0,true)}
        {rows.map(e=><div className="cal-list-item" key={eventKey(e)} onClick={ev=>click(ev,e)} onKeyDown={keyboard(()=>p.open(e))} role="button"
          tabIndex={0} data-selected={p.selected===eventKey(e)||undefined} data-picked={picked(e)} aria-pressed={p.group.size?!!picked(e):undefined} ref={p.selected===eventKey(e)?selected:null}>
          <span className="t-data">{timeRange(e)}</span><div><strong>{e.title}</strong>{p.conflicts.has(eventKey(e))?<span className="cal-clash t-meta"> · Overlap</span>:null}{e.location ? <p className="t-desc">{e.location}</p>:null}</div>
          {p.several ? <span className="t-meta">{e.calendar}</span> : null}
        </div>)}</section>;
    })}
  </div>;

  function dropDay(d:number, timed=false) {
    const valid=()=>p.writable && (!!p.task.current || (!!dragged.current && (!timed || !dragged.current.item.allDay)));
    return {
      onDragOver:(ev:DragEvent<HTMLDivElement>)=>{
        if(!valid()) return;
        ev.preventDefault();
        const min=timed ? position(ev.currentTarget,ev.clientY) : undefined;
        setOver({day:d,...(min!==undefined?{min}:{})});
      },
      onDragLeave:(ev:DragEvent<HTMLDivElement>)=>{if(!(ev.relatedTarget instanceof Node) || !ev.currentTarget.contains(ev.relatedTarget))setOver(undefined);},
      onDrop:(ev:DragEvent<HTMLDivElement>)=>{
        setOver(undefined);
        if(!valid()) return;
        ev.preventDefault(); ev.stopPropagation();
        const min=timed?position(ev.currentTarget,ev.clientY):9*60;
        if(p.task.current) {
          p.edit({scheduleTask:true,defaultTask:p.task.current,defaultStart:atMinutes(d,min)});
          p.task.current=undefined;return;
        }
        const drag=dragged.current;
        if(!drag) return;
        const e=drag.item;
        const start=e.allDay ? d : timed ? droppedStart(e,d,min,drag.offset) : atMinutes(d,minutes(e.startMs));
        // Mit gedrückter Alt-Taste bleibt das Original stehen (BusyCal: Option-Ziehen dupliziert).
        if(start!==e.startMs || ev.altKey) p.move(e,start,shiftedEnd(e,start),ev.altKey);
        dragged.current=undefined;
      },
    };
  }
  function chip(e:CalendarEvent,style?:CSSProperties,compact=false,on?:number) {
    const draggable=p.movable(e)&&p.writable;
    const clash=p.conflicts.has(eventKey(e));
    const description=[timeRange(e),e.title,e.location,e.calendar,clash?"Overlaps another event":undefined,e.free?"Free":undefined].filter(Boolean).join(" · ");
    return <div key={eventKey(e)} className="cal-event" style={style} role="button" tabIndex={0} title={description} aria-label={description}
      data-conflict={clash||undefined} data-calendar={p.color(e.calendarID)} data-free={e.free||undefined} data-selected={p.selected===eventKey(e)||undefined} data-picked={picked(e)} aria-pressed={p.group.size?!!picked(e):undefined}
      ref={p.selected===eventKey(e)?selected:null} data-compact={compact||undefined} data-timed={!compact||undefined} data-testid={e.ref?"agenda-editable":"agenda-event"}
      onClick={(ev)=>{ev.stopPropagation();click(ev,e);}} onKeyDown={keyboard(()=>p.open(e))}
      draggable={draggable} onDragStart={(ev)=>{
        ev.stopPropagation();
        ev.dataTransfer.setData("application/x-based-calendar","move"); ev.dataTransfer.effectAllowed="copyMove";
        // Vom wirklichen Beginn bis zum Griff: das Stück am Folgetag beginnt erst um Mitternacht.
        const col=compact?null:ev.currentTarget.closest<HTMLElement>(".cal-hours"), piece=on??startOfDay(e.startMs);
        const held=col ? Math.round((piece-startOfDay(e.startMs))/86400000)*1440+position(col,ev.clientY,1)-minutes(e.startMs) : 0;
        const offset=Math.floor(Math.max(0,held)/15)*15;
        dragged.current={item:e,offset};
      }} onDragEnd={()=>{dragged.current=undefined;setOver(undefined);}}>
      {compact && !e.allDay ? <span className="t-meta">{clock(e.startMs)} </span>:null}
      <strong>{clash?<span className="cal-clash" aria-hidden="true">! </span>:null}{e.taskID?"Task · ":""}{e.title}</strong>
      {!compact ? <span className="t-meta">{timeRange(e)}{e.location?<span className="cal-place"> · {e.location}</span>:null}</span>:null}
      {!compact && draggable && (on===undefined ? startOfDay(e.startMs)===startOfDay(e.endMs-1) : on===startOfDay(e.endMs-1)) ? <span className="cal-resize" title="Drag to change end time" draggable={false}
        onPointerDown={(ev)=>{
          if(ev.button!==0 || ev.pointerType==="touch") return;
          ev.stopPropagation();ev.preventDefault();
          const col=ev.currentTarget.closest<HTMLElement>(".cal-hours");
          if(!col) return;
          col.setPointerCapture(ev.pointerId);
          setSelection({day:startOfDay(e.startMs),start:minutes(e.startMs),to:startOfDay(e.endMs-1),end:minutes(e.endMs)||1440,item:e});
        }} />:null}
    </div>;
  }
  const dayButton=(d:number, short=false)=><BasedButton label={short?(p.flow && new Date(d).getDate()===1?monthDay.format(d):String(new Date(d).getDate())):p.narrow||days.length>=7?dayOnly(d):shortDate.format(d)} ariaLabel={keyForDay(d)}
    variant={d===today?"primary":"ghost"} onClick={()=>p.go(d,"day")} />;
  if(view==="month") return <div ref={month} className="cal-month" style={{"--weeks":weeks.map(n=>`minmax(calc(var(--month-head) + var(--month-line) * ${n}), 1fr)`).join(" ")} as CSSProperties} role="grid" aria-label="Month">
    {days.slice(0,7).map(d=><span key={d} role="columnheader" className="t-meta">{weekday.format(d)}</span>)}
    {days.map((d,i)=>{
      const items=dayEntries(events,d);
      // Die Zelle zeigt, was hineinpasst; was fehlt, steht als eine Zahl neben dem Datum und klappt den Tag hier auf.
      const tasks=p.tasks?.get(d)?.length ?? 0;
      const open=unfolded===d;
      const fits=open ? {events:items.length,tasks} : shareRows(Math.max(MONTH_ROWS_MIN,monthRows[Math.floor(i/7)]??weeks[Math.floor(i/7)]!),items.length,tasks);
      const shown=items.slice(0,fits.events);
      const hidden=items.length+tasks-fits.events-fits.tasks;
      // Keep a keyboard selection beyond the visible events in view.
      const selected=p.selected && items.find(e=>eventKey(e)===p.selected);
      if(selected && !shown.includes(selected)) shown[Math.max(0,shown.length-1)]=selected;
      return <div key={d} role="gridcell" aria-label={keyForDay(d)} className="cal-date" data-dim={(!p.flow && new Date(day).getMonth()!==new Date(d).getMonth())||undefined}
        data-weekend={weekend(d)||undefined} data-over={over?.day===d||undefined} data-today={d===today||undefined} data-unfolded={open||undefined} {...dropDay(d)}
        onClick={ev=>{ if(ev.target===ev.currentTarget && p.writable && ev.detail<2) p.edit({defaultStart:atMinutes(d,540)}); }}>
        {dayButton(d,true)}
        {shown.map(e=>chip(e,undefined,true))}
        {hidden>0 ? <BasedButton label={"+"+hidden} ariaLabel={`Show all ${items.length+tasks} on ${keyForDay(d)}`} variant="ghost" onClick={()=>setUnfolded(d)} />
          : open ? <BasedIconButton label={`Show less on ${keyForDay(d)}`} icon={<Icon name="up" size={16} />} onClick={()=>setUnfolded(undefined)} />:null}
        {fits.tasks ? due(d,fits.tasks,false,false) : null}
        {items.length+tasks ? <span className="cal-mobile-count t-meta" data-conflict={items.some(e=>p.conflicts.has(eventKey(e)))||undefined}>{items.length+tasks}</span> : null}
      </div>;
    })}
  </div>;
  const allDay=days.map((d)=>dayEntries(events,d).filter((e)=>e.allDay));
  const stop=(ev:PointerEvent<HTMLDivElement>)=>{
    if(!selection || !ev.currentTarget.hasPointerCapture(ev.pointerId)) return;
    const {start,end,item}=selection;
    setSelection(undefined);
    ev.currentTarget.releasePointerCapture(ev.pointerId);
    if(item) {
      const finish=Math.max(item.startMs+15*60000,atMinutes(selection.to??selection.day,Math.min(1440,end)));
      if(item.endMs!==finish) p.move(item,item.startMs,finish);
    } else {
      made.current={at:performance.now(),x:ev.clientX,y:ev.clientY};
      const at=span(selection), same=at.from===at.to;
      p.edit({defaultStart:at.from,defaultEnd:atMinutes(startOfDay(at.to),minutes(at.to)+(same&&start===end?60:15))});
    }
  };
  /** Der Tag unter dem Zeiger: die Spalten von Kopf und Raster sind gleich breit. */
  const dayAt=(x:number)=>{
    const box=timeline.current?.getBoundingClientRect();
    if(!box || !box.width) return days[0]!;
    return days[Math.max(0,Math.min(days.length-1,Math.floor((x-box.left)/(box.width/days.length))))]!;
  };
  /** Der Teil der Auswahl an diesem Tag in Minuten, oder nichts. */
  const part=(s:Select,d:number)=>{
    const at=span(s);
    const a=s.item ? s.item.startMs : at.from;
    const b=s.item ? Math.max(a+15*60000,atMinutes(s.to??s.day,s.end)) : atMinutes(startOfDay(at.to),minutes(at.to)+(at.from===at.to?60:15));
    if(b<=d || a>=nextDay(d)) return undefined;
    // Über mehrere Tage steht die ganze Spanne einmal, am ersten sichtbaren Tag; die übrigen Teile bleiben still.
    const several=startOfDay(a)!==startOfDay(b-1), first=a>=d || d===days[0];
    const label=!several ? clock(a)+" – "+clock(b) : first ? weekday.format(a)+" "+clock(a)+" – "+weekday.format(b-1)+" "+clock(b) : "";
    return {a:a<=d?0:minutes(a),b:b>=nextDay(d)?1440:minutes(b),label};
  };
  // Der erste Klick öffnet das Formular daneben, dabei werden die Spalten schmaler. Der zweite Klick eines Doppelklicks
  // träfe dann einen anderen Tag und legte den Termin dort an.
  const secondClick=(ev:PointerEvent|MouseEvent)=>{
    const m=made.current;
    if(performance.now()-m.at<DOUBLE_CLICK && Math.hypot(ev.clientX-m.x,ev.clientY-m.y)<SAME_SPOT) { ev.preventDefault(); ev.stopPropagation(); }
  };
  return <div ref={canvas} className="cal-scroll" aria-label="Time grid" data-count={days.length} onPointerDownCapture={secondClick} onClickCapture={ev=>{ if(ev.detail>1) secondClick(ev); }}>
    <div className="cal-layout" data-wide={!!zoneClock||undefined} data-days={days.length} data-many={days.length>7||undefined} data-low={p.zoom<0.75||undefined} style={{"--cal-columns":days.length,"--zoom":p.zoom} as CSSProperties}>
      <div className="cal-grid-head">
        <div className="cal-zone t-meta">{zoneClock ? <span>{p.zone.split("/").at(-1)?.replaceAll("_"," ")}</span>:null}{zoneClock ? <span>Local</span>:null}</div>
        {days.map(d=><div className="cal-day" key={d} data-today={d===today||undefined}>{dayButton(d)}</div>)}
        <div className="cal-zone t-meta">All day</div>
        {days.map((d,i)=><div key={"all"+d} className="cal-whole" data-over={over?.day===d&&over.min===undefined || (whole && d>=Math.min(whole.from,whole.to) && d<=Math.max(whole.from,whole.to)) || undefined} {...dropDay(d)}
          onPointerDown={ev=>{
            pointer.current=ev.pointerType;
            if(!p.writable || ev.button!==0 || ev.target!==ev.currentTarget || ev.pointerType==="touch") return;
            ev.preventDefault();
            ev.currentTarget.setPointerCapture(ev.pointerId);
            setWhole({from:d,to:d});
          }} onPointerMove={ev=>{
            if(!whole || !ev.currentTarget.hasPointerCapture(ev.pointerId)) return;
            const to=dayAt(ev.clientX);
            if(to!==whole.to) setWhole({...whole,to});
          }} onPointerUp={ev=>{
            if(!whole || !ev.currentTarget.hasPointerCapture(ev.pointerId)) return;
            ev.currentTarget.releasePointerCapture(ev.pointerId);
            setWhole(undefined);
            made.current={at:performance.now(),x:ev.clientX,y:ev.clientY};
            p.edit({defaultStart:Math.min(whole.from,whole.to),defaultEnd:nextDay(Math.max(whole.from,whole.to)),defaultAllDay:true});
          }} onPointerCancel={()=>setWhole(undefined)}
          onClick={ev=>{if(ev.target===ev.currentTarget && p.writable && pointer.current==="touch")p.edit({defaultStart:d,defaultEnd:nextDay(d),defaultAllDay:true});}}>
          {allDay[i]!.map(e=>chip(e,undefined,true))}
          {due(d,days.length>7?2:3)}
        </div>)}
      </div>
      <div className="cal-time-labels" aria-hidden="true" title="Drag to change the height of the hours, double-click to reset"
        onPointerDown={ev=>{
          if(ev.button!==0 || ev.pointerType==="touch") return;
          ev.preventDefault();
          ev.currentTarget.setPointerCapture(ev.pointerId);
          pull.current={y:ev.clientY,zoom:p.zoom};
        }} onPointerMove={ev=>{
          // Die gegriffene Uhrzeit folgt dem Zeiger, der obere Rand der Ansicht bleibt stehen.
          const from=pull.current;
          if(!from || !canvas.current) return;
          const top=canvas.current.getBoundingClientRect().top+headHeight();
          const near=Math.max(60,from.y-top);
          if(Math.abs(ev.clientY-from.y)>2 || p.zoom!==from.zoom) zoomTo(from.zoom*Math.max(0.1,near+ev.clientY-from.y)/near,top);
        }} onPointerUp={()=>{pull.current=undefined;}} onPointerCancel={()=>{pull.current=undefined;}} onDoubleClick={ev=>zoomTo(1,ev.clientY)}>
        {hours.map(h=><div key={h} className="t-meta">{zoneClock?<span>{zoneClock.format(atMinutes(from,h*60))}</span>:null}<span>{String(h).padStart(2,"0")}:00</span></div>)}
      </div>
      <div className="cal-lanes" ref={timeline}>
        {days.map(d=>{
          const sel=selection ? part(selection,d) : undefined;
          const focus=over?.day===d?over.min:undefined;
          return <div className="cal-hours" key={d} data-weekend={weekend(d)||undefined} data-today={d===today||undefined} data-editable={p.writable||undefined}
            aria-label={keyForDay(d)} {...dropDay(d,true)}
            onPointerDown={ev=>{
              pointer.current=ev.pointerType;
              if(!p.writable || ev.button!==0 || ev.target!==ev.currentTarget || ev.pointerType==="touch") return;
              ev.preventDefault();
              const start=position(ev.currentTarget,ev.clientY);
              ev.currentTarget.setPointerCapture(ev.pointerId);
              setSelection({day:d,start,end:start});
            }} onPointerMove={ev=>{
              if(!selection || !ev.currentTarget.hasPointerCapture(ev.pointerId)) return;
              // Mit gehaltener Maus in eine andere Spalte: der Termin reicht über die Tage dazwischen.
              const end=position(ev.currentTarget,ev.clientY), to=dayAt(ev.clientX);
              if(selection.end!==end || (selection.to??selection.day)!==to) setSelection({...selection,end,to});
            }} onPointerUp={stop} onPointerCancel={()=>setSelection(undefined)}
            onClick={ev=>{if(p.writable && ev.target===ev.currentTarget && pointer.current==="touch")
              p.edit({defaultStart:atMinutes(d,position(ev.currentTarget,ev.clientY))});}}>
            {p.work && !weekend(d) ? <>
              {p.work.from>0 ? <div className="cal-off" style={{top:0,height:pct(p.work.from*60)}} /> : null}
              {p.work.to<24 ? <div className="cal-off" style={{top:pct(p.work.to*60),bottom:0}} /> : null}
            </> : null}
            {place(events,d,24/Math.min(1,p.zoom)).map(({item,from:a,to:b,column,columns})=>chip(item,{top:pct(a),height:"calc("+pct(b-a)+" - 1px)",left:100*column/columns+"%",width:"calc("+100/columns+"% - 2px)"},false,d))}
            {sel ? <div className="cal-selection t-meta" data-testid="calendar-selection" style={{top:pct(sel.a),height:pct(sel.b-sel.a)}}>
              {sel.label}</div> : null}
            {focus!==undefined ? <div className="cal-selection t-meta" style={{top:pct(focus),height:pct(60)}}>{clock(atMinutes(d,focus))}</div> : null}
            {d===today ? <div className="cal-now" style={{top:pct(minutes(now))}}><span>{clock(now)}</span></div>:null}
          </div>;
        })}
      </div>
    </div>
  </div>;
}
