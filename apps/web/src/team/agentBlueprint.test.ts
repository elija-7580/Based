// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { contextPrompt, distinctName, parseDesign, templates } from "./agentBlueprint.js";

it("only accepts known unambiguous suggestions and ignores privileges",()=>{
  const conn = [{id:"1",name:"Calendar"},{id:"2",name:"Drive"},{id:"3",name:"Drive"}];
  const skills = [{id:"brief",name:"Summarize"}];
  const role = templates["inbox"]!;
  const output=JSON.stringify({...role,budget:200,allAccess:true,connections:["Drive","Calendar","secret"],skills:["send","Summarize"]});
  expect(parseDesign("```json\n"+output+"\n```",skills,conn)).toEqual({draft:role,connections:[conn[0]],skills});
  for(const text of ["", "A plain answer","null","[]",JSON.stringify({...role,name:"x\u202ey"})])
    expect(()=>parseDesign(text,skills,conn)).toThrow();
});
it("does not include account identifiers, credentials or other agents' instructions",()=>{
  const other = { name:"Lena",role:"Research",instructions:"secret instruction" };
  const account = {id:"private-id",name:"Drive",token:"credential"};
  const prompt=JSON.parse(contextPrompt({brief:"Coach",agents:[other],skills:[],connections:[account]}));
  expect(prompt).toEqual({brief:"Coach",colleagues:[{name:"Lena",role:"Research"}],skills:[],connections:["Drive"]});
});
it("can edit all templates offline and avoids duplicate names",()=>{
  expect(Object.keys(templates)).toHaveLength(10);
  for(const draft of Object.values(templates)) expect(parseDesign(JSON.stringify(draft),[],[]).draft).toEqual(draft);
  expect(distinctName("Alex",["alex","Alex 2"])).toBe("Alex 3");
  expect(distinctName("a".repeat(60),["a".repeat(60)])).toHaveLength(60);
});
