// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect,useState } from "react";
import { BasedButton } from "@based/ui/astryx";
import { codingErrorMessage, type CodingSessionView } from "@based/brain";
import type { CodingModel } from "./model.js";

export function Changes({model,session}:{model:CodingModel;session:CodingSessionView}){
  const [data,set]=useState<Awaited<ReturnType<typeof model.client.changes>>>();
  const [message,note]=useState("");
  const [review,confirm]=useState(false);
  const [revision,load]=useState(0);
  const [busy,wait]=useState(false);
  // Was hier steht, ist der Stand der letzten gelungenen Anfrage. Nur ein frischer erlaubt das Entfernen (Astra, E2-020).
  const [fresh,settle]=useState(false);
  useEffect(()=>{
    let active=true;
    wait(true);confirm(false);note("");settle(false);
    void model.client.changes(session.id).then(result=>{if(active){set(result);settle(true);}},e=>{if(active)note("Could not refresh the changes. "+codingErrorMessage(e));}).finally(()=>{if(active)wait(false);});
    return ()=>{active=false;};
  },[model,session.id,revision]);
  const remove=async()=>{
    wait(true);
    try{await model.client.removeWorktree(session.id);set(undefined);note("Worktree removed. The branch is still available.");}
    catch(e){note(String(e));}
    finally{wait(false);confirm(false);}
  };
  return <section className="coding-console coding-changes" aria-label="Session changes">
    <div className="ai-actions"><BasedButton label="Refresh changes" busy={busy} onClick={()=>load(revision+1)}/>
      {fresh && data?.branch && (session.state==="closed"||session.state==="failed") && !data.diff && !review?
        <BasedButton label="Remove clean worktree" disabled={busy} onClick={()=>confirm(true)}/>:null}
    </div>
    {message?<p role="status">{message}</p>:null}
    {review?<><p>Remove the clean worktree at {session.cwd} and keep its branch?</p>
      <BasedButton label="Cancel" disabled={busy} onClick={()=>confirm(false)}/>
      <BasedButton label="Remove worktree" busy={busy} onClick={()=>void remove()}/></>:null}
    {data?<><p className="t-desc">{data.branch?data.branch+" · Compared with "+data.base.slice(0,12):"Shared folder · All changes since HEAD, including work by others"}</p>
      {data.diff?<pre>{data.diff.split("\n").map((line,i)=><span key={i} data-sign={line[0]}>{line}{"\n"}</span>)}</pre>:fresh?<p>No changes to show.</p>:null}</>:null}
  </section>;
}
