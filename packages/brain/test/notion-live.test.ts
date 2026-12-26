// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect,test } from "vitest";
import { LiveNotion, notionLink, NotionConflict, notionDrafts, proposeNotion, clearNotion } from "../src/mcp/notion-live.js";
const id="11111111-2222-4333-8444-555555555555";
function setup(){
  const doc={id,title:"Invented",content:"This is gold",properties:{Season:"Spring"}};
  const calls:string[]=[];
  const flags={offline:false,denied:false,busy:false,timeout:false,connected:true};
  const api=new LiveNotion({
    status:"ready",
    tools:["fetch","search","update-page","create-pages","query-data-sources"].map(name=>({name:"notion-"+name,description:name,inputSchema:{},readOnly:!name.includes("-page")})),
    async call(name,args){
      calls.push(name);
      if(flags.offline)throw new Error("Offline");
      if(flags.denied)return {text:"403 forbidden",isError:true};
      if(flags.busy)return {text:'{"code":"rate_limited","retry_after":33}',isError:true};
      if(name==="notion-update-page"){
        const {properties}=args as {properties?:Record<string,string>};
        Object.assign(doc.properties,properties);
        if(flags.timeout)throw new Error("timed out");
      }
      if(name==="notion-create-pages" && flags.timeout)throw new Error("timed out");
      return {text:JSON.stringify(name==="notion-search"?{results:[doc]}:name==="notion-query-data-sources"?{rows:[{url:"https://notion.so/"+id,Season:"Autumn"}]}:doc),isError:false};
    }
  },()=>flags.connected);
  return {api,doc,calls,flags};
}
const change={kind:"property",key:"Season",value:"Summer"} as const;
test("links, rows and explicit review only",async()=>{
  const {api,calls}=setup();
  expect(notionLink("https://notion.so.evil.test/"+id)).toBeUndefined();
  expect((await api.search("https://www.notion.so/Test-"+id.replaceAll("-","")))[0]?.id).toBe(id);
  const page=await api.fetch(id);
  expect((await api.rows({...page,source:id,database:true})).rows[0]?.Season).toBe("Autumn");
  const no=api.review(page,change);
  await no.commit(false);
  await expect(no.commit(true)).rejects.toThrow("again");
  proposeNotion(api.conn,{page_id:id,...change});
  expect(notionDrafts(api.conn)).toHaveLength(1);
  clearNotion(api.conn);
  expect(notionDrafts(api.conn)).toHaveLength(0);
  expect(calls).not.toContain("notion-update-page");
});
test("concurrent change and lost permission never write",async()=>{
  const {api,calls,flags,doc}=setup(), page=await api.fetch(id);
  doc.content="Another edit";
  await expect(api.review(page,change).commit(true)).rejects.toBeInstanceOf(NotionConflict);
  flags.denied=true;
  await expect(api.review(page,change).commit(true)).rejects.toThrow("No access");
  flags.denied=false;
  flags.offline=true;
  await expect(api.review(page,change).commit(true)).rejects.toThrow("Offline");
  flags.connected=false;
  await expect(api.review(page,change).commit(true)).rejects.toThrow("access has changed");
  expect(calls.every(c=>c==="notion-fetch")).toBe(true);
});
test("rate limit blocks all immediate retries",async()=>{
  const {api,calls,flags}=setup();
  flags.busy=true;
  await expect(api.fetch(id)).rejects.toThrow("busy");
  await expect(api.search("flower")).rejects.toThrow("after");
  expect(calls).toHaveLength(1);
});
test("a timeout after delivery checks the original and never writes twice",async()=>{
  const {api,calls,flags}=setup(),page=await api.fetch(id);
  flags.timeout=true;
  await expect(api.review(page,change).commit(true)).resolves.toContain("Confirmed");
  expect(calls.slice(-2)).toEqual(["notion-update-page","notion-fetch"]);
  const now=await api.fetch(id);
  const create={kind:"create",title:"A row",content:"Body"} as const;
  await expect(api.review(now,create).commit(true)).rejects.toThrow("uncertain");
  await expect(api.review(now,create).commit(true)).rejects.toThrow("pending");
  expect(calls.filter(c=>c==="notion-create-pages")).toHaveLength(1);
});
